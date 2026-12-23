import { hasSysTable, readRows, runStatement } from './sysTable';
import type { SysTableSpec } from './sysTableSetup';
import { sqlString } from '@/utils/queryText';

// Which accounts can view a document (#1610): one row an account of a document. They see the version published last,
// so what is saved later is not seen until it is published too. Only SYS reads and writes the table; the others read
// what is shared with them through a view (see workspaceShares).

const TABLE_NAME = '_NEO_WS_ACCESS';
export const ACCESS_TABLE = `MACHBASEDB.SYS.${TABLE_NAME}`;

export const ACCESS_TABLE_SPEC: SysTableSpec = {
    name: TABLE_NAME,
    columns: [
        { name: 'DOC_ID', type: 'VARCHAR(36)', rule: 'NOT NULL' },
        // an account dropped and made again under the same name has another number, and does not get the old one's documents
        { name: 'ACCOUNT_ID', type: 'INTEGER', rule: 'NOT NULL' },
        { name: 'ACCOUNT_NAME', type: 'VARCHAR(80)', rule: 'NOT NULL' },
        { name: 'ROLE', type: 'VARCHAR(8)', rule: 'NOT NULL' },
        { name: 'GRANTED_BY', type: 'VARCHAR(80)', rule: 'NOT NULL' },
        { name: 'GRANTED_AT', type: 'DATETIME', rule: 'NOT NULL' },
    ],
    indexes: [
        { name: `${TABLE_NAME}_UX1`, columns: ['DOC_ID', 'ACCOUNT_ID'], unique: true },
        { name: `${TABLE_NAME}_IX1`, columns: ['ACCOUNT_ID'] },
    ],
};

export interface WorkspaceShare {
    accountId: number;
    account: string;
}
export const byAccount = (a: WorkspaceShare, b: WorkspaceShare) => a.account.localeCompare(b.account);

/**
 * Whom each document is shared with, by its id, in one read: every document, or the one asked for. One that is not
 * there is shared with nobody; an account that was dropped is left out.
 */
export const readAllShares = async (aDocId?: string): Promise<Record<string, WorkspaceShare[]>> => {
    // the table is made with the first that is shared
    if (!(await hasSysTable(TABLE_NAME))) return {};
    const sOfOne = aDocId === undefined ? '' : ` AND A.DOC_ID = ${sqlString(aDocId)}`;
    const sRows = await readRows(`SELECT A.DOC_ID, A.ACCOUNT_ID, U.NAME FROM ${ACCESS_TABLE} A, M$SYS_USERS U WHERE A.ACCOUNT_ID = U.USER_ID${sOfOne}`);
    const sShares: Record<string, WorkspaceShare[]> = {};
    for (const [sDocId, accountId, account] of sRows) (sShares[sDocId] ??= []).push({ accountId, account });
    for (const aShares of Object.values(sShares)) aShares.sort(byAccount);
    return sShares;
};

/** Whom the document is shared with. */
export const readShares = async (aDocId: string): Promise<WorkspaceShare[]> => (await readAllShares(aDocId))[aDocId] ?? [];

export const removeShares = async (aDocId: string) => {
    if (await hasSysTable(TABLE_NAME)) await runStatement(`DELETE FROM ${ACCESS_TABLE} WHERE DOC_ID = ${sqlString(aDocId)}`);
};
