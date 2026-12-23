import Papa from 'papaparse';
import { readStageRows } from '@/api/repository/importData';
import { countStageRows, readStageHead, type StageColumn } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { parseArrayJsonLosslessly } from '@/utils/arrayValue';
import { FileFormatError, isJsonFile, isParquet, isStageSource, readBytes, readHead, type ImportSource, type StageSource } from './source';
import { count } from './text';

// Reading a data file a piece at a time (#1610): a file of any size is never in memory whole.

export const PRESET_SEPARATORS = [',', '\t', ';', '|'] as const;
export type PresetSeparator = (typeof PRESET_SEPARATORS)[number];
export type Separator = string;
export const isSupportedSeparator = (aSeparator: string): boolean => !!aSeparator && !Papa.BAD_DELIMITERS.some((aChar) => aSeparator.includes(aChar));
export type Encoding = 'utf-8' | 'euc-kr' | 'utf-16le' | 'utf-16be';

export interface ReadOptions {
    separator: Separator;
    /** The first row holds the column names. */
    header: boolean;
    encoding: Encoding;
    /** Physical lines before CSV parsing starts, including blanks and unmatched quotes. */
    skipRows?: number;
    /** Expand nested JSON objects into columns, leaving arrays in a single cell. */
    flattenJson?: boolean;
    /** Fail on invalid UTF-8 bytes so auto-detection can recover encodings discovered past the initial sample. */
    strictUtf8?: boolean;
}

export class InvalidUtf8Error extends Error {
    constructor(readonly encoding: Encoding) {
        super('Invalid UTF-8 byte sequence.');
    }
}

/** Rows as text, in the file's order, with the line each begins at. */
export interface RowBatch {
    rows: string[][];
    lines: number[];
    /** Bytes of the file read so far. */
    bytes: number;
}
type TextPiece = { text: string; bytes: number; last: boolean };

const PIECE = 1 << 20;
const SAMPLE = 1 << 18;
/** A record this long is a quote that is never closed, not a record. */
const MAX_RECORD = 1 << 25;

/** Text of the file, a piece at a time. The decoder keeps a character cut by the end of a piece. */
async function* readText(aFile: ImportSource, aEncoding: Encoding, aPiece: number, aSignal?: AbortSignal, aStrictUtf8 = false): AsyncGenerator<TextPiece> {
    const sStrict = aStrictUtf8 && aEncoding === 'utf-8';
    const sDecoder = new TextDecoder(aEncoding, sStrict ? { fatal: true } : undefined);
    let sHeadBytes = 0;
    let sFirstByte = -1;
    let sBomEncoding: Encoding = 'euc-kr';
    for await (const { data, bytes, last } of readBytes(aFile, aPiece, aSignal)) {
        if (sStrict && sHeadBytes < 2 && data.length) {
            if (sHeadBytes === 0) {
                sFirstByte = data[0];
                sHeadBytes = 1;
                if (data.length > 1) {
                    if (sFirstByte === 0xff && data[1] === 0xfe) sBomEncoding = 'utf-16le';
                    else if (sFirstByte === 0xfe && data[1] === 0xff) sBomEncoding = 'utf-16be';
                    sHeadBytes = 2;
                }
            } else {
                if (sFirstByte === 0xff && data[0] === 0xfe) sBomEncoding = 'utf-16le';
                else if (sFirstByte === 0xfe && data[0] === 0xff) sBomEncoding = 'utf-16be';
                sHeadBytes = 2;
            }
        }
        let text: string;
        try {
            text = sDecoder.decode(data, { stream: !last });
        } catch (aError) {
            if (sStrict) throw new InvalidUtf8Error(sBomEncoding);
            throw aError;
        }
        yield { text, bytes, last };
    }
}

const skipCount = (aRows = 0) => Number.isSafeInteger(aRows) && aRows > 0 ? aRows : 0;

