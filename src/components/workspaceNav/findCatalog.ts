import { listCatalogTables } from '@/api/repository/catalog';
import { readRows } from '@/api/repository/sysTable';
import { COLUMN_HIDDEN_REGEX, E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import { getUserName } from '@/utils';
import { getCurrentDatabaseName, isMountedDatabaseName } from '@/utils/currentDatabaseState';
import { getColumnType } from '@/utils/dashboardUtil';
import { sqlContains, sqlIdentifier, sqlIdentifierPath } from '@/utils/queryText';

// What quick find (#1610) asks the server for: the tables once, then the tags and columns of each text.
//
// Tags come from `_<TABLE>_META`, one row a tag. Measured on 8.7.3 with 100,000 tags in the table: 5ms to look through
// it all, against 60ms for `V$<TABLE>_STAT`; twenty of them in one UNION ALL, 80ms, and under 2ms once enough are found
// (the outer LIMIT stops the rest). So tables are read twenty at a time, no further once there are enough tags, and
// never more than SEARCHED_TABLES.

/** Tags or columns taken for one text. */
export const FOUND_LIMIT = 50;
/** TAG tables looked through for one text. */
export const SEARCHED_TABLES = 100;
const TABLES_PER_READ = 20;
/** Columns read before the tables this account cannot see are left out. */
const COLUMN_ROWS = 1000;

export interface FindTable {
    key: string;
    database: string;
    user: string;
    table: string;
    /** TAG, LOG, LOOKUP… */
    kind: string;
    /** As short as it can be and still be told apart: with its owner or database when they are not the session's. */
    label: string;
    /** The column that holds the tag names: TAG tables this account may read. */
    tagColumn?: string;
}
export interface FindTag {
    table: FindTable;
    tag: string;
}
export interface FindColumn {
    table: FindTable;
    column: string;
    type: string;
}
export interface Found<T> {
    items: T[];
    /** There are more than were taken. */
    more: boolean;
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** The data explorer's tables: the session's database first, mounted ones last. */
export const readFindTables = async (): Promise<FindTable[]> => {
    const [sTables, sTagColumns] = await Promise.all([
        listCatalogTables(),
        readRows(`SELECT DATABASE_ID, TABLE_ID, NAME FROM M$SYS_COLUMNS WHERE BITAND(FLAG, ${E_COLUMN_FLAG.TAGNAME}) = ${E_COLUMN_FLAG.TAGNAME}`),
    ]);
    const sTagColumnOf = new Map(sTagColumns.map(([aDatabaseId, aTableId, aName]) => [`${aDatabaseId}.${aTableId}`, String(aName)]));
    const sSession = getCurrentDatabaseName().toUpperCase();
    const sUser = String(getUserName() ?? '').toUpperCase();
    const rank = ({ database }: FindTable) => (database.toUpperCase() === sSession ? 0 : isMountedDatabaseName(database) ? 2 : 1);

    return sTables
        .map(({ database, databaseId, user, name, id, kind, readable }): FindTable => {
            const key = `${databaseId}.${id}`;
            const label = database.toUpperCase() !== sSession ? `${database}.${user}.${name}` : user.toUpperCase() !== sUser ? `${user}.${name}` : name;
            return { key, database, user, table: name, kind, label, tagColumn: readable && kind === 'TAG' ? sTagColumnOf.get(key) : undefined };
        })
        .sort((a, b) => rank(a) - rank(b) || byText(a.label, b.label));
};

/** The tags whose name contains the text. `aIsStale` stops it between reads. */
export const findTags = async (aTables: readonly FindTable[], aText: string, aIsStale: () => boolean): Promise<Found<FindTag>> => {
    const sTables = aTables.filter((aTable) => aTable.tagColumn).slice(0, SEARCHED_TABLES);
    const items: FindTag[] = [];
    for (let sFrom = 0; sFrom < sTables.length && items.length <= FOUND_LIMIT && !aIsStale(); sFrom += TABLES_PER_READ) {
        const sSelects = sTables.slice(sFrom, sFrom + TABLES_PER_READ).map(({ database, user, table, tagColumn }, i) => {
            const sColumn = sqlIdentifier(tagColumn);
            return `SELECT ${sFrom + i} AS T, ${sColumn} AS TAG FROM ${sqlIdentifierPath(database, user, `_${table}_META`)} WHERE ${sColumn} LIKE ${sqlContains(aText)}`;
        });
        const sRows = await readRows(`SELECT T, TAG FROM (${sSelects.join(' UNION ALL ')}) LIMIT ${FOUND_LIMIT + 1 - items.length}`);
        for (const [aIndex, aTag] of sRows) items.push({ table: sTables[aIndex], tag: String(aTag) });
    }
    return {
        items: items.slice(0, FOUND_LIMIT).sort((a, b) => byText(a.tag, b.tag) || byText(a.table.label, b.table.label)),
        more: items.length > FOUND_LIMIT,
    };
};

/** The columns whose name contains the text, without the hidden ones (`_RID`, `_ARRIVAL_TIME`…). */
export const findColumns = async (aTables: readonly FindTable[], aText: string): Promise<Found<FindColumn>> => {
    const sTables = new Map(aTables.map((aTable) => [aTable.key, aTable]));
    const sRows = await readRows(
        'SELECT MC.DATABASE_ID, MC.TABLE_ID, MC.NAME, MC.TYPE FROM M$SYS_COLUMNS MC, M$SYS_TABLES MT' +
            ` WHERE MT.DATABASE_ID = MC.DATABASE_ID AND MT.ID = MC.TABLE_ID AND MT.FLAG = 0 AND MC.NAME LIKE ${sqlContains(aText)} LIMIT ${COLUMN_ROWS}`,
    );
    const items: FindColumn[] = [];
    for (const [aDatabaseId, aTableId, aName, aType] of sRows) {
        const table = sTables.get(`${aDatabaseId}.${aTableId}`);
        if (table && !COLUMN_HIDDEN_REGEX.test(aName)) items.push({ table, column: String(aName), type: getColumnType(aType).toUpperCase() });
    }
    items.sort((a, b) => byText(a.column, b.column) || byText(a.table.label, b.table.label));
    return { items: items.slice(0, FOUND_LIMIT), more: items.length > FOUND_LIMIT || sRows.length === COLUMN_ROWS };
};
