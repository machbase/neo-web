import request from '../core';
import { stageSource, type StageColumn } from './stages';
import { NoAnswerError, StatementError } from './sysTable';

// Loading a file's rows into a table (#1610). The rows go as the body of a TQL script over /web/api/tql: it takes the
// login's own token and writes as that account, where /db/write answers 401 with token authentication on and writes as
// SYS with it off. The script inserts one row at a time, so a refused row is told with its reason and the others stay.
// `$.db().exec` gives its connection back by itself: measured on 8.7.3, a connection held over the loop is never
// returned when the page goes away half way, and with BEGIN the server's catalog stayed locked.
const INSERT_SCRIPT = `SCRIPT({
    const { insert, marks, rows, stopOnError } = JSON.parse($.payload);
    const db = $.db();
    const refused = [];
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        try {
            const values = row.map((value, j) => (value === null ? 'NULL' : marks[j]));
            db.exec(insert + values.join(', ') + ')', ...row.filter((value) => value !== null));
        } catch (e) {
            refused.push([i, String(e.message || e)]);
            if (stopOnError) break;
        }
    }
    $.yield(JSON.stringify(refused));
})
JSON()`;

/** A value as text, or null. A DATETIME is its epoch in nanoseconds: a number would lose the last digits. */
export type InsertRow = readonly (string | null)[];
/** The row's place in the batch, and the server's reason. */
export type RefusedRow = readonly [number, string];

export interface InsertTarget {
    /** The table, as it is written in SQL. */
    path: string;
    columns: readonly { sql: string; isTime: boolean }[];
    /** Leave every row after the first refusal untried. */
    stopOnError?: boolean;
}

/** An answer that is an error comes as text, which may be a page put up by something in front of the server. */
const answerOf = (aData: any) => {
    if (typeof aData !== 'string') return aData;
    try {
        return JSON.parse(aData);
    } catch {
        return undefined;
    }
};

/**
 * Inserts the rows and answers the ones the server refused. A StatementError means none was tried; a NoAnswerError,
 * that it is not known which were saved.
 */
export const insertRows = async ({ path, columns, stopOnError }: InsertTarget, aRows: readonly InsertRow[]): Promise<RefusedRow[]> => {
    const sResponse: any = await request({
        method: 'POST',
        url: '/api/tql',
        params: { $: INSERT_SCRIPT },
        data: JSON.stringify({
            insert: `INSERT INTO ${path} (${columns.map(({ sql }) => sql).join(', ')}) VALUES (`,
            // FROM_TIMESTAMP(?) alone is described as a time and refuses the number
            marks: columns.map(({ isTime }) => (isTime ? 'FROM_TIMESTAMP(CAST(? AS LONG))' : '?')),
            rows: aRows,
            stopOnError: Boolean(stopOnError),
        }),
        // a line in the console for every batch would push out what the user wrote there
        headers: { 'X-Console-Log-Level': 'NONE' },
    });
    const sAnswer = answerOf(sResponse?.data);
    if (sAnswer?.success === true) {
        const sRefused = sAnswer.data?.rows?.[0]?.[0];
        if (typeof sRefused === 'string') return JSON.parse(sRefused);
        // the server stopped before the end of the batch
        throw new NoAnswerError();
    }
    // 401 and 400 are answered before the script starts
    throw new (sResponse?.status >= 400 && sResponse?.status < 500 ? StatementError : NoAnswerError)(sAnswer?.reason);
};

// ---------- a stage's file, read as it comes ----------

type StageFileRef = Parameters<typeof stageSource>[0];

/** The answer ended before the file did. */
export class CutShortError extends NoAnswerError {}

/**
 * The lines a query answers in NDJSON, as they come. It goes through the app's own request, for the login's token and its
 * renewal, and axios hands its body over unread. Leaving the loop, or the signal, ends the request.
 */
async function* queryLines(aSql: string, aParams: Record<string, string>, aSignal?: AbortSignal): AsyncGenerator<string[]> {
    const sAnswer: any = await request({
        method: 'GET',
        url: '/api/query',
        params: { q: aSql, format: 'ndjson', ...aParams },
        headers: { 'X-Console-Log-Level': 'NONE' },
        adapter: 'fetch',
        responseType: 'stream',
        signal: aSignal,
    });
    if (typeof sAnswer?.getReader !== 'function') {
        const sText: string = sAnswer?.data ? await new Response(sAnswer.data).text().catch(() => '') : '';
        let sReason: string | undefined;
        try {
            sReason = JSON.parse(sText).reason;
        } catch {
            // a page put up by something in front of the server
        }
        throw new (sReason ? StatementError : NoAnswerError)(sReason);
    }
    const sReader: ReadableStreamDefaultReader<Uint8Array> = sAnswer.getReader();
    const sDecoder = new TextDecoder();
    let sRest = '';
    try {
        for (;;) {
            const { done, value } = await sReader.read().catch(() => {
                throw new CutShortError();
            });
            const sText = done ? `${sDecoder.decode()}\n` : sDecoder.decode(value, { stream: true });
            const sEnd = sText.lastIndexOf('\n');
            if (sEnd < 0) {
                sRest += sText;
                continue;
            }
            const sLines = (sRest + sText.slice(0, sEnd)).split('\n').filter((aLine) => aLine.trim());
            sRest = sText.slice(sEnd + 1);
            if (sLines.length) yield sLines;
            if (done) return;
        }
    } finally {
        void sReader.cancel().catch(() => undefined);
    }
}