/** Discard preamble text as it arrives, even if the last skipped CR and its LF arrive separately. */
const skipPreamble = (aRows: number) => {
    let sLeft = aRows;
    let sAfterCR = false;
    return (aText: string) => {
        if (!aText) return '';
        const sText = sAfterCR && aText.startsWith('\n') ? aText.slice(1) : aText;
        sAfterCR = false;
        if (!sLeft) return sText;
        const sBreak = /\r\n?|\n/g;
        while (sLeft && sBreak.exec(sText)) sLeft--;
        sAfterCR = sText.endsWith('\r') && (sLeft > 0 || sBreak.lastIndex === sText.length);
        return sLeft ? '' : sText.slice(sBreak.lastIndex);
    };
};

/** Papa takes one record separator. Normalize only record breaks, keeping quoted text byte-for-byte. */
const normalizeBreaks = (aDelimiter: string) => {
    let sQuoted = false;
    let sFieldStart = true;
    let sPending = '';
    return (aText: string, aLast: boolean) => {
        const sText = sPending + aText;
        let sResult = '';
        let sFrom = 0;
        let i = 0;
        for (; i < sText.length; i++) {
            const c = sText[i];
            if (sQuoted) {
                if (c !== '"') continue;
                if (!aLast && i + 1 === sText.length) break;
                if (sText[i + 1] === '"') i++;
                else sQuoted = false;
            } else if (c === '\r') {
                if (!aLast && i + 1 === sText.length) break;
                sResult += sText.slice(sFrom, i) + '\n';
                if (sText[i + 1] === '\n') i++;
                sFrom = i + 1;
                sFieldStart = true;
            } else if (c === '\n') {
                sFieldStart = true;
            } else if (sText.startsWith(aDelimiter, i)) {
                i += aDelimiter.length - 1;
                sFieldStart = true;
            } else {
                if (!aLast && i + aDelimiter.length > sText.length && aDelimiter.startsWith(sText.slice(i))) break;
                sQuoted = sFieldStart && c === '"';
                sFieldStart = false;
            }
        }
        // Only an ambiguous CR, quote or delimiter prefix waits for the next piece.
        sPending = sText.slice(i);
        return sResult + sText.slice(sFrom, i);
    };
};
const countBreaks = (aRow: readonly string[]) => aRow.reduce((aSum, aCell) => aSum + (aCell.match(/\r\n|\r|\n/g)?.length ?? 0), 0);

/** The file's records, the header's included. An empty line is not a record. */
async function* readCsv(
    aFile: ImportSource,
    { separator, encoding, skipRows, strictUtf8 }: ReadOptions,
    aPiece: number,
    aSignal?: AbortSignal,
): AsyncGenerator<RowBatch> {
    const sSkip = skipCount(skipRows);
    const afterPreamble = skipPreamble(sSkip);
    const delimiter = separator || ',';
    const normalize = normalizeBreaks(delimiter);
    let sRest = '';
    let sLine = sSkip + 1;
    let sParser: Papa.Parser | undefined;
    for await (const { text, bytes, last: sLast } of readText(aFile, encoding, aPiece, aSignal, strictUtf8)) {
        sRest += normalize(afterPreamble(text), sLast);
        if (!sParser) {
            while (sRest.startsWith('\n')) {
                sRest = sRest.slice(1);
                sLine++;
            }
            if (!sRest) continue;
            sParser = new Papa.Parser({ delimiter, newline: '\n' } as Papa.ParseConfig);
        }
        const { data, meta } = sParser.parse(sRest, 0, !sLast) as Papa.ParseResult<string[]>;
        const sQuoted = sRest.includes('"');
        const sBatch: RowBatch = { rows: [], lines: [], bytes };
        for (const sRow of data) {
            if (sRow.length > 1 || sRow[0] !== '') {
                sBatch.rows.push(sRow);
                sBatch.lines.push(sLine);
            }
            sLine += 1 + (sQuoted ? countBreaks(sRow) : 0);
        }
        sRest = sLast ? '' : sRest.slice(meta.cursor);
        if (sRest.length > MAX_RECORD) throw new FileFormatError((t) => t('workspace.import.file.quote.error', { line: count(sLine) }));
        yield sBatch;
    }
}

