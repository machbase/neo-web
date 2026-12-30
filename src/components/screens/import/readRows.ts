import Papa from 'papaparse';
import { readStageRows } from '@/api/repository/importData';
import { countStageRows, readStageHead, type StageColumn, type StageResult } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { parseArrayJsonLosslessly } from '@/utils/arrayValue';
import { openParquet } from './parquetRows';
import { FileFormatError, isJsonFile, isParquet, isStageSource, joinBytes, readBytes, readHead, type ImportSource, type StageSource } from './source';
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
    /** The file holds JSON, whatever its name says (holdsJson). */
    isJson?: boolean;
    /** Fail on bytes that are not UTF-8: a file may begin in English for longer than what its encoding is told by. */
    strictUtf8?: boolean;
}

/** Bytes that are not UTF-8, and the encoding they are likelier in. */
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

/** English letters are the same in both: it is the first other one, and what comes after it, that tells. */
const foreignAt = (aBytes: Uint8Array) => {
    // a callback for each byte takes eight times as long
    let i = 0;
    while (i < aBytes.length && aBytes[i] < 0x80) i++;
    return i < aBytes.length ? i : -1;
};
const encodingOf = (aBytes: Uint8Array): Encoding => {
    /** How much of it cannot be read so. A letter cut in two by its end does not count. */
    const broken = (aEncoding: Encoding) => new TextDecoder(aEncoding).decode(aBytes, { stream: true }).split('\ufffd').length;
    return broken('utf-8') > broken('euc-kr') ? 'euc-kr' : 'utf-8';
};

const bomOf = (aBytes: Uint8Array): Encoding | undefined =>
    aBytes[0] === 0xff && aBytes[1] === 0xfe ? 'utf-16le' : aBytes[0] === 0xfe && aBytes[1] === 0xff ? 'utf-16be' : undefined;

/** Text of the file, a piece at a time. The decoder keeps a character cut by the end of a piece. */
async function* readText(
    aFile: ImportSource,
    { encoding, strictUtf8 }: Pick<ReadOptions, 'encoding' | 'strictUtf8'>,
    aPiece: number,
    aSignal?: AbortSignal,
): AsyncGenerator<TextPiece> {
    const fatal = !!strictUtf8 && encoding === 'utf-8';
    const sDecoder = new TextDecoder(encoding, { fatal });
    let sBefore: Uint8Array = new Uint8Array();
    let sIsStart = true;
    for await (const { data, bytes, last } of readBytes(aFile, aPiece, aSignal)) {
        let text: string;
        try {
            text = sDecoder.decode(data, { stream: !last });
        } catch (aError) {
            if (!fatal) throw aError;
            const sBytes = joinBytes(sBefore, data);
            throw new InvalidUtf8Error((sIsStart && bomOf(sBytes)) || encodingOf(sBytes));
        }
        if (fatal) {
            // a letter may be cut by the end of the piece
            sBefore = joinBytes(sBefore, data).slice(-3);
            sIsStart &&= sBefore.length < 2;
        }
        yield { text, bytes, last };
    }
}

const skipCount = (aRows = 0) => (Number.isSafeInteger(aRows) && aRows > 0 ? aRows : 0);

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
const openQuote = (aLine: number) => new FileFormatError((t) => t('workspace.import.file.quote.error', { line: count(aLine) }));
const countBreaks = (aRow: readonly string[]) => aRow.reduce((aSum, aCell) => aSum + (aCell.match(/\r\n|\r|\n/g)?.length ?? 0), 0);

/**
 * The place of the value that holds lines of other rows, or -1: a quote that is never closed takes the rest of the file, or
 * all up to the next one. A quote in the middle of a value is only a careless one: "5" pipe". In a file that is not
 * cut into columns, one that is closed before another separator is no open one either: "x";1.
 */
const CLOSED = /[^"\r\n]*(?:""[^"\r\n]*)*" *[,;\t|]/y;
const openValue = (aText: string, aRow: readonly string[], aErrors: readonly Papa.ParseError[], aSeparator: string, aIsUncut: boolean) => {
    for (const { code, index = 0 } of aErrors) {
        CLOSED.lastIndex = index;
        if (aIsUncut && CLOSED.test(aText)) continue;
        // the quote that was to open a value of the next lines is in this one
        const sAt =
            code === 'MissingQuotes'
                ? aRow.length - 1
                : aRow.findIndex(
                      (aCell) =>
                          aText.startsWith(aCell.slice(0, aCell.indexOf('"') + 1), index) &&
                          aCell
                              .split(/[\r\n]/)
                              .slice(1)
                              .some((aLine) => aLine.startsWith('"') || aLine.includes(`${aSeparator}"`)),
                  );
        if (sAt >= 0) return sAt;
    }
    return -1;
};

