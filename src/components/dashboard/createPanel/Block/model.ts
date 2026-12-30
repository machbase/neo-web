import { getCurrentDatabaseId, isMountedDatabase, isMountedDatabaseName, isSameDatabaseId, normalizeDatabaseId } from '@/utils/currentDatabaseState';
import { matchesQualifiedName, qualifySiblingObject } from '@/utils/qualifiedTableName';
import { VARIABLE_REGEX } from '@/utils/dashboardVariableText';
import { removeV$Table } from '@/utils/dbUtils';
import { E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import { panelSpec } from '@/utils/dashboardTypes/panelSpecs';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { repairDashboardBlockForTableColumns } from '@/utils/dashboardBlockColumns';
import { expandedTagFilters } from '@/utils/dashboardConditions';
import { typedFilterSql } from '@/utils/dashboardFilterOperators';
import type { Conversion, DraftKey, DraftRows } from './types';

/**
 * The `V$<TABLE>_STAT` view that belongs to a table-list row.
 *
 * Rows arrive from `parseDashboardTables`, which since v8.7 always qualifies a name to
 * `database.owner.table`. The decoration therefore has to land on the last segment alone:
 * treating the name as `owner.table` and prefixing the whole thing built
 * `MACHBASEDB.V$SYS_STAT`, which the engine reads as a user named MACHBASEDB and rejects with
 * `ERR-2080, User (MACHBASEDB) does not exist`. Row indices follow E_TABLE_INFO — 1 is
 * USER_NAME, 3 is TABLE_NAME. The owner argument only matters for a row whose name carries no
 * owner of its own, which is not a shape the current query produces; it is passed so the
 * helper stays correct if one ever does.
 */
export const statViewNameOf = (aRow: any[]): string =>
    qualifySiblingObject(String(aRow?.[1] ?? ''), String(aRow?.[3] ?? ''), (aName) => `V$${aName}_STAT`);

/**
 * The table-list row a block's stored table name refers to.
 *
 * Two names lead to one row: the table itself, and its `V$<TABLE>_STAT` view, which a Gauge /
 * Pie / Liquid fill panel stores in the very same field.
 *
 * An exact hit wins outright — that is what a config written on v8.7 holds. Failing that the
 * name is under-qualified, which a config written earlier always is, and the short name is now
 * genuinely ambiguous: `ATABLE` exists in three databases on a test server, and `SYS.ATABLE`
 * and `KEV.ATABLE` sit side by side within one. So the missing parts are supplied from what
 * the config does carry — its `userName`, and the database the session is in, which is what
 * the short name meant when it was written and what the engine still resolves it to.
 *
 * When that still leaves more than one candidate the answer is nothing rather than a guess:
 * `find` would otherwise return whichever row the engine happened to list first — measured,
 * `ATABLE` comes back MACHBASEDB-first and `DEMO_TAG` FACTORY_A-first from the same statement —
 * and binding a panel's columns and TABLE_ID to a different table than its data query reads is
 * worse than showing no columns. Table ids are not unique across databases either: `ATABLE` is
 * id 130 in both MACHBASEDB and a mount of it, so a wrong bind does not look wrong.
 *
 * A mounted row is never a candidate at all. Only an under-qualified name reaches this point,
 * and such a name was written when mounted tables were already stored in full, so it never
 * meant the mount — while binding to one reads columns that look plausible and belong to
 * another table.
 */
export const findTableRow = (aTableList: any, aName: string, aUserName?: string, includeStatAlias = true): any => {
    if (!aName || !Array.isArray(aTableList)) return undefined;
    const sExact = aTableList.find((aRow: any) => aRow?.[3] === aName || (includeStatAlias && statViewNameOf(aRow) === aName));
    if (sExact) return sExact;

    const sCandidates = aTableList
        .filter((aRow: any) => matchesQualifiedName(aRow?.[3], aName) || (includeStatAlias && matchesQualifiedName(statViewNameOf(aRow), aName)))
        .filter((aRow: any) => !isMountedDatabase(aRow?.[6]));
    if (sCandidates.length < 2) return sCandidates[0];

    const sOwner = String(aUserName ?? '').toUpperCase();
    const sOwned = sOwner ? sCandidates.filter((aRow: any) => String(aRow?.[1] ?? '').toUpperCase() === sOwner) : [];
    const sPool = sOwned.length ? sOwned : sCandidates;

    const sHere = sPool.filter((aRow: any) => isSameDatabaseId(aRow?.[6], getCurrentDatabaseId()));
    return sHere.length === 1 ? sHere[0] : undefined;
};

export function baseTable(block: any): string | undefined {
    if (!block?.customTable && block?.type && !['tag', 'vir_tag'].includes(block.type)) return;
    const raw = String(block?.table ?? '');
    if (raw.match(VARIABLE_REGEX)) return;
    // Normalize only the catalog lookup. Keep the typed spelling until conversion succeeds.
    const parts = raw.split('.').map(part =>
        part.trim().replace(/^"((?:[^"]|"")*)"$/, (_, inner) => inner.replace(/""/g, '"')).toUpperCase());
    if (parts.length >= 3 && isMountedDatabaseName(parts[0])) return;
    const bare = parts.at(-1)!;
    if (!bare || removeV$Table(bare) === bare) return;
    return qualifySiblingObject(block.userName, parts.join('.'), removeV$Table);
}

