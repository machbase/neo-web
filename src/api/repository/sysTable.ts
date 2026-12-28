import request from '../core';
import { sqlString } from '@/utils/queryText';

// SQL over /web/api/query for the SYS tables the workspace screens keep their data in (#1610).

/** A statement the server refused, or that did not reach it: then there is no `reason`, and a screen says so in its own words. */
export class StatementError extends Error {
    constructor(readonly reason?: string) {
        super(reason || 'The server did not answer.');
    }
}
/** No answer came back: the statement may have been carried out or not. */
export class NoAnswerError extends StatementError {}

/** Why a request failed. A refusal is the server's own answer; a failed request, or a page put up by something in front of the server, has none. */
export const requestError = (aResponse: any): StatementError =>
    new (typeof (aResponse?.success ?? aResponse?.data?.success) === 'boolean' ? StatementError : NoAnswerError)(
        aResponse?.data?.reason || aResponse?.reason || aResponse?.message,
    );

const run = async (aConfig: object) => {
    const sResponse: any = await request(aConfig as any);
    if (sResponse?.success === true) return sResponse;
    throw requestError(sResponse);
};

/** A statement's answer: its columns, their types, and the rows. */
export const readData = async (aSql: string): Promise<{ columns?: string[]; types?: string[]; rows?: any[][] }> =>
    (await run({ method: 'GET', url: `/api/query?q=${encodeURIComponent(aSql)}` })).data ?? {};
export const readRows = async (aSql: string): Promise<any[][]> => (await readData(aSql)).rows ?? [];

/** Goes in the request's body: a long statement does not fit in an address. */
export const runStatement = async (aSql: string): Promise<void> => {
    await run({ method: 'POST', url: '/api/query', data: { q: aSql } });
};

/** Where the catalog keeps a table. */
export interface SysTable {
    id: number;
    databaseId: number;
}

/** Where the catalog keeps a table of SYS; undefined when there is none. Asked of the catalog, not read from an error's words. */
export const findSysTable = async (aName: string): Promise<SysTable | undefined> => {
    const sRow = (
        await readRows(
            'SELECT MT.ID, MT.DATABASE_ID FROM M$SYS_TABLES MT, M$SYS_USERS MU WHERE MT.USER_ID = MU.USER_ID' +
                ` AND MT.DATABASE_NAME = 'MACHBASEDB' AND MU.NAME = 'SYS' AND MT.NAME = ${sqlString(aName)}`,
        )
    )[0];
    return sRow && { id: sRow[0], databaseId: sRow[1] };
};

export const hasSysTable = async (aName: string): Promise<boolean> => (await findSysTable(aName)) !== undefined;