export interface StagePiece {
    data: Uint8Array<ArrayBuffer>;
    /** Where it ends in the file. */
    end: number;
    /** The whole file's bytes. */
    size: number;
}

/**
 * The file's bytes as they are on the server, `aLimit` pieces of them or all. A read that breaks off half way ends as an
 * answer that is complete (the server does not tell), so the bytes are counted against the file's size.
 */
export async function* readStageBytes(
    aFile: StageFileRef,
    aPiece: number,
    aLimit?: number,
    aSignal?: AbortSignal,
    aExpectedSize?: number,
): AsyncGenerator<StagePiece> {
    const sSource = stageSource(aFile, 'mode=raw', `raw.chunk_bytes=${aPiece}`);
    let end = 0;
    let size = 0;
    let sReadAny = false;
    for await (const sLines of queryLines(
        `SELECT _OFFSET, _TOTAL_SIZE, _CONTENT FROM ${sSource}${aLimit ? ` LIMIT ${aLimit}` : ''}`,
        { binaryformat: 'base64' },
        aSignal,
    ))
        for (const sLine of sLines) {
            const { _OFFSET, _TOTAL_SIZE, _CONTENT } = JSON.parse(sLine);
            if (_OFFSET !== end) throw new CutShortError();
            const sText = atob(_CONTENT);
            const data = new Uint8Array(sText.length);
            for (let i = 0; i < sText.length; i++) data[i] = sText.charCodeAt(i);
            end += data.length;
            size = _TOTAL_SIZE;
            sReadAny = true;
            yield { data, end, size };
        }
    if (!aLimit && (end !== size || (!!aExpectedSize && (!sReadAny || end !== aExpectedSize)))) throw new CutShortError();
}

/** NDJSON is written with Go's own escapes, some of which JSON does not have: `\a`, `\x1b`. */
const mendEscapes = (aLine: string) =>
    aLine.replace(/\\(?:x([\da-f]{2})|U([\da-f]{8})|(.))/gi, (aAll, aByte?: string, aWide?: string, aLetter?: string) => {
        if (aLetter) return aLetter === 'a' ? '\\u0007' : aLetter === 'v' ? '\\u000b' : aAll;
        if (aWide) return JSON.stringify(String.fromCodePoint(parseInt(aWide, 16))).slice(1, -1);
        // a byte that is no character in UTF-8
        return parseInt(aByte!, 16) < 0x80 ? `\\u00${aByte}` : '\ufffd';
    });

const quoted = (aName: string) => `"${aName.replace(/"/g, '""')}"`;
/** The server rounds a DOUBLE to 6 places in its answer, and JSON.parse a long number: both are asked for as text. */
const exactly = ({ name, type }: StageColumn) => (/^(u?int64|hugeint|double|float)$/i.test(type) ? `CAST(${quoted(name)} AS VARCHAR(64))` : quoted(name));
const cellText = (aValue: unknown, { type }: StageColumn): string => {
    if (aValue === null || aValue === undefined) return '';
    // the server writes 5.2611 as 5.2610999999999999, and a FLOAT cut short: the same number, as it is usually written
    if (/^(double|float)$/i.test(type) && Number(aValue)) {
        const sNumber = /^float$/i.test(type) ? Math.fround(Number(aValue)) : Number(aValue);
        if (Number.isFinite(sNumber)) return String(sNumber);
    }
    return typeof aValue === 'object' ? JSON.stringify(aValue) : String(aValue);
};

/**
 * The rows of a file that has types of its own (Parquet), each value as text that loses nothing: an instant in ISO with a
 * Z, a time without a zone without one. The caller counts the rows against COUNT(*).
 */
export async function* readStageRows(aFile: StageFileRef, aColumns: readonly StageColumn[], aSignal?: AbortSignal): AsyncGenerator<string[][]> {
    const sSelect = aColumns.map((aColumn, i) => `${exactly(aColumn)} AS C${i}`).join(', ');
    for await (const sLines of queryLines(
        `SELECT ${sSelect} FROM ${stageSource(aFile)}`,
        { tz: 'UTC', timeformat: '2006-01-02T15:04:05.999999999Z07:00' },
        aSignal,
    ))
        yield sLines.map((aLine) => {
            const sRow = JSON.parse(aLine.includes('\\') ? mendEscapes(aLine) : aLine);
            return aColumns.map((aColumn, i) => cellText(sRow[`C${i}`], aColumn));
        });
}