/** The JSON values of an array, or written one after another (JSON Lines), without parsing what is around them. */
async function* readJsonTexts(
    aFile: ImportSource,
    aEncoding: Encoding,
    aPiece: number,
    aSignal?: AbortSignal,
    aStrictUtf8 = false,
): AsyncGenerator<{ texts: string[]; lines: number[]; bytes: number }> {
    let sText = '';
    let sDepth = 0;
    let sQuoted = false;
    let sEscaped = false;
    let sLine = 1;
    let sStartLine = 1;
    for await (const { text, bytes, last } of readText(aFile, aEncoding, aPiece, aSignal, aStrictUtf8)) {
        const sBatch = { texts: [] as string[], lines: [] as number[], bytes };
        let sFrom = 0;
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (c === '\n') sLine += 1;
            if (sQuoted) {
                if (sEscaped) sEscaped = false;
                else if (c === '\\') sEscaped = true;
                else if (c === '"') sQuoted = false;
            } else if (c === '"') sQuoted = true;
            else if (c === '{') {
                if (!sDepth) [sFrom, sStartLine] = [i, sLine];
                sDepth += 1;
            } else if (c === '}') {
                sDepth -= 1;
                if (!sDepth) {
                    sBatch.texts.push(sText + text.slice(sFrom, i + 1));
                    sBatch.lines.push(sStartLine);
                    sText = '';
                }
            }
            // between two records there is only the array's own punctuation
            if (!sDepth && c !== '}' && !/[\s,[\]\uFEFF]/.test(c))
                throw new FileFormatError((t) => t('workspace.import.file.not-json.error', { line: count(sLine) }));
        }
        if (sDepth) sText += text.slice(sFrom);
        if (sText.length > MAX_RECORD || (sDepth && last))
            throw new FileFormatError((t) => t('workspace.import.file.open-json.error', { line: count(sStartLine) }));
        yield sBatch;
    }
}

type JsonObject = Record<string, unknown>;

/** In an unexpanded cell, keep numbers as numbers and strings as strings, even in the same array. */
const jsonText = (aValue: unknown, aWritten: unknown): string => {
    if (typeof aValue === 'number') return String(aWritten);
    if (aValue === null || typeof aValue !== 'object') return JSON.stringify(aValue);
    const sWritten = aWritten as JsonObject;
    if (Array.isArray(aValue)) return '[' + aValue.map((aItem, i) => jsonText(aItem, sWritten[i])).join(',') + ']';
    const sFields = Object.entries(aValue).map(([aKey, aItem]) => JSON.stringify(aKey) + ':' + jsonText(aItem, sWritten[aKey]));
    return '{' + sFields.join(',') + '}';
};

const jsonCells = (aText: string, aLine: number, aFlatten = false): Map<string, string> => {
    let sRecord: JsonObject;
    let sWritten: JsonObject;
    try {
        // JSON.parse checks the original grammar and tells strings from numbers. The second tree has
        // every number's exact text under the same path, including repeated leaf names.
        sRecord = JSON.parse(aText);
        sWritten = parseArrayJsonLosslessly(aText) as JsonObject;
    } catch {
        throw new FileFormatError((t) => t('workspace.import.file.bad-json.error', { line: count(aLine) }));
    }
    const sCells = new Map<string, string>();
    const visit = (aObject: JsonObject, aWritten: JsonObject, aPrefix: string) => {
        for (const [sKey, sValue] of Object.entries(aObject)) {
            // A literal dot or backslash must not alias a path, even across records in different orders.
            const sPath = aFlatten ? aPrefix + sKey.replace(/[.\\]/g, '\\$&') : sKey;
            if (sValue === null) sCells.set(sPath, '');
            else if (typeof sValue !== 'object') sCells.set(sPath, String(aWritten[sKey]));
            else if (aFlatten && !Array.isArray(sValue) && Object.keys(sValue).length)
                visit(sValue as JsonObject, aWritten[sKey] as JsonObject, sPath + '.');
            else sCells.set(sPath, jsonText(sValue, aWritten[sKey]));
        }
    };
    visit(sRecord, sWritten, '');
    return sCells;
};