function timeBased(type: string) {
    const spec = panelSpec(type);
    return spec?.blocks && spec.dataKind === 'TIME_VALUE';
}

export const needsStatConversion = (type: string, block: any) => timeBased(type) && !!baseTable(block);
const committedConversion = (type: string, block: any) => needsStatConversion(type, block) ? 'awaiting-tables' : undefined;

export const emptyRows = (): DraftRows => ({ panel: {}, keys: [], transforms: [], serial: 0 });
export const resolved = (state?: Conversion) => state === undefined || state === 'ready';

export const rowReady = (key: DraftKey) => resolved(key.conversion) && key.columns !== null;

export function validTableColumns(result: any): any[] | undefined {
    const rows = result?.data?.rows;
    if (result?.success !== false && !(result?.status >= 400) && Array.isArray(rows)) return rows;
}

const usesCatalog = (block: any) => !block?.customTable && typeof block?.table === 'string' && block.table.trim() !== '' && !block.table.match(VARIABLE_REGEX);

export function metadataTable(tables: any[], block: any) {
    if (usesCatalog(block)) return findTableRow(tables, block.table, block.userName);
}

// A refresh of the same physical table keeps its columns usable. A request also belongs to one edit.
export function columnSource(table: any[], virtual = false) {
    return JSON.stringify([normalizeDatabaseId(table[6]), table[1], String(table[2]), table[3], table[4], virtual]);
}

export function columnRequest(row: Partial<DraftKey>, table: any[], block?: any, virtual = false) {
    return JSON.stringify([columnSource(table, virtual), row.rowKey ?? block?.id, row.tableRevision,
        block ? block.table : table[3], block ? block.userName : table[1]]);
}

export function bindCatalog(state: DraftRows, tables: any[]): DraftRows {
    let changed = false;
    const keys = state.keys.map((key, index) => {
        const block = state.panel.blockList[index];
        const table = metadataTable(tables, block);
        let columns = key.columns;
        if (table && columns !== null) {
            const source = columnSource(table, !!baseTable(block));
            if (!columns) columns = { source };
            else if (columns.source !== source) columns = null;
        } else if (!table && !usesCatalog(block)) columns = undefined;
        if (columns === key.columns) return key;
        changed = true;
        return { ...key, columns };
    });
    return changed ? { ...state, keys } : state;
}

export function mixedAxis(blocks: any[], index: number, candidate: any, ready?: (index: number) => boolean) {
    const numeric = isNumericBaseTimeBlock(candidate);
    return blocks.some((block, i) => i !== index && (!ready || ready(i)) && block?.table && isNumericBaseTimeBlock(block) !== numeric);
}