/** The file's records, the header's included. An empty line is not a record. */
async function* readCsv(aFile: ImportSource, aReading: ReadOptions, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<RowBatch> {
    const sSkip = skipCount(aReading.skipRows);
    const afterPreamble = skipPreamble(sSkip);
    const separator = aReading.separator || ',';
    const normalize = normalizeBreaks(separator);
    let sRest = '';
    let sLine = sSkip + 1;
    let sWidth: number | undefined;
    for await (const { text, bytes, last } of readText(aFile, aReading, aPiece, aSignal)) {
        // a quote is open: it is read as the end of a file is, which tells where
        const sIsTooLong = sRest.length > MAX_RECORD;
        sRest += normalize(afterPreamble(text), last);
        // Papa takes the blanks after a closing quote off only before a line break
        if (last && !sRest.endsWith('\n')) sRest += '\n';
        const sText = sRest;
        const sQuoted = sText.includes('"');
        const sBatch: RowBatch = { rows: [], lines: [], bytes };
        const sFrom = sLine;
        let sEnd = 0;
        const step = ({ data: [sRow], errors, meta }: Papa.ParseResult<string[]>) => {
            sEnd = meta.cursor;
            const sIsEmpty = sRow.length === 1 && sRow[0] === '';
            if (!sIsEmpty) sWidth ??= sRow.length;
            const sOpen = errors.length ? openValue(sText, sRow, errors, separator, sWidth === 1) : -1;
            if (sOpen >= 0) throw openQuote(sLine + countBreaks(sRow.slice(0, sOpen)));
            if (!sIsEmpty) {
                sBatch.rows.push(sRow);
                sBatch.lines.push(sLine);
            }
            sLine += 1 + (sQuoted ? countBreaks(sRow) : 0);
        };
        new Papa.Parser({ delimiter: separator, newline: '\n', step } as Papa.ParseConfig).parse(sText, 0, !last && !sIsTooLong);
        if (sIsTooLong) throw openQuote(sFrom);
        sRest = last ? '' : sText.slice(sEnd);
        yield sBatch;
    }
}

/** The JSON values of an array, or written one after another (JSON Lines), without parsing what is around them. */
async function* readJsonTexts(
    aFile: ImportSource,
    aReading: ReadOptions,
    aPiece: number,
    aSignal?: AbortSignal,
): AsyncGenerator<{ texts: string[]; lines: number[]; bytes: number }> {
    let sText = '';
    let sDepth = 0;
    let sQuoted = false;
    let sEscaped = false;
    let sLine = 1;
    let sStartLine = 1;
    for await (const { text, bytes, last } of readText(aFile, aReading, aPiece, aSignal)) {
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
            else if (aFlatten && !Array.isArray(sValue) && Object.keys(sValue).length) visit(sValue as JsonObject, aWritten[sKey] as JsonObject, sPath + '.');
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

const answerOf = <T>(aResult: StageResult<T>): T => {
    if (!aResult.ok) throw new StatementError(aResult.unanswered ? undefined : aResult.reason);
    return aResult.data;
};

const pickFields = (aAll: readonly StageColumn[], aColumns?: readonly string[]) =>
    aColumns?.map((aName) => {
        const sField = aAll.find(({ name }) => name === aName);
        if (!sField) throw new FileFormatError((t) => t('workspace.import.file.no-column.error', { column: aName }));
        return sField;
    }) ?? aAll;

/** A file with types of its own, as the server reads it in a stage; a row's line is its number. */
async function* readTyped(aFile: StageSource, aColumns?: readonly string[], aSignal?: AbortSignal): AsyncGenerator<DataBatch> {
    const [sHead, sTotal] = await Promise.all([readStageHead(aFile, 1), countStageRows(aFile)]).then(
        ([aHead, aTotal]) => [answerOf(aHead), answerOf(aTotal)] as const,
    );
    const fields = pickFields(sHead.columns, aColumns);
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

const TYPED_ROWS = 5000;
/** The same, of a file of this computer. */
async function* readTypedHere(aFile: File, aColumns?: readonly string[], aSignal?: AbortSignal): AsyncGenerator<DataBatch> {
    const sParquet = await openParquet(aFile);
    const fields = pickFields(sParquet.fields, aColumns);
    const columns = fields.map(({ name }) => name);
    let sDone = 0;
    yield { rows: [], lines: [], bytes: 0, columns, fields };
    for await (const { rows, share } of sParquet.readRows(columns, TYPED_ROWS, aSignal)) {
        const lines = rows.map((_, i) => sDone + i + 1);
        sDone += rows.length;
        yield { rows, lines, bytes: Math.floor(aFile.size * share), columns, fields };
    }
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
    if (isParquet(aFile.name)) return yield* isStageSource(aFile) ? readTyped(aFile, aColumns, aSignal) : readTypedHere(aFile, aColumns, aSignal);
    if (aOptions.isJson || isJsonFile(aFile.name)) {
        let columns = aColumns ?? [];
        for await (const { texts, lines, bytes } of readJsonTexts(aFile, aOptions, aPiece, aSignal)) {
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

/** Where the first JSON object of the text ends, or -1. */
const objectEnd = (aText: string, aFrom: number) => {
    let sDepth = 0;
    let sQuoted = false;
    for (let i = aFrom; i < aText.length; i++) {
        const c = aText[i];
        if (sQuoted) {
            if (c === '\\') i++;
            else if (c === '"') sQuoted = false;
        } else if (c === '"') sQuoted = true;
        else if (c === '{') sDepth++;
        else if (c === '}' && !--sDepth) return i + 1;
    }
    return -1;
};
const JSON_SAMPLE = 1 << 16;
/** Whether a text file holds JSON records, an array of them or one after another: told from the first one, and what comes after it. */
export const holdsJson = async (aFile: ImportSource, aSignal?: AbortSignal): Promise<boolean> => {
    const sBytes = await readHead(aFile, JSON_SAMPLE, aSignal);
    const sText = new TextDecoder(bomOf(sBytes) ?? encodingOf(sBytes)).decode(sBytes, { stream: true });
    const [sHead] = /^\s*(?:\[\s*)?/.exec(sText)!;
    if (sText[sHead.length] !== '{') return false;
    const sEnd = objectEnd(sText, sHead.length);
    // longer than what was read
    if (sEnd < 0) return sBytes.length >= JSON_SAMPLE && /^\{\s*"/.test(sText.slice(sHead.length));
    try {
        JSON.parse(sText.slice(sHead.length, sEnd));
    } catch {
        return false;
    }
    return /^\s*(?:$|\{|,\s*(?:$|\{)|\])/.test(sText.slice(sEnd));
};

/** How a file is written, told from its first bytes. */
export interface ToldOptions {
    encoding: Encoding;
    /** Not when there are only English letters so far: what comes after them tells. */
    definiteEncoding: boolean;
    separator: PresetSeparator;
    /** Whether it cuts the first row, and most of the others, into as many; not through a quote, as the comma of {"a":1,"b":2} does. */
    splits: boolean;
}
export const detectOptions = async (aFile: ImportSource, aSignal?: AbortSignal, aSkipRows = 0): Promise<ToldOptions> => {
    const sBytes = await readHead(aFile, SAMPLE, aSignal);
    const sBom = bomOf(sBytes);
    const encoding: Encoding = sBom ?? encodingOf(sBytes);
    const sForeign = foreignAt(sBytes);
    // one letter that its end cuts in two does not tell either
    const definiteEncoding = !!sBom || (sForeign >= 0 && (sBytes.length < SAMPLE || sForeign <= sBytes.length - 4));
    const sSkip = skipCount(aSkipRows);
    let sText = skipPreamble(sSkip)(new TextDecoder(encoding).decode(sBytes, { stream: true }));
    // The metadata alone can fill the initial sample. Keep only the first sample of actual CSV.
    if (sSkip && sBytes.length >= SAMPLE && !/[\r\n]/.test(sText)) {
        const afterPreamble = skipPreamble(sSkip);
        sText = '';
        for await (const { text } of readText(aFile, { encoding }, SAMPLE, aSignal)) {
            sText += afterPreamble(text);
            if (sText.length >= SAMPLE) break;
        }
    }
    // the one most rows, and the first, have as many of; Papa's own guess takes the comma of 1,5;2
    const [sBest] = PRESET_SEPARATORS.map((separator) => {
        const { data: sRows, errors } = Papa.parse<string[]>(normalizeBreaks(separator)(sText, true), {
            preview: 50,
            delimiter: separator,
            newline: '\n',
            skipEmptyLines: 'greedy',
        });
        const width = sRows[0]?.length ?? 0;
        const share = sRows.filter((aRow) => aRow.length === width).length / sRows.length;
        return { separator, width, share, splits: !errors.some(({ code }) => code === 'InvalidQuotes') };
    })
        .filter(({ width, share }) => width > 1 && share > 0.5)
        // one that every row has as many of goes first
        .sort((a, b) => Number(b.share === 1) - Number(a.share === 1) || b.share * b.width - a.share * a.width);
    if (sBest) return { encoding, definiteEncoding, separator: sBest.separator, splits: sBest.splits };
    const sFound = Papa.parse(normalizeBreaks(',')(sText, true), { preview: 50, newline: '\n', delimitersToGuess: [...PRESET_SEPARATORS] }).meta.delimiter;
    return { encoding, definiteEncoding, separator: PRESET_SEPARATORS.find((aSeparator) => aSeparator === sFound) ?? ',', splits: false };
};
