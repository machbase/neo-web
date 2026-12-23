import Papa from 'papaparse';
import { readStageRows } from '@/api/repository/importData';
import { countStageRows, readStageHead, type StageColumn, type StageResult } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { FileFormatError, isJsonFile, isParquet, isStageSource, joinBytes, readBytes, readHead, type ImportSource, type StageSource } from './source';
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
/** `onEncoding`, for a file of which nothing tells the encoding yet: called with it before the first row that needs it. */
type Reading = ReadOptions & { onEncoding?: (aEncoding: Encoding) => void };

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

/** Text of the file, a piece at a time. The decoder keeps a character cut by the end of a piece. */
async function* readText(aFile: ImportSource, { encoding, onEncoding }: Reading, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<TextPiece> {
    let sDecoder = new TextDecoder(encoding);
    let sIsTold = !onEncoding;
    let sHeld: Uint8Array = new Uint8Array();
    for await (const { data, bytes, last } of readBytes(aFile, aPiece, aSignal)) {
        let sData = data;
        if (!sIsTold) {
            sData = joinBytes(sHeld, data);
            sHeld = new Uint8Array();
            const sAt = foreignAt(sData);
            if (sAt >= 0) {
                const sSample = sData.subarray(sAt, sAt + SAMPLE);
                if (sSample.length < SAMPLE && !last) {
                    // too little of it to tell by
                    sHeld = sData;
                    continue;
                }
                const sTold = encodingOf(sSample);
                if (sTold !== encoding) sDecoder = new TextDecoder(sTold);
                onEncoding!(sTold);
                sIsTold = true;
            }
        }
        yield { text: sDecoder.decode(sData, { stream: !last }), bytes, last };
    }
}

/**
 * A file may have both CRLF and LF, as one joined to another has: it is cut at each LF, and the CR before one is not the
 * value's. The breaks in quoted values do not tell, nor do those after a quote that is not closed yet; none may be there.
 */
const newlineOf = (aText: string) => {
    const sUnquoted = aText.replace(/(^|[,;\t|\r\n])"[^"]*(?:""[^"]*)*(?:"|$)/g, '$1"');
    // an LF may follow a CR the text ends with
    return sUnquoted.includes('\n') ? '\n' : /\r./.test(sUnquoted) ? '\r' : undefined;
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
async function* readCsv(aFile: ImportSource, aReading: Reading, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<RowBatch> {
    const { separator } = aReading;
    let sRest = '';
    let sLine = 1;
    let newline: string | undefined;
    let sWidth: number | undefined;
    for await (const { text, bytes, last } of readText(aFile, aReading, aPiece, aSignal)) {
        // a quote is open: it is read as the end of a file is, which tells where
        const sIsTooLong = sRest.length > MAX_RECORD;
        sRest += text;
        newline ??= newlineOf(sRest) ?? (last || sIsTooLong ? '\n' : undefined);
        if (!newline) continue;
        // Papa takes the blanks after a closing quote off only before a line break
        if (last && !sRest.endsWith(newline)) sRest += newline;
        const sText = sRest;
        const sQuoted = sText.includes('"');
        const sBatch: RowBatch = { rows: [], lines: [], bytes };
        const sFrom = sLine;
        let sEnd = 0;
        const step = ({ data: [sRow], errors, meta }: Papa.ParseResult<string[]>) => {
            const sLast = sRow[sRow.length - 1];
            // where the last value is, if it is written without quotes: a CR in them is its own
            const sAt = meta.cursor - 1 - sLast.length;
            if (newline === '\n' && sLast.endsWith('\r') && (sAt === sEnd || sText[sAt - 1] === separator) && sText.startsWith(sLast, sAt))
                sRow[sRow.length - 1] = sLast.slice(0, -1);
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
        new Papa.Parser({ delimiter: separator, newline, step } as Papa.ParseConfig).parse(sText, 0, !last && !sIsTooLong);
        if (sIsTooLong) throw openQuote(sFrom);
        sRest = last ? '' : sText.slice(sEnd);
        yield sBatch;
    }
}

/** The JSON values of an array, or written one after another (JSON Lines), without parsing what is around them. */
async function* readJsonTexts(
    aFile: ImportSource,
    aReading: Reading,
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

const answerOf = <T>(aResult: StageResult<T>): T => {
    if (!aResult.ok) throw new StatementError(aResult.unanswered ? undefined : aResult.reason);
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
    aOptions: Reading,
    aColumns?: readonly string[],
    aSignal?: AbortSignal,
    aPiece = PIECE,
): AsyncGenerator<DataBatch> {
    if (isStageSource(aFile) && isParquet(aFile.name)) return yield* readTyped(aFile, aColumns, aSignal);
    if (isJsonFile(aFile.name)) {
        let columns = aColumns ?? [];
        for await (const { texts, lines, bytes } of readJsonTexts(aFile, aOptions, aPiece, aSignal)) {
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

/** How a file is written, told from its first bytes. */
export interface ToldOptions {
    encoding: Encoding;
    /** There are only English letters so far, and more to come: those tell the encoding. */
    isPlain?: boolean;
    separator: Separator;
    /** Whether it cuts the first row, and most of the others, into as many; not through a quote, as the comma of {"a":1,"b":2} does. */
    splits: boolean;
}
export const detectOptions = async (aFile: ImportSource, aSignal?: AbortSignal): Promise<ToldOptions> => {
    const sBytes = await readHead(aFile, SAMPLE, aSignal);
    const encoding: Encoding =
        sBytes[0] === 0xff && sBytes[1] === 0xfe ? 'utf-16le' : sBytes[0] === 0xfe && sBytes[1] === 0xff ? 'utf-16be' : encodingOf(sBytes);
    const sForeign = foreignAt(sBytes);
    // one letter that its end cuts in two does not tell either
    const isPlain = (sBytes.length >= SAMPLE && (sForeign < 0 || sForeign > sBytes.length - 4)) || undefined;
    const sText = new TextDecoder(encoding).decode(sBytes, { stream: true });
    const newline = newlineOf(sText) ?? '\n';
    // the one most rows, and the first, have as many of; Papa's own guess takes the comma of 1,5;2
    const [sBest] = SEPARATORS.map((separator) => {
        // an empty line may still have its CR
        const { data: sRows, errors } = Papa.parse<string[]>(sText, { preview: 50, delimiter: separator, newline, skipEmptyLines: 'greedy' });
        const width = sRows[0]?.length ?? 0;
        const share = sRows.filter((aRow) => aRow.length === width).length / sRows.length;
        return { separator, width, share, splits: !errors.some(({ code }) => code === 'InvalidQuotes') };
    })
        .filter(({ width, share }) => width > 1 && share > 0.5)
        // one that every row has as many of goes first
        .sort((a, b) => Number(b.share === 1) - Number(a.share === 1) || b.share * b.width - a.share * a.width);
    if (sBest) return { encoding, isPlain, separator: sBest.separator, splits: sBest.splits };
    const sFound = Papa.parse(sText, { preview: 50, newline, delimitersToGuess: [...SEPARATORS] }).meta.delimiter as Separator;
    return { encoding, isPlain, separator: SEPARATORS.includes(sFound) ? sFound : ',', splits: false };
};