type RowAction = { type: 'panel'; panel: any; promoted?: ReadonlySet<object> } | { type: 'retry' } | { type: 'catalog' } |
    { type: 'commit'; key: string; revision: number } |
    { type: 'columns'; key: string; revision: number; status: 'awaiting-columns' | 'failed' | undefined } |
    { type: 'resolve'; key: string; revision: number; table: any[]; columns: any[]; tables?: any[] };

export function tagColumnName(columns: any[]): string | undefined {
    const strings = columns.filter(row => Number(row?.[1]) === 5 && row[0]);
    const flagged = strings.filter(row => Number(row[4]) & E_COLUMN_FLAG.TAGNAME);
    const candidates = flagged.length ? flagged : strings;
    if (candidates.length === 1) return candidates[0][0];
}

function convertRow(block: any, table: any[], columns: any[]) {
    const name = tagColumnName(columns);
    if (!name) return;
    const filter = (block.filter ?? []).map((row: any) => {
        if (row.column !== (block.name || 'NAME') && row.column !== 'NAME') return row;
        const typingValue = typedFilterSql(row.column, row.operator, row.value, true);
        return { ...row, column: name, ...(row.typingValue === typingValue &&
            { typingValue: typedFilterSql(name, row.operator, row.value, true) }) };
    });
    const repaired = repairDashboardBlockForTableColumns({ ...block, name, filter, table: table[3], userName: table[1] }, columns, 'tag');
    if (!repaired.time || !repaired.value) return;
    // The resolved catalog row owns its columns, just like a picker selection.
    if (repaired.customTable) delete repaired.customTable;
    return repaired;
}

function sameTable(previous: any, block: any) {
    return previous.table === block.table && previous.userName === block.userName && !!previous.customTable === !!block.customTable;
}

// Only the transition can prove that this was the visible tag. An identical saved
// filter may have been entered by hand. Toggling the pencil alone keeps the SQL.
export function promotedTag(previous: any, key: Pick<DraftKey, 'promotedTag'>, block: any): boolean {
    if (!sameTable(previous, block) || !block.useCustom || block.customFullTyping?.use || previous.customFullTyping?.use) return false;
    if (previous.useCustom && !key.promotedTag) return false;
    const first = block.filter?.[0];
    const expected = previous.useCustom ? previous.filter?.[0] : expandedTagFilters(previous)[0];
    return !!first?.useFilter && !!first.value && !!expected &&
        ['id', 'column', 'operator', 'value', 'useFilter', 'typingValue'].every(field => first[field] === expected[field]);
}

export function uniqueIndices(rows: any[], identity: (row: any) => unknown) {
    const indices = new Map<unknown, number>();
    rows.forEach((row, index) => {
        const id = identity(row);
        if (id != null && (typeof id !== 'string' || id.trim())) indices.set(id, indices.has(id) ? -1 : index);
    });
    return indices;
}

// Reserve every unambiguous match before falling back to the position of a single edit.
function reconcileKeys(before: any[], blocks: any[], switching: boolean) {
    const matches = blocks.map(() => -1);
    const used = new Set<number>();
    for (const identity of [(block: any) => block, (block: any) => block.id]) {
        const previous = uniqueIndices(before, identity);
        for (const [id, i] of uniqueIndices(blocks, identity)) {
            const j = previous.get(id);
            if (i < 0 || matches[i] >= 0 || j === undefined || j < 0 || used.has(j)) continue;
            matches[i] = j;
            used.add(j);
        }
    }
    if (!switching && before.length === blocks.length && used.size === blocks.length - 1) {
        const index = matches.indexOf(-1);
        if (!used.has(index)) matches[index] = index;
    }
    const copied = before.length > 0 && blocks.length === before.length + 1 && matches.at(-1) === -1 &&
        before.every((row, i) => matches[i] === i && sameTable(row, blocks[i])) && sameTable(before.at(-1), blocks.at(-1));
    return { matches, copied };
}

