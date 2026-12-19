import { useEffect, useMemo, useState } from 'react';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { sqlContains, sqlIdentifier, sqlIdentifierPath, sqlString } from '@/utils/queryText';
import { HIERARCHY_RESERVED_NAME, pickHierarchyColumn } from '@/api/repository/tagHierarchy';
import { E_COLUMN_FLAG, hasTablePermission, parseTablePrivilege, TABLE_PERMISSION } from '../side/DBExplorer/utils';
import { readGrid, type Table } from './catalog';
import { assetPath } from './sensors';
import type { WorkspacePage } from './workspace';

export type DataMatch = {
    kind: 'Table' | 'Column' | 'Tag' | 'Equipment';
    table: Table;
    title: string;
    detail: string;
    tags?: string[];
};

export const SIGNAL_LIMIT = 6;
const SEARCH_BATCH = 8;
const SEARCH_ROWS = 24;
const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
export const matchesText = (name: string, term: string) =>
    normalize(term)
        .split(' ')
        .every((word) => name.toLowerCase().includes(word));
export function canReadTable(table: Table) {
    return (
        isCurUserEqualAdmin() ||
        table.owner.toUpperCase() === getUserName()?.toUpperCase() ||
        hasTablePermission(parseTablePrivilege(table.row[7]), TABLE_PERMISSION.SELECT)
    );
}

export function matchTarget(hit: DataMatch, analyze = !!hit.tags): Omit<WorkspacePage, 'page'> {
    return {
        table: hit.table.full,
        view: analyze ? 'Analyze' : hit.kind === 'Column' ? 'Columns' : 'Preview',
        target: hit.kind === 'Column' ? hit.title : undefined,
        source: hit.tags ? { table: hit.table.full, tag: hit.tags[0] } : undefined,
        signals: hit.tags,
        asset:
            hit.kind === 'Equipment'
                ? hit.title
                : hit.kind === 'Tag'
                  ? hit.detail.slice(hit.table.full.length).replace(/^ · /, '')
                  : undefined,
    };
}

export function signalSearchSql(
    table: Table,
    name: string,
    json: string[],
    term: string,
    limit: number,
    includeSchema = false,
) {
    const fields = [name, ...json].map(sqlIdentifier);
    const where = [fields[0] + ' <> ' + sqlString(HIERARCHY_RESERVED_NAME)];
    if (term.trim())
        for (const word of term.trim().split(/\s+/)) {
            where.push('(' + fields.map((f) => f + ' LIKE ' + sqlContains(word)).join(' OR ') + ')');
        }
    const schema = fields[0] + ' = ' + sqlString(HIERARCHY_RESERVED_NAME);
    const condition = includeSchema ? schema + ' OR (' + where.join(' AND ') + ')' : where.join(' AND ');
    const ordering = includeSchema ? 'CASE WHEN ' + schema + ' THEN 0 ELSE 1 END, ' : '';
    return `SELECT ${fields.join(', ')} FROM ${sqlIdentifierPath(table.full)} METADATA WHERE ${condition} ORDER BY ${ordering}${fields[0]} LIMIT ${limit}`;
}

export function signalMatches(table: Table, rows: unknown[][], term: string, fields: string[] = []): DataMatch[] {
    const schema = pickHierarchyColumn(fields, rows.find((r) => r[0] === HIERARCHY_RESERVED_NAME) || []);
    const keys = schema ? (schema.doc.schema as unknown[]).filter((v): v is string => typeof v === 'string') : [];
    const hierarchyColumn = schema ? fields.indexOf(schema.name) - 1 : -1;
    const groups = new Map<string, string[]>();
    const hits: DataMatch[] = [];
    for (const [tag, ...docs] of rows.filter((r) => r[0] !== HIERARCHY_RESERVED_NAME).slice(0, SEARCH_ROWS)) {
        if (typeof tag !== 'string') continue;
        const paths =
            hierarchyColumn >= 0
                ? [assetPath(tag, docs[hierarchyColumn], keys).join(' / ')]
                : docs.map((doc) => assetPath(tag, doc, []).join(' / '));
        const fallback = assetPath(tag, undefined, []).join(' / ');
        const path =
            paths.find((p) => p !== fallback && matchesText(p, term)) || paths.find((p) => p !== fallback) || fallback;
        if (path !== 'Unassigned' && (matchesText(path, term) || matchesText(fallback, term))) {
            const group = groups.get(path) || [];
            group.push(tag);
            groups.set(path, group);
        }
        hits.push({
            kind: 'Tag',
            table,
            title: tag,
            detail: table.full + (path === 'Unassigned' ? '' : ' · ' + path),
            tags: [tag],
        });
    }
    const assets = [...groups].map(
        ([path, tags]): DataMatch => ({
            kind: 'Equipment',
            table,
            title: path,
            detail:
                table.full +
                ' · ' +
                Math.min(SIGNAL_LIMIT, tags.length) +
                (tags.length > SIGNAL_LIMIT ? ' of ' + tags.length : '') +
                (tags.length === 1 ? ' matching signal' : ' matching signals'),
            tags: tags.slice(0, SIGNAL_LIMIT),
        }),
    );
    return [...assets, ...hits];
}

