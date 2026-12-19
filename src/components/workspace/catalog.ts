import { useEffect, useState } from 'react';
import request from '@/api/core';
import { getTableList } from '@/api/repository/api';
import { isDatabaseWritable } from '@/utils/currentDatabaseState';
import { sqlIdentifier, sqlIdentifierPath, sqlString, sqlQuotedIdentifier } from '@/utils/queryText';
import { getColumnType } from '@/utils/dashboardUtil';
import {
    buildQualifiedTableName,
    CheckTableFlag,
    filterVisibleTableRows,
    GettColumnFlag,
    hasTablePermission,
    parseTablePrivilege,
    TABLE_PERMISSION,
} from '../side/DBExplorer/utils';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import type { Grid } from '../sql/results';
import type { Source } from './workspace';
import { columnDefinition } from './columnDefinition';
export { columnDefinition };

export type Table = {
    db: string;
    owner: string;
    name: string;
    full: string;
    kind: string;
    type: number;
    id: number;
    dbId: number;
    row: (string | number)[];
    writable: boolean;
};
export type Column = {
    name: string;
    type: string;
    code: number;
    size: number;
    desc: string;
    pk: boolean;
    required: boolean;
    auto: boolean;
    precision: number;
    scale: number;
};

export function asTable(row: (string | number)[]): Table {
    const [db, owner, name] = [row[0], row[1], row[3]].map(String);
    const type = Number(row[4]),
        dbId = Number(row[6]),
        id = Number(row[2]);
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(dbId)) throw new Error('Unrecognized table identifiers.');
    const full = buildQualifiedTableName({ dbName: db, userName: owner, tableName: name });
    const writable =
        isDatabaseWritable(dbId) &&
        (isCurUserEqualAdmin() ||
            owner === getUserName()?.toUpperCase() ||
            hasTablePermission(parseTablePrivilege(row[7]), TABLE_PERMISSION.INSERT));
    return { db, owner, name, full, type, kind: CheckTableFlag(type), dbId, id, row, writable };
}

export function useTables(active: boolean, revision = 0, initial?: string) {
    const [tables, set] = useState<Table[]>([]);
    const [key, select] = useState(initial || '');
    const [error, fail] = useState('');
    const [busy, loading] = useState(true);
    useEffect(() => {
        if (!active) return;
        let disposed = false;
        loading(true);
        getTableList()
            .then((r: any) => {
                if (disposed) return;
                if (!Array.isArray(r?.data?.rows)) throw new Error(r?.data?.reason || r?.reason || 'Unable to load tables.');
                const items = filterVisibleTableRows(r.data.rows)
                    .filter((row) => Number(row[5]) === 0)
                    .map(asTable);
                set(items);
                fail('');
            })
            .catch((e) => {
                if (!disposed) fail(String(e));
            })
            .finally(() => {
                if (!disposed) loading(false);
            });
        return () => {
            disposed = true;
        };
    }, [active, revision]);
    return { tables, table: tables.find((t) => t.full === key), select, key, error, busy };
}

export async function readGrid(q: string, signal?: AbortSignal, format = 'ns.str'): Promise<Grid> {
    const response: any = await request({ url: '/api/query', method: 'POST', data: { q, timeformat: format }, signal });
    if (!response?.success || !Array.isArray(response.data?.rows))
        throw new Error(response?.data?.reason || response?.reason || response?.message || 'Query failed.');
    return response.data;
}

// Identify each response by its SQL as well as cancelling obsolete reads. A change
// of table must never leave another object's rows available under a new heading.
export function useGrid(q: string | undefined, revision = 0) {
    const [state, set] = useState<{ q: string; data?: Grid; error?: string }>();
    useEffect(() => {
        if (!q) return;
        const controller = new AbortController();
        readGrid(q, controller.signal)
            .then((data) => {
                if (!controller.signal.aborted) set({ q, data });
            })
            .catch((e) => {
                if (!controller.signal.aborted) set({ q, error: e.message });
            });
        return () => controller.abort();
    }, [q, revision]);
    return q && state?.q === q ? state : { data: undefined, error: undefined };
}

export const columnSql = (t: Table) =>
    `SELECT NAME,TYPE,LENGTH,ID,FLAG,IS_PRIMARY_KEY,IS_NOT_NULL,IS_AUTO_INCREMENT,PRECISION,SCALE FROM M$SYS_COLUMNS WHERE TABLE_ID=${t.id} AND DATABASE_ID=${t.dbId} AND ID < 65534 ORDER BY ID`;
