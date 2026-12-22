import request from '../core';
import { sqlString } from '@/utils/queryText';

// SQL over /web/api/query for the SYS tables the workspace screens keep their data in (#1610).

/** A statement the server refused, or that did not reach it. */
export class StatementError extends Error {
    constructor(readonly reason?: string) {
        super(reason || 'The server did not answer.');
    }
}

const run = async (aConfig: object) => {
    const sResponse: any = await request(aConfig as any);
    if (sResponse?.success !== true) throw new StatementError(sResponse?.data?.reason || sResponse?.reason || sResponse?.message);
    return sResponse;
};

export const readRows = async (aSql: string): Promise<any[][]> => (await run({ method: 'GET', url: `/api/query?q=${encodeURIComponent(aSql)}` })).data?.rows ?? [];

/** Goes in the request's body: a long statement does not fit in an address. */
export const runStatement = async (aSql: string): Promise<void> => {
    await run({ method: 'POST', url: '/api/query', data: { q: aSql } });
};

/** Whether SYS has the table. Asked of the catalog, not read from an error's words. */
export const hasSysTable = async (aName: string): Promise<boolean> =>
    (
        await readRows(
            'SELECT MT.ID FROM M$SYS_TABLES MT, M$SYS_USERS MU WHERE MT.USER_ID = MU.USER_ID' +
                ` AND MT.DATABASE_NAME = 'MACHBASEDB' AND MU.NAME = 'SYS' AND MT.NAME = ${sqlString(aName)}`,
        )
    ).length > 0;