// Query only materialized catalog IDs visible to this login. Do not scan user
// measurements for text. Short batches cap both outstanding work and result size.
export async function searchData(tables: Table[], term: string, signal: AbortSignal) {
    const groups = new Map<number, Table[]>();
    for (const t of tables) {
        const group = groups.get(t.dbId) || [];
        group.push(t);
        groups.set(t.dbId, group);
    }
    const columns: DataMatch[] = [];
    const signals: DataMatch[] = [];
    let unavailable = 0,
        limited = false;
    const scans: (() => Promise<void>)[] = [];
    for (const [dbId, list] of groups) {
        if (signal.aborted) break;
        const ids = new Map(list.map((t) => [t.id, t]));
        const names = new Map<number, string>();
        const json = new Map<number, string[]>();
        const params = term
            .trim()
            .split(/\s+/)
            .map((w) => 'NAME LIKE ' + sqlContains(w))
            .join(' AND ');
        const q = `SELECT TABLE_ID,NAME,TYPE,FLAG FROM M$SYS_COLUMNS WHERE DATABASE_ID=${dbId} AND TABLE_ID IN (${[...ids.keys()].join(',')}) AND ID < 65534 AND ((${params}) OR BITAND(FLAG,${E_COLUMN_FLAG.TAGNAME | E_COLUMN_FLAG.METACOLUMN}) <> 0) ORDER BY TABLE_ID,ID LIMIT 2001`;
        try {
            const grid = await readGrid(q, signal);
            limited ||= grid.rows.length > 2000;
            for (const [id, col, type, flags] of grid.rows.slice(0, 2000)) {
                const t = ids.get(Number(id));
                if (!t || typeof col !== 'string' || col === '_ARRIVAL_TIME') continue;
                if (matchesText(col, term)) columns.push({ kind: 'Column', table: t, title: col, detail: t.full });
                if (t.kind !== 'TAG') continue;
                if (Number(flags) & E_COLUMN_FLAG.TAGNAME) names.set(t.id, col);
                if (Number(type) === 61 && Number(flags) & E_COLUMN_FLAG.METACOLUMN)
                    json.set(t.id, [...(json.get(t.id) || []), col]);
            }
            for (const [id, name] of names) {
                const t = ids.get(id)!;
                scans.push(async () => {
                    try {
                        const fields = json.get(id) || [];
                        const data = await readGrid(
                            signalSearchSql(t, name, fields, term, SEARCH_ROWS + 2, fields.length > 0),
                            signal,
                        );
                        limited ||= data.rows.filter((row) => row[0] !== HIERARCHY_RESERVED_NAME).length > SEARCH_ROWS;
                        signals.push(...signalMatches(t, data.rows, term, data.columns));
                    } catch {
                        if (!signal.aborted) unavailable++;
                    }
                });
            }
        } catch {
            if (!signal.aborted) unavailable += list.length;
        }
    }
    for (let i = 0; i < scans.length && !signal.aborted; i += 2) await Promise.all(scans.slice(i, i + 2).map((fn) => fn()));
    const results = [...columns, ...signals].sort((a, b) => {
        const rank = (h: DataMatch) =>
            normalize(h.title) === term ? 0 : h.kind === 'Equipment' ? 1 : h.kind === 'Tag' ? 2 : 3;
        return (
            rank(a) - rank(b) ||
            (b.tags?.length || 0) - (a.tags?.length || 0) ||
            a.title.localeCompare(b.title) ||
            a.table.full.localeCompare(b.table.full)
        );
    });
    return { results, unavailable, limited };
}

type Page = Awaited<ReturnType<typeof searchData>> & { tables: Table[]; term: string; scanned: number };
export function useDataSearch(tables: Table[], text: string) {
    const term = normalize(text);
    const [cursor, advance] = useState<Page>();
    const [state, setState] = useState<Page>();
    const readable = useMemo(() => tables.filter(canReadTable), [tables]);
    const prior = cursor?.term === term && cursor.tables === tables ? cursor : undefined;
    const valid = term && state?.term === term && state.tables === tables ? state : undefined;
    useEffect(() => {
        if (!term || !readable.length) return;
        const ctrl = new AbortController();
        const timer = window.setTimeout(
            async () => {
                const list = readable
                    .slice()
                    .sort((a, b) => Number(matchesText(b.full, term)) - Number(matchesText(a.full, term)));
                const batch: Table[] = [];
                let tags = 0;
                const start = prior?.scanned || 0;
                for (const t of list.slice(start, start + 64)) {
                    if (t.kind === 'TAG' && ++tags > SEARCH_BATCH) break;
                    batch.push(t);
                }
                try {
                    const data = await searchData(batch, term, ctrl.signal);
                    if (!ctrl.signal.aborted)
                        setState({
                            term,
                            tables,
                            scanned: start + batch.length,
                            results: [...(prior?.results || []), ...data.results],
                            unavailable: (prior?.unavailable || 0) + data.unavailable,
                            limited: !!prior?.limited || data.limited,
                        });
                } catch {
                    if (!ctrl.signal.aborted)
                        setState({
                            term,
                            tables,
                            scanned: readable.length,
                            results: [],
                            unavailable: batch.length,
                            limited: false,
                        });
                }
            },
            prior ? 0 : 270,
        );
        return () => {
            window.clearTimeout(timer);
            ctrl.abort();
        };
    }, [term, tables, readable, prior]);
    const tableHits = term
        ? readable
              .filter((t) => matchesText(t.full, term))
              .map(
                  (table): DataMatch => ({
                      kind: 'Table',
                      table,
                      title: table.name,
                      detail: table.full + ' · ' + table.kind,
                  }),
              )
        : [];
    const loading = !!term && !!readable.length && (!valid || valid === prior);
    return {
        hits: [...tableHits, ...(valid?.results || [])],
        loading,
        more: !!valid && !loading && valid.scanned < readable.length,
        loadMore: () => advance(valid),
        limited: valid?.limited,
        unavailable: valid?.unavailable || 0,
    };
}