export const parseColumns = (grid?: Grid): Column[] =>
    (grid?.rows || [])
        .map(([name, code, size, , flag, pk, nn, auto, p, s]) => ({
            name: String(name),
            type: String(getColumnType(Number(code)) || 'unknown').toUpperCase(),
            code: Number(code),
            size: Number(size),
            desc: GettColumnFlag(Number(flag), Number(code)),
            pk: !!Number(pk),
            required: !!Number(nn),
            auto: !!Number(auto),
            precision: Number(p),
            scale: Number(s),
        }))
        .filter((c) => !['_RID', '_ARRIVAL_TIME'].includes(c.name));
export function tableSource(t: Table, columns: Column[], tag?: string): Source {
    return {
        table: t.full,
        tag,
        name: columns.find((c) => c.desc === 'tag name')?.name,
        time: columns.find((c) => c.desc === 'base time')?.name || columns.find((c) => c.type === 'DATETIME')?.name,
        value:
            columns.find((c) => c.desc === 'summarized')?.name ||
            columns.find(
                (c) => ['SHORT', 'INTEGER', 'LONG', 'FLOAT', 'DOUBLE'].includes(c.type) && !c.desc.startsWith('base'),
            )?.name,
        zone: 'LOCAL',
        aggregate: 'avg',
    };
}
export function sourceSQL(s: Source, limit = 100, ordered = true) {
    const clauses: string[] = [];
    const time = s.time && sqlIdentifier(s.time);
    if (s.name && s.tag) clauses.push(sqlIdentifier(s.name) + ' = ' + sqlString(s.tag));
    if (time && s.start !== undefined && s.end !== undefined) {
        if (!Number.isSafeInteger(s.start) || !Number.isSafeInteger(s.end) || s.end < s.start)
            throw new Error('Invalid time range.');
        clauses.push(`${time} BETWEEN ${BigInt(s.start) * 1000000n} AND ${BigInt(s.end) * 1000000n + 999999n}`);
    }
    let sql = 'SELECT * FROM ' + sqlIdentifierPath(s.table);
    if (clauses.length) sql += '\nWHERE ' + clauses.join(' AND ');
    if (time && ordered) sql += '\nORDER BY ' + time + ' DESC';
    return sql + (limit ? '\nLIMIT ' + limit : '') + ';';
}
// A native BOOLEAN in the current web query driver produces an empty row stream.
// Project it explicitly for catalog previews and preserve SQL NULL.
export function previewSQL(s: Source, cols: Column[]) {
    const statement = sourceSQL(s, 100);
    if (!cols.some((c) => c.type === 'BOOLEAN')) return statement;
    const fields = cols.map((c) => {
        const id = sqlQuotedIdentifier(c.name);
        return c.type === 'BOOLEAN' ? `CASE WHEN ${id} THEN 'true' WHEN NOT ${id} THEN 'false' ELSE NULL END AS ${id}` : id;
    });
    return statement.replace('SELECT *', () => 'SELECT ' + fields.join(', '));
}
export function tableDDL(t: Table, cols: Column[]) {
    const keys = cols.filter((c) => c.pk);
    const composite = t.kind === 'TRANSACTION' && keys.length > 1;
    const render = (c: Column) =>
        '    ' +
        sqlIdentifier(c.name) +
        ' ' +
        columnDefinition(c) +
        (c.pk
            ? composite
                ? ''
                : ' PRIMARY KEY'
            : c.desc.startsWith('base')
              ? c.desc === 'base distance'
                  ? ' BASEDISTANCE'
                  : ' BASETIME'
              : c.desc === 'summarized'
                ? ' SUMMARIZED'
                : c.required
                  ? ' NOT NULL'
                  : '') +
        (c.auto ? ' AUTO_INCREMENT' : '');
    const data = cols.filter((c) => !c.desc.startsWith('meta')),
        meta = cols.filter((c) => c.desc.startsWith('meta'));
    return (
        'CREATE ' +
        (t.kind === 'TRANSACTION' ? '' : t.kind + ' ') +
        'TABLE ' +
        sqlIdentifierPath(t.full) +
        ' (\n' +
        data.map(render).join(',\n') +
        (composite ? ',\n    PRIMARY KEY (' + keys.map((c) => sqlIdentifier(c.name)).join(', ') + ')' : '') +
        '\n)' +
        (meta.length ? ' METADATA (\n' + meta.map(render).join(',\n') + '\n)' : '') +
        ';'
    );
}
export function displayTime(value: unknown) {
    if (value == null || Number(value) === 0) return '—';
    const date = new Date(Number(value) / 1e6);
    return isNaN(date.getTime()) ? String(value) : date.toISOString().replace('T', ' ').replace('Z', ' UTC');
}
export const readableGrid = (grid: Grid): Grid => ({
    ...grid,
    rows: grid.rows.map((row) => row.map((v, i) => (grid.types[i] === 'datetime' ? displayTime(v) : v))),
});

export const fixedWindow = (source: Source, end = Date.now(), duration = 3600000) => ({
    ...source,
    start: end - duration,
    end,
});