// The sidecar has exactly one key per row. UI state never enters the panel or its codec.
export function reduceRows(state: DraftRows, action: RowAction): DraftRows {
    if (action.type === 'retry' || action.type === 'catalog') {
        const restart = action.type === 'retry' ? 'failed' : 'awaiting-columns';
        if (!state.keys.some(key => key.conversion === restart)) return state;
        return { ...state, keys: state.keys.map(key => key.conversion === restart
            ? { ...key, conversion: 'awaiting-tables', tableRevision: key.tableRevision + 1 } : key) };
    }
    if (action.type !== 'panel') {
        const index = state.keys.findIndex(key => key.rowKey === action.key && key.tableRevision === action.revision);
        if (index < 0) return state;
        const current = state.keys[index];
        const expected = action.type === 'commit' ? 'editing' : action.type === 'columns' ? 'awaiting-tables' : 'awaiting-columns';
        if (current.conversion !== expected) return state;
        const keys = [...state.keys];
        if (action.type !== 'resolve') {
            keys[index] = { ...current, conversion: action.type === 'commit'
                ? committedConversion(state.panel.type, state.panel.blockList[index]) : action.status };
            return { ...state, keys };
        }
        const blocks = [...state.panel.blockList];
        const next = convertRow(blocks[index], action.table, action.columns);
        if (!next || mixedAxis(blocks, index, next, i => rowReady(keys[i]))) {
            keys[index] = { ...current, conversion: 'failed' };
            return { ...state, keys };
        }
        keys[index] = { ...current, conversion: 'ready', columns: { source: columnSource(action.table), tables: action.tables } };
        blocks[index] = next;
        return { ...state, keys, panel: { ...state.panel, blockList: blocks } };
    }
    const { panel } = action;
    if (panel === state.panel) return state;
    let serial = state.serial;
    // Non-block panels can carry opaque legacy data with the same field names.
    if (!panelSpec(panel.type)?.blocks) return { panel, keys: [], transforms: [], serial };
    const blocks = Array.isArray(panel.blockList) ? panel.blockList : [];
    const before = state.keys.length ? state.panel.blockList : [];
    const switching = panel.type !== state.panel.type && !!state.panel.type;
    const { matches, copied: tailCopy } = reconcileKeys(before, blocks, switching);
    const keys = blocks.map((block: any, i: number) => {
        const j = matches[i];
        const old = state.keys[j];
        const selected = old && !sameTable(before[j], block);
        const changed = old && (selected || block.id !== before[j].id);
        const copied = tailCopy && i === before.length;
        const unmatched = !old && before.length > 0 && !copied;
        let conversion = old?.conversion;
        if (!switching && changed && block.customTable && timeBased(panel.type)) conversion = 'editing';
        else if (switching || copied || changed || unmatched) conversion = committedConversion(panel.type, block);
        const columns = (selected || unmatched) && usesCatalog(block) ? null : copied ? state.keys.at(-1)?.columns : old?.columns;
        return {
            rowKey: old?.rowKey ?? 'row-' + serial++,
            tableRevision: (old?.tableRevision ?? 0) + Number(!!changed || switching),
            conversion, columns,
            promotedTag: action.promoted?.has(block) ?? (!!old && promotedTag(before[j], old, block)),
        };
    });
    const transformList = Array.isArray(panel.transformBlockList) ? panel.transformBlockList : [];
    const previous = state.transforms.length ? state.panel.transformBlockList : [];
    const transforms = transformList.map((item: any, i: number, list: any[]) => {
        const j = list.length < previous.length ? previous.indexOf(item) : i;
        const old = state.transforms[j];
        if (!old) return { key: 'transform-' + serial++, rev: 0 };
        return { key: old.key, rev: old.rev + Number(previous[j] !== item) };
    });
    return { panel, keys, transforms, serial };
}