const uniqueNames = (aNames: readonly string[]) => {
    const sTaken = new Set<string>();
    return aNames.map((aName, i) => {
        const sName = aName.trim() || `Column ${i + 1}`;
        let sUnique = sName;
        for (let n = 2; sTaken.has(sUnique); n++) sUnique = `${sName}_${n}`;
        sTaken.add(sUnique);
        return sUnique;
    });
};

const answerOf = <T>(aResult: { ok: true; data: T } | { ok: false; reason: string }): T => {
    if (!aResult.ok) throw new StatementError(aResult.reason);
    return aResult.data;
};

/** A file with types of its own, as the server reads it; a row's line is its number. */
async function* readTyped(aFile: StageSource, aColumns?: readonly string[], aSignal?: AbortSignal): AsyncGenerator<DataBatch> {
    const [sHead, sTotal] = await Promise.all([readStageHead(aFile, 1), countStageRows(aFile)]).then(
        ([aHead, aTotal]) => [answerOf(aHead), answerOf(aTotal)] as const,
    );
    const fields = aColumns
        ? aColumns.map((aName) => {
              const sField = sHead.columns.find(({ name }) => name === aName);
              if (!sField) throw new FileFormatError((t) => t('workspace.import.file.no-column.error', { column: aName }));
              return sField;
          })
        : sHead.columns;
    const columns = fields.map(({ name }) => name);
    let sDone = 0;
    // with no row there is still what its columns are
    yield { rows: [], lines: [], bytes: 0, columns, fields };
    for await (const rows of readStageRows(aFile, fields, aSignal)) {
        const lines = rows.map((_, i) => sDone + i + 1);
        sDone += rows.length;
        yield { rows, lines, bytes: Math.floor((aFile.size * Math.min(sDone, sTotal)) / Math.max(sTotal, 1)), columns, fields };
    }
    // a read that breaks off ends as if it were complete
    if (sDone !== sTotal) throw new FileFormatError((t) => t('workspace.import.file.cut-short.error'));
}

export type DataBatch = RowBatch & {
    columns: readonly string[];
    /** What the file itself says each column is, when it does. */
    fields?: readonly StageColumn[];
};

/**
 * The file's data rows under `aColumns` (all it has, when absent). A CSV row keeps as many values as it has, so one that
 * is cut short can be told; a field a JSON object lacks is empty.
 */
export async function* readRows(
    aFile: ImportSource,
    aOptions: ReadOptions,
    aColumns?: readonly string[],
    aSignal?: AbortSignal,
    aPiece = PIECE,
): AsyncGenerator<DataBatch> {
    if (isStageSource(aFile) && isParquet(aFile.name)) return yield* readTyped(aFile, aColumns, aSignal);
    if (isJsonFile(aFile.name)) {
        let columns = aColumns ?? [];
        for await (const { texts, lines, bytes } of readJsonTexts(aFile, aOptions.encoding, aPiece, aSignal, aOptions.strictUtf8)) {
            const sRecords = texts.map((aText, i) => jsonCells(aText, lines[i], aOptions.flattenJson));
            if (!aColumns) columns = [...new Set([...columns, ...sRecords.flatMap((aRecord) => [...aRecord.keys()])])];
            yield { rows: sRecords.map((aRecord) => columns.map((aName) => aRecord.get(aName) ?? '')), lines, bytes, columns };
        }
        return;
    }
    let sNames: string[] | undefined;
    let sOrder: number[] | undefined;
    for await (const { rows, lines, bytes } of readCsv(aFile, aOptions, aPiece, aSignal)) {
        if (!sNames && rows.length) {
            sNames = aOptions.header ? uniqueNames(rows[0]) : rows[0].map((_, i) => `Column ${i + 1}`);
            if (aOptions.header) {
                rows.shift();
                lines.shift();
            }
            // another file's columns may stand in another order
            const sPlaces = aColumns?.map((aName) => sNames!.indexOf(aName));
            if (sPlaces?.every((aPlace) => aPlace >= 0) && sPlaces.some((aPlace, i) => aPlace !== i)) sOrder = sPlaces;
        }
        const sWidth = sNames?.length;
        yield {
            rows: sOrder ? rows.map((aRow) => (aRow.length === sWidth ? sOrder!.map((aPlace) => aRow[aPlace]) : aRow)) : rows,
            lines,
            bytes,
            columns: aColumns ?? sNames ?? [],
        };
    }
}

