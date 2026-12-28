import {
    blockMinMaxRows,
    type EmptyExtent,
    type ExtentRows,
    createLogTimeMinMaxQuery,
    createTableScanTimeMinMaxQuery,
    getTimeMinMaxFetchTarget,
    statViewAxis,
    tagNamesSql,
    usesTableExtent,
} from './dashboardTimeMinMax';
import { removeV$Table } from './dbUtils';
import { qualifySiblingObject } from './qualifiedTableName';
import { sqlIdentifier, sqlIdentifierPath } from './queryText';
import { buildTagStatExtentSelect, isMissingStatColumnError, otherTagStatBaseKind, type TagStatBaseKind } from './tagStatColumns';
import { isNumericBaseTimeBlock } from './timeFieldColumns';
import { tagNameColumn } from './dashboardFilterOperators';

type Query = (sql: string) => Promise<any>;

const failed = (result: any) => result?.status >= 400 || result?.success === false || result?.data?.success === false;
const failureReason = (result: any) => result?.reason ?? (typeof result?.data === 'object' ? result.data?.reason : result?.data);

// A mounted tag table has no statistics view. It needs the very same filtered
// scan as a tag whose statistics cannot answer for the requested column.
async function readTag(target: any, mounted: boolean, query: Query) {
    const { table, tag } = target;
    const viewAxis = statViewAxis(target);
    const time = viewAxis ? 'TIME' : target.time || (mounted && target.tableInfo?.[1]?.[0]) || 'TIME';
    const names = tagNamesSql(tag);
    const source = qualifySiblingObject(undefined, table, removeV$Table);
    const kind = viewAxis ?? (isNumericBaseTimeBlock(target) ? 'distance' : 'time');
    const scan = async () => ({
        axis: kind,
        result: await query(`select min(${sqlIdentifier(time)}), max(${sqlIdentifier(time)}) from ${sqlIdentifierPath(source)} where ${sqlIdentifier(tagNameColumn(target))} in (${names})`),
    });

    // MIN_TIME describes BASETIME, so another datetime column must be scanned.
    // MIN_DISTANCE always describes the one BASE DISTANCE column.
    if (mounted || (kind === 'time' && time.toUpperCase() !== 'TIME')) return scan();

    // Gauge and Pie may store the view itself. Keep all database/owner parts
    // when decorating the last segment, and always use NAME on the view.
    const view = source !== table ? table : qualifySiblingObject(undefined, table, name => `V$${name}_STAT`);
    const stat = (axis: TagStatBaseKind) => query(`select ${buildTagStatExtentSelect(axis, 'mn', 'mx')} from ${sqlIdentifierPath(view)} where name in (${names})`);
    let axis: TagStatBaseKind = kind;
    let result = await stat(axis);
    if (failed(result) && isMissingStatColumnError(failureReason(result))) {
        // Old servers and saved stat-view blocks can expose the other column set.
        axis = otherTagStatBaseKind(axis);
        result = await stat(axis);
    }
    // A view's MIN_TIME or MIN_DISTANCE is not a column in the base table.
    return failed(result) && !viewAxis ? scan() : { result, axis };
}

export async function readDashboardExtent(input: any, mounted: boolean, query: Query, onError?: (reason: any) => void, empty?: EmptyExtent): Promise<ExtentRows> {
    const target = getTimeMinMaxFetchTarget(input);
    if (!target?.table) return;
    let result;
    let axis: TagStatBaseKind = isNumericBaseTimeBlock(target) ? 'distance' : 'time';
    if (usesTableExtent(target)) {
        // LOG, view and transaction use the whole selected time column on both paths.
        const column = sqlIdentifier(target.time);
        const sql = mounted
            ? `select min(${column}), max(${column}) from ${sqlIdentifierPath(target.table)}`
            : target.type === 'log' ? createLogTimeMinMaxQuery(target) : createTableScanTimeMinMaxQuery(target);
        if (!sql) return;
        result = await query(sql);
    } else {
        ({ result, axis } = await readTag(target, mounted, query));
    }
    if (!result) return;
    if (result.status >= 400) onError?.(failureReason(result));
    const rows = failed(result) ? undefined : result.data?.rows;
    if (empty === 'board') {
        if (result.success !== true || !Array.isArray(rows)) return;
        // A successful retry can reveal a distance axis absent from the saved schema.
        if (axis === 'distance') return 'distance';
        if (!rows.length || (rows.length === 1 && rows[0]?.[0] === null && rows[0][1] === null)) return 'empty';
    }
    return blockMinMaxRows(target, rows, axis === 'distance' ? 'none' : empty);
}
