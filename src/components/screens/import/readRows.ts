import Papa from 'papaparse';
import { readStageRows } from '@/api/repository/importData';
import { countStageRows, readStageHead, type StageColumn } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { FileFormatError, isJsonFile, isParquet, isStageSource, readBytes, readHead, type ImportSource, type StageSource } from './source';
import { count } from './text';

// Reading a data file a piece at a time (#1610): a file of any size is never in memory whole.

export type Separator = ',' | '\t' | ';' | '|';
export type Encoding = 'utf-8' | 'euc-kr' | 'utf-16le' | 'utf-16be';

export interface ReadOptions {
    separator: Separator;
    /** The first row holds the column names. */
    header: boolean;
    encoding: Encoding;
}

/** Rows as text, in the file's order, with the line each begins at. */
export interface RowBatch {
    rows: string[][];
    lines: number[];
    /** Bytes of the file read so far. */
    bytes: number;
}
type TextPiece = { text: string; bytes: number; last: boolean };

const SEPARATORS: readonly Separator[] = [',', '\t', ';', '|'];
const PIECE = 1 << 20;
const SAMPLE = 1 << 18;
/** A record this long is a quote that is never closed, not a record. */
const MAX_RECORD = 1 << 25;

/** Text of the file, a piece at a time. The decoder keeps a character cut by the end of a piece. */
async function* readText(aFile: ImportSource, aEncoding: Encoding, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<TextPiece> {
    const sDecoder = new TextDecoder(aEncoding);
    for await (const { data, bytes, last } of readBytes(aFile, aPiece, aSignal)) yield { text: sDecoder.decode(data, { stream: !last }), bytes, last };
}

const newlineOf = (aText: string) => {
    const sUnquoted = aText.replace(/"(?:[^"]|"")*"/g, '');
    return sUnquoted.includes('\r\n') ? '\r\n' : sUnquoted.includes('\n') || !sUnquoted.includes('\r') ? '\n' : '\r';
};
const countBreaks = (aRow: readonly string[]) => aRow.reduce((aSum, aCell) => aSum + (aCell.match(/\r\n|\r|\n/g)?.length ?? 0), 0);

/** The file's records, the header's included. An empty line is not a record. */
async function* readCsv(aFile: ImportSource, { separator, encoding }: ReadOptions, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<RowBatch> {
    let sRest = '';
    let sLine = 1;
    let sParser: Papa.Parser | undefined;
    for await (const { text, bytes, last: sLast } of readText(aFile, encoding, aPiece, aSignal)) {
        sRest += text;
        // the line break is told from the first piece, which a short one may cut before its end
        if (!sParser && !sLast && !/[\r\n]./.test(sRest)) continue;
        sParser ??= new Papa.Parser({ delimiter: separator, newline: newlineOf(sRest) } as Papa.ParseConfig);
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
): AsyncGenerator<{ texts: string[]; lines: number[]; bytes: number }> {
    let sText = '';
    let sDepth = 0;
    let sQuoted = false;
    let sEscaped = false;
    let sLine = 1;
    let sStartLine = 1;
    for await (const { text, bytes, last } of readText(aFile, aEncoding, aPiece, aSignal)) {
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

/** A number is kept as it is written: JSON.parse rounds a time in nanoseconds. */
const NUMBER_FIELD = /"((?:[^"\\]|\\.)*)"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s*[,}])/g;
const jsonCells = (aText: string, aLine: number): Map<string, string> => {
    let sRecord: Record<string, unknown>;
    try {
        sRecord = JSON.parse(aText);
    } catch {
        throw new FileFormatError((t) => t('workspace.import.file.bad-json.error', { line: count(aLine) }));
    }
    const sWritten = new Map([...aText.matchAll(NUMBER_FIELD)].map(([, aName, aNumber]) => [JSON.parse(`"${aName}"`) as string, aNumber]));
    return new Map(
        Object.entries(sRecord).map(([aName, aValue]) => {
            if (aValue === null) return [aName, ''];
            if (typeof aValue === 'object') return [aName, JSON.stringify(aValue)];
            const sNumber = typeof aValue === 'number' ? sWritten.get(aName) : undefined;
            // a field of an inner object may have the same name
            return [aName, sNumber !== undefined && Number(sNumber) === aValue ? sNumber : String(aValue)];
        }),
    );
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
        for await (const { texts, lines, bytes } of readJsonTexts(aFile, aOptions.encoding, aPiece, aSignal)) {
            const sRecords = texts.map((aText, i) => jsonCells(aText, lines[i]));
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

/** The encoding and the separator, told from the file's first bytes. */
export const detectOptions = async (aFile: ImportSource, aSignal?: AbortSignal): Promise<{ separator: Separator; encoding: Encoding }> => {
    const sBytes = await readHead(aFile, SAMPLE, aSignal);
    let encoding: Encoding = 'utf-8';
    if (sBytes[0] === 0xff && sBytes[1] === 0xfe) encoding = 'utf-16le';
    else if (sBytes[0] === 0xfe && sBytes[1] === 0xff) encoding = 'utf-16be';
    else {
        try {
            new TextDecoder('utf-8', { fatal: true }).decode(sBytes, { stream: true });
        } catch {
            encoding = 'euc-kr';
        }
    }
    const sText = new TextDecoder(encoding).decode(sBytes, { stream: true });
    // the one every row has as many of; Papa's own guess takes the comma of 1,5;2
    const sWidths = SEPARATORS.map((separator) => {
        const sRows = Papa.parse<string[]>(sText, { preview: 50, delimiter: separator, skipEmptyLines: true }).data;
        return { separator, width: sRows.every((aRow) => aRow.length === sRows[0].length) ? (sRows[0]?.length ?? 0) : 0 };
    }).sort((a, b) => b.width - a.width);
    if (sWidths[0].width > 1) return { encoding, separator: sWidths[0].separator };
    const sFound = Papa.parse(sText, { preview: 50, delimitersToGuess: [...SEPARATORS] }).meta.delimiter as Separator;
    return { encoding, separator: SEPARATORS.includes(sFound) ? sFound : ',' };
};