/** The encoding and the separator, told from the file's first bytes, plus whether bytes settled the encoding beyond ASCII. */
export const detectFileOptions = async (
    aFile: ImportSource,
    aSignal?: AbortSignal,
    aSkipRows = 0,
): Promise<{ separator: Separator; encoding: Encoding; definiteEncoding: boolean }> => {
    const sBytes = await readHead(aFile, SAMPLE, aSignal);
    let encoding: Encoding = 'utf-8';
    let definiteEncoding = false;
    if (sBytes[0] === 0xff && sBytes[1] === 0xfe) {
        encoding = 'utf-16le';
        definiteEncoding = true;
    } else if (sBytes[0] === 0xfe && sBytes[1] === 0xff) {
        encoding = 'utf-16be';
        definiteEncoding = true;
    } else {
        try {
            new TextDecoder('utf-8', { fatal: true }).decode(sBytes, { stream: true });
            definiteEncoding = sBytes.some((aByte) => aByte >= 0x80);
        } catch {
            encoding = 'euc-kr';
            definiteEncoding = true;
        }
    }
    const sSkip = skipCount(aSkipRows);
    let sText = skipPreamble(sSkip)(new TextDecoder(encoding).decode(sBytes, { stream: true }));
    // The metadata alone can fill the initial sample. Keep only the first sample of actual CSV.
    if (sSkip && sBytes.length >= SAMPLE && !/[\r\n]/.test(sText)) {
        const afterPreamble = skipPreamble(sSkip);
        sText = '';
        for await (const { text } of readText(aFile, encoding, SAMPLE, aSignal)) {
            sText += afterPreamble(text);
            if (sText.length >= SAMPLE) break;
        }
    }
    // the one every row has as many of; Papa's own guess takes the comma of 1,5;2
    const sWidths = PRESET_SEPARATORS.map((separator) => {
        const sRows = Papa.parse<string[]>(sText, { preview: 50, delimiter: separator, skipEmptyLines: true }).data;
        return { separator, width: sRows.every((aRow) => aRow.length === sRows[0].length) ? (sRows[0]?.length ?? 0) : 0 };
    }).sort((a, b) => b.width - a.width);
    if (sWidths[0].width > 1) return { encoding, separator: sWidths[0].separator, definiteEncoding };
    const sFound = Papa.parse(sText, { preview: 50, delimitersToGuess: [...PRESET_SEPARATORS] }).meta.delimiter;
    return { encoding, separator: PRESET_SEPARATORS.find((aSeparator) => aSeparator === sFound) ?? ',', definiteEncoding };
};

/** The encoding and the separator, told from the file's first bytes. */
export const detectOptions = async (aFile: ImportSource, aSignal?: AbortSignal, aSkipRows = 0): Promise<{ separator: Separator; encoding: Encoding }> => {
    const { separator, encoding } = await detectFileOptions(aFile, aSignal, aSkipRows);
    return { separator, encoding };
};
