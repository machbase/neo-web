import request from '../core';
import { getUserName } from '@/utils';
import { sqlString } from '@/utils/queryText';

// SQL over /web/api/query (#1610). What the workspace screens keep is in tables of the account signed in, one set for each
// account in its own schema: an account cannot give another a right to its tables, so none reads what another keeps.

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
export interface CatalogEntry {
    id: number;
    databaseId: number;
}

/** Undefined when there is none. Asked of the catalog, not read from an error's words. */
const findTable = async (aOwner: string, aName: string): Promise<CatalogEntry | undefined> => {
    const sRow = (
        await readRows(
            'SELECT MT.ID, MT.DATABASE_ID FROM M$SYS_TABLES MT, M$SYS_USERS MU WHERE MT.USER_ID = MU.USER_ID' +
                ` AND MT.DATABASE_NAME = 'MACHBASEDB' AND MU.NAME = ${sqlString(aOwner)} AND MT.NAME = ${sqlString(aName)}`,
        )
    )[0];
    return sRow && { id: sRow[0], databaseId: sRow[1] };
};

/** A table of the server's own. */
export const findSysTable = (aName: string) => findTable('SYS', aName);

/** The account signed in, as the catalog writes it. */
export const accountName = () => String(getUserName() || 'SYS').toUpperCase();
/** The whole name of a table of the account signed in: asked for each time, as another may sign in without the page being read again. */
export const ownTable = (aName: string) => `MACHBASEDB.${accountName()}.${aName}`;
/** Of the account signed in only: SYS sees the ones of the same name that others have. */
export const findOwnTable = (aName: string) => findTable(accountName(), aName);
export const hasOwnTable = async (aName: string): Promise<boolean> => (await findOwnTable(aName)) !== undefined;
