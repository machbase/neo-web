import { usesGeneratedQuery } from './fullTypingDateBin';
import { isCountAllAggregator } from './aggregatorConstants';
import { usesDataTimeRange } from './bgnEndTimeRange';
import { CombineTableUser } from './dashboardTypes/sqlTypes';
import { getPanelLoadError } from './panelLoadError';
import { DEFAULT_VARIABLE_LIST } from './dashboardTypes/defaultVariables';
import { VARIABLE_REGEX, variablePattern, insideWord, isWordKey, sqlSegments, normalizeTypedFilterSql, filterComparison, negatableFilterOperator, type VariableMatcher } from './dashboardVariableText';
import { BLOCK_CHART_TYPES } from './dashboardTypes/panelSpecs';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { DATETIME_COLUMN_TYPE, findColumnByName, isDateTimeColumn, isNumericBaseTimeBlock } from './timeFieldColumns';
import { GetFilterWhere, collapsedFilters, collapsedTagCondition, fullTypingConditions, isActiveFilter, isSingleVariable, quoteFilter, tagFilterLiteral } from './dashboardConditions';
import { DEFAULT_FILTER_OPERATOR, FILTER_OPERATORS, normalizeFilterOperator, tagNameColumn, typedFilterSql } from './dashboardFilterOperators';
import { parseSqlStringLiteral, sqlString } from './queryText';
import { isMountedTableName } from './qualifiedTableName';
import { bareTableName } from './internalTable';
import { removeV$Table } from './dbUtils';
import { tagStatAxisColumns, type TagStatBaseKind } from './tagStatColumns';
import { isTaglessTableType } from './dashboardTableKind';
import { toSqlColumnName, toSqlTableName } from './dashboardSqlName';

/**
 * Blocks whose time extent has to be read by scanning the table itself.
 *
 * A tag block asks `V$<TABLE>_STAT` for its extent, which is a single indexed row. view and
 * transaction have no such view — measured, `V$DEMO_VIEW_STAT` does not exist — so the extent
 * comes from `min()/max()` over the block's own time column instead. That is what
 * `createTableScanTimeMinMaxQuery` builds.
 *
 * The `time` guard is what makes this safe: a block with no resolved time column would otherwise
 * produce `select min(), max()`. Such a block answers `false` here and falls back to the board
 * range, which is the existing behaviour for a view whose source tag table had a distance base —
 * a known gap, tracked separately.
 */
const hasName = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
// Chart SQL expands variables later. The statistics lookup only accepts
// literal names, so a dynamic series cannot supply the board's clock.
const isLiteral = (value: unknown): value is string => hasName(value) && !value.match(VARIABLE_REGEX);
const hasTableTimeColumn = (block: any) => hasName(block?.table) && hasName(block.time);
export const isTableScanTimeMinMaxTarget = (aBlock: any) => isTaglessTableType(aBlock?.type) && hasTableTimeColumn(aBlock);

export const hasValidBlockLists = (block: any) =>
    (block?.tableInfo === undefined || Array.isArray(block.tableInfo)) && (block?.filter == null || Array.isArray(block.filter));

export const isBoardQueryPanel = (panel: any) => BLOCK_CHART_TYPES.has(panel?.type) && hasValidBlockLists(panel.blockList?.[0]);

export type BlockNameFilter = string | string[];

// The chart groups active IN rows on the tag column into a single condition. Use
// the same set for the aggregate, keeping commas inside a tag literal.
export const tagNamesSql = (names: BlockNameFilter) => (Array.isArray(names) ? names : [names]).map(sqlString).join(',');

// A filter may narrow a series without changing its tag. Never infer a tag
// through another statement, an unclosed expression or a top-level disjunction.
const boundary = /^(?:SELECT|FROM|WHERE|GROUP|HAVING|ORDER|LIMIT|OFFSET|UNION|ALL|EXCEPT|INTERSECT|JOIN|WITH|CASE|WHEN|THEN|ELSE|END|INTO|WINDOW|QUALIFY|DURATION|PIVOT|FETCH|CONNECT|START|MINUS)$/i;
type FilterTerm = { text: string; tag: boolean; literal?: string };

const binary = /^(?:->>?|[*/%,.]|\|\||AND|OR)$/i;
type FilterScope = {
    kind: 'predicate' | 'function' | 'cast' | 'in' | 'group';
    next: 'operand' | 'operator' | 'inList' | 'negatable' | 'castType' | 'castEnd';
    between: boolean;
    hasPredicate: boolean;
};
const filterScope = (kind: FilterScope['kind']): FilterScope => ({ kind, next: 'operand', between: false, hasPredicate: false });

// Strip only symmetric pairs enclosing one literal, never an expression or list.
function unwrapSingleLiteral(tokens: string[]) {
    let start = 0, end = tokens.length - 1;
    while (start < end && tokens[start] === '(' && tokens[end] === ')') {
        start++;
        end--;
    }
    return start === end ? parseSqlStringLiteral(tokens[start]) : undefined;
}

// Read whole tokens, so a quoted AND, a function argument or BETWEEN's
// second bound is never a new predicate. A group containing OR is opaque
// unless it could change the tag, in which case the lookup must stop.
export function filterTerms(sql: string, name: string): FilterTerm[] | undefined {
    const identifier = toSqlColumnName(name).toUpperCase();
    const token = /\s+|'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"]|"")*"|\{\{[^{}]*\}\}|[a-z_][\w$]*|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|--|\/\*|\*\/|!=|<>|>=|<=|->>?|\|\||[=<>+*/%(),.-]/iy;
    const terms: FilterTerm[] = [];
    let parts: string[] = [];
    let start = 0;
    const root = filterScope('predicate');
    const scopes = [root];
    let tag = false;
    let wrapped = false;
    function finish(end: number) {
        if (root.between || root.next !== 'operator' || !root.hasPredicate) return false;
        const text = sql.slice(start, end).trim();
        if (tag && wrapped) {
            const inner = filterTerms(text.slice(1, -1), name);
            if (!inner) return false;
            terms.push(...inner);
        } else {
            // Only an equality or a single-element IN can require one tag.
            let literal;
            if (tag && isTag(parts[0])) {
                if (parts[1] === '=' || parts[1]?.toUpperCase() === 'IN') literal = unwrapSingleLiteral(parts.slice(2));
            }
            terms.push({ text, tag, literal });
        }
        parts = [];
        tag = false;
        root.hasPredicate = false;
        root.next = 'operand';
        return true;
    }
    const isTag = (part: string) => part.toUpperCase() === identifier || part.toUpperCase() === '"' + identifier + '"';
    while (token.lastIndex < sql.length) {
        const part = token.exec(sql)?.[0];
        if (!part || part === '--' || part === '/*' || part === '*/' || boundary.test(part)) return;
        if (!part.trim()) continue;
        const scope = scopes[scopes.length - 1];
        const word = part.toUpperCase();
        const previous = parts.at(-1)?.toUpperCase();
        if (scope.next === 'inList' && part !== '(') return;
        if (scope.next === 'negatable' && !negatableFilterOperator.test(word)) return;
        if (scope === root) {
            if (word === 'OR') return;
            if (word === 'AND' && !scope.between) {
                if (!finish(token.lastIndex - part.length)) return;
                start = token.lastIndex;
                continue;
            }
            wrapped = parts.length === 0 && part === '(';
        }
        if (scope.next === 'castEnd' && part !== ')') return;
        if (scope.next === 'castType') {
            if (!/^[a-z_][\w$]*$/i.test(part) || word === 'AS') return;
            scope.next = 'castEnd';
        } else if (word === 'AS') {
            if (scope.kind !== 'cast' || scope.next !== 'operator' || scope.between) return;
            scope.next = 'castType';
        } else if (part === '(') {
            const call = scope.next === 'operator';
            if (call && !/^[a-z_][\w$]*$/i.test(previous ?? '')) return;
            const kind = call ? (previous === 'CAST' ? 'cast' : 'function') : (scope.next === 'inList' ? 'in' : 'group');
            scopes.push(filterScope(kind));
        } else if (part === ')') {
            if (scope === root || scope.between || (scope.kind === 'predicate' && !scope.hasPredicate)) return;
            if (scope.kind === 'cast') {
                if (scope.next !== 'castEnd') return;
            } else if (scope.next !== 'operator' && !(scope.kind === 'function' && previous === '(')) return;
            scopes.pop();
            const parent = scopes[scopes.length - 1];
            parent.next = 'operator';
            // Plain value groups are also legal, e.g. (x + 1) > (2).
            parent.hasPredicate ||= scope.kind === 'function' || ((scope.kind === 'group' || scope.kind === 'predicate') && scope.hasPredicate);
        } else if (word === 'NOT') {
            if (previous === 'NOT' && parts.at(-2)?.toUpperCase() === 'IS') return;
            // Prefix NOT and IS NOT expect an operand. Infix NOT modifies the next operator.
            if (scope.next === 'operator') scope.next = 'negatable';
        } else if (word === '+' || word === '-') {
            // Either a unary sign or an arithmetic operator.
            scope.next = 'operand';
        } else if (word === 'IS' || filterComparison.test(word) || negatableFilterOperator.test(word)) {
            if (scope.next === 'operand' || scope.between) return;
            scope.hasPredicate = true;
            scope.between = word === 'BETWEEN';
            scope.next = word === 'IN' ? 'inList' : 'operand';
        } else if (binary.test(part)) {
            if (scope.next !== 'operator') return;
            if (part === ',' && scope.kind !== 'in' && scope.kind !== 'function') return;
            if (scope.between && (word === 'OR' || part === ',')) return;
            // Only an AND at this depth can start this BETWEEN's upper operand.
            if (word === 'AND' && scope.between) scope.between = false;
            else if (word === 'AND' || word === 'OR') {
                if (!scope.hasPredicate || (scope.kind !== 'group' && scope.kind !== 'predicate')) return;
                scope.kind = 'predicate';
                scope.hasPredicate = false;
            }
            scope.next = 'operand';
        } else {
            if (scope.next !== 'operand') return;
            scope.next = 'operator';
        }
        tag ||= isTag(part);
        parts.push(part);
    }
    if (scopes.length !== 1 || !finish(sql.length)) return;
    return terms;
}

const dynamic = (text: unknown, keys: readonly string[], kind: 'field' | 'sql' = 'field') => {
    if (typeof text !== 'string') return false;
    if (kind !== 'sql' && text.match(VARIABLE_REGEX)) return true;
    if (!keys.length) return false;
    const active = new Set(keys);
    const pattern = variablePattern([...keys, ...DEFAULT_VARIABLE_LIST.map(item => item.key)]);
    const matches = (source: string) => {
        for (const match of source.matchAll(pattern)) {
            if (active.has(match[0]) && !insideWord(source, match[0], match.index!)) return true;
        }
        return false;
    };
    if (kind !== 'sql') return matches(text);
    let found = false;
    sqlSegments(text, part => {
        found ||= matches(part);
        return part;
    });
    return found;
};

// Form fields are checked separately. Only non-word keys can span fields
// or rows without mistaking a generated IN or AND for a user variable.
const conditionKeys = (keys: readonly string[]) => keys.filter(key => !isWordKey(key));

// A resolved column can look identical to a fixed one. Keep its source
// off the saved model and available only for the lifetime of the preview.
const timeFilters = new WeakMap<object, { source: any; variables: VariableMatcher }>();
export function rememberTimeFilters(block: object, source: any, variables: VariableMatcher) {
    timeFilters.set(block, { source, variables });
}

// Do not feed a rejected predicate back into a default parameter which would
// silently re-parse it without the active variable names.
const NON_PINNING = Symbol('non-pinning');
function filterSelection(aBlock: any, keys: readonly string[], panelOwn = false, variables?: VariableMatcher): BlockNameFilter | typeof NON_PINNING | undefined {
    if (!Array.isArray(aBlock?.filter)) return;
    const name = tagNameColumn(aBlock);
    if (!isLiteral(name) || dynamic(name, keys)) return NON_PINNING;
    const names = new Set<string>();
    let required: string | undefined;
    const full = aBlock.customFullTyping?.use;
    const active = aBlock.filter.filter((row: any) => isActiveFilter(row, full));
    const joinedKeys = conditionKeys(keys);
    // A panel can measure a fixed tag independently of a form threshold.
    // Keep all typed SQL and tag predicates in the joint variable check.
    const checked = [];
    const requireTag = (literal: unknown) => {
        if (!isLiteral(literal) || dynamic(literal, keys) || (required !== undefined && required !== literal)) return false;
        required = literal;
        return true;
    };
    for (const filter of active) {
        const { column, value } = filter;
        if (filter.useTyping) {
            checked.push(filter);
            const text = String(filter.typingValue ?? '').trim();
            const sql = normalizeTypedFilterSql(text, full);
            if (dynamic(sql, keys, 'sql')) return NON_PINNING;
            const terms = filterTerms(sql, name);
            if (!terms) return NON_PINNING;
            for (const term of terms) {
                if (!term.tag) continue;
                // The generated SQL for a backslash uses RTRIM, not a single literal.
                const generated = column === name && (filter.operator === '=' || filter.operator === 'in') && value &&
                    term.text === typedFilterSql(column, filter.operator, value, true);
                if (!requireTag(generated ? value : term.literal)) return NON_PINNING;
            }
            continue;
        }

        if (!hasName(column) || dynamic(column, keys)) return NON_PINNING;
        const variableOperator = isSingleVariable(filter.operator);
        const threshold = variableOperator || dynamic(value, keys);
        if (threshold && (!panelOwn || column.toUpperCase() === name.toUpperCase())) return NON_PINNING;
        if (!threshold) checked.push(filter);
        // A raw draft can have just the operator placeholder. Validate the
        // shape there and the actual selected operator once it is available.
        const op = variableOperator ? (variables ? variables.explicit(filter.operator) : DEFAULT_FILTER_OPERATOR) : filter.operator;
        const operator = full ? op : normalizeFilterOperator(op);
        if (![...FILTER_OPERATORS, '!='].includes(operator)) return NON_PINNING;
        const operand = threshold && variables ? variables.replace(value) : value;
        const fragment = typedFilterSql(toSqlColumnName(column), operator, operand, quoteFilter(aBlock, column));
        if (!threshold && dynamic(fragment, joinedKeys)) return NON_PINNING;
        if (column !== name) {
            if (!filterTerms(fragment, name)?.every(term => !term.tag)) return NON_PINNING;
            continue;
        }
        if (!isLiteral(value)) return NON_PINNING;
        const literal = tagFilterLiteral(aBlock, column, value, filter);
        if (!isLiteral(literal)) return NON_PINNING;
        if (operator === 'in') names.add(literal);
        else if (operator !== '=' || !requireTag(literal)) return NON_PINNING;
    }
    const joined = full ? fullTypingConditions({ ...aBlock, filter: checked }).join(' AND ') : GetFilterWhere(checked, true, aBlock);
    if (dynamic(joined, joinedKeys)) return NON_PINNING;
    if (required !== undefined) return !names.size || names.has(required) ? required : NON_PINNING;
    return names.size > 1 ? [...names] : names.values().next().value;
}

export function pickBlockNameFilterValue(block: any, keys: readonly string[] = []): BlockNameFilter | undefined {
    const selection = filterSelection(block, keys);
    return selection === NON_PINNING ? undefined : selection;
}

// Datetime query rows are in nanoseconds. An empty aggregate still returns
// one row containing nulls, which would otherwise convert to the Unix epoch.
export function timeMinMaxRows(rows?: any[][]) {
    if (rows?.[0]?.[0] != null && rows[0][1] != null) return rows;
    const now = Date.now();
    return [[(now - 3600000) * 1e6, now * 1e6]];
}

// Direct queries may return the last hour. A board needs to distinguish
// a successful empty aggregate and an unexpected distance axis from failure.
export type EmptyExtent = 'lastHour' | 'none' | 'board';
export type ExtentRows = any[][] | 'empty' | 'distance' | undefined;

function isTagStatView(block: any) {
    const table = bareTableName(block.table);
    return removeV$Table(table) !== table;
}

// Statistics columns have no BASETIME flag. Their names describe an axis
// only on a tag statistics view, never on an ordinary table with similar names.
export function statViewAxis(block: any): TagStatBaseKind | undefined {
    if (!isTagStatView(block)) return;
    for (const axis of ['distance', 'time'] as const) {
        const columns = Object.values(tagStatAxisColumns(axis));
        if (columns.some(name => findColumnByName(block.tableInfo, name) || name === block.time?.toUpperCase())) return axis;
    }
}

export function blockMinMaxRows(block: any, rows?: any[][], empty: EmptyExtent = 'lastHour') {
    if (empty === 'lastHour' && !isNumericBaseTimeBlock(block)) return timeMinMaxRows(rows);
    return rows?.[0]?.[0] != null && rows[0][1] != null ? rows : undefined;
}

// LOG has its own query and can have NAME filters in a chart, but its
// min/max query reads the whole time column, just like view and transaction.
export const usesTableExtent = (block: any) => block?.type === 'log' || isTaglessTableType(block?.type);

// The editor can select a tag or axis before the table arrives. Only older
// in-memory blocks also omit the table kind and look up a collapsed tag alone.
const isTagBlock = (block: any) => block.type === undefined || block.type === 'tag';
const isPendingTagBlock = (block: any) => isTagBlock(block) && block.table === undefined &&
    !block.useCustom && !block.customTable && !block.customFullTyping?.use;

// Both transports validate their target again. A typed table needs a real
// distance column, since old editor flags can outlive a schema change.
function isExtentTarget(aBlock: any, aCustomTag?: BlockNameFilter) {
    if (!aBlock || !hasValidBlockLists(aBlock)) return false;
    if (aBlock.customTable && (!isTagBlock(aBlock) || !hasName(aBlock.time) || !findColumnByName(aBlock.tableInfo, aBlock.time) || !isNumericBaseTimeBlock(aBlock))) return false;
    if (aBlock.table !== undefined && !isLiteral(aBlock.table)) return false;
    if (aBlock.time != null && aBlock.time !== '' && !isLiteral(aBlock.time)) return false;
    if (usesTableExtent(aBlock)) return hasTableTimeColumn(aBlock);
    if (!isTagBlock(aBlock)) return false;
    if (!hasName(aBlock.table)) return aBlock.type === undefined && isPendingTagBlock(aBlock) && isLiteral(aBlock.tag);
    if (!isLiteral(tagNameColumn(aBlock))) return false;
    // The collapsed tag can still exist in older files after expansion.
    const names = aBlock.useCustom ? aCustomTag : aBlock.tag;
    return Array.isArray(names) ? names.length > 0 && names.every(isLiteral) : isLiteral(names);
}

export const shouldFetchBlockTimeMinMax = (block: any, names?: BlockNameFilter, allowCustomDistance = false) =>
    (!block?.customTable || allowCustomDistance) && isExtentTarget(block, names);

// Selecting mode qualifies a bare table with SYS, even on a board saved by
// another user. Validate generated SQL against that same qualified table.
// Only the lookup gets a copy. The panel and its saved text stay unchanged.
function chartTableBlock(block: any) {
    if (!hasName(block?.table)) return block;
    const table = CombineTableUser(block.table, block.customTable).trim();
    const parts = table.split('.');
    const userName = parts[parts.length - 2];
    return table === block.table && userName === block.userName ? block : { ...block, table, userName };
}

const selectedNames = (block: any) => block?.useCustom && !usesTableExtent(block) ? pickBlockNameFilterValue(block) : undefined;

export const getTimeMinMaxFetchTarget = (aBlock: any, aCustomTag = selectedNames(aBlock)) => {
    if (!isExtentTarget(aBlock, aCustomTag)) return;
    const block = chartTableBlock(aBlock);
    if (usesTableExtent(block) || !block.useCustom) return block;
    // The transport receives concrete names. It must not parse the form a
    // second time or restore a collapsed tag the chart no longer selects.
    return { ...block, useCustom: false, name: tagNameColumn(block), tag: aCustomTag };
};

export type BlockTimeSource = { block: any; names?: BlockNameFilter };

function selectedTimeBlock(input: any, keys: readonly string[], scope: 'board' | 'draft' | 'panel' = 'board'): BlockTimeSource | undefined {
    if (!input || !hasValidBlockLists(input) || [input.table, input.time, input.name].some(value => dynamic(value, keys))) return;
    const original = scope !== 'board' ? timeFilters.get(input) : undefined;
    if (original && original.source.name !== input.name) return;
    if (!input.useCustom && dynamic(input.tag, keys)) return;
    const typing = input.customFullTyping;
    const generated = typing?.use && usesGeneratedQuery(input);
    // Only the panel has resolved its metric. The board clock reads the original template.
    if (scope === 'panel' && generated && !typing.dirty) {
        const metric = input.useCustom ? input.values?.[0] : input;
        const missing = isSingleVariable(metric?.value) && !DEFAULT_VARIABLE_LIST.some(item => item.key === metric.value);
        if (!isCountAllAggregator(metric?.aggregator) && (metric?.value === '' || missing)) return;
    }
    if (typing?.use && typeof typing.text === 'string' && !generated && dynamic(typing.text, keys, 'sql')) return;
    const tagCol = hasName(input.name) ? input.name : (generated ? tagNameColumn(input) : '');
    if (!input.useCustom && isTagBlock(input) && hasName(tagCol) && hasName(input.tag)) {
        const condition = typing?.use ? collapsedTagCondition(input) : GetFilterWhere(collapsedFilters(input), false, input);
        if (dynamic(condition, conditionKeys(keys))) return;
        if (!typing?.use || generated) {
            const tag = tagFilterLiteral(input, tagCol, input.tag);
            if (!isLiteral(tag)) return;
            if (tag !== input.tag) input = { ...input, tag };
        }
    }
    const names = input.useCustom && !usesTableExtent(input)
        ? filterSelection(original?.source ?? input, keys, scope !== 'board', original?.variables) : undefined;
    if (names === NON_PINNING) return;
    return { block: input, names };
}

export function blockTimeSource(input: any, keys: readonly string[] = [], allowCustomDistance = false): BlockTimeSource | undefined {
    const selection = selectedTimeBlock(input, keys);
    if (!selection || !shouldFetchBlockTimeMinMax(selection.block, selection.names, allowCustomDistance)) return;
    const { names } = selection;
    const block = chartTableBlock(selection.block);
    if (block.customFullTyping?.use) {
        // Typing mode masks the selected axis kind. Only trust the original
        // column when the generator still reproduces the SQL the chart runs.
        if (!hasName(block.time) || !usesGeneratedQuery(chartTableBlock(input))) return;
        const column = findColumnByName(block.tableInfo, block.time);
        const datetime = column ? isDateTimeColumn(column) : Number(block.timeType) === DATETIME_COLUMN_TYPE;
        if (!datetime) return;
    }
    return { block, names };
}

function panelTimeSource(panel: any, keys: readonly string[] = []) {
    if (!isBoardQueryPanel(panel) || !Array.isArray(panel.blockList) || !panel.blockList.every(isPlainObject)) return;
    const block = panel.blockList[0];
    if (!block) return;
    const source = blockTimeSource(block, keys);
    if (source) return { panel, source };
    if (isPendingTagBlock(block) && (hasName(block.tag) ? !dynamic(block.tag, keys) : Number(block.timeType) === DATETIME_COLUMN_TYPE)) {
        return { panel, source: undefined };
    }
}

/** A distance extent belongs to its own axis and cannot seed the board clock. */
export function* boardTimeSources(panels: readonly any[] = [], keys: readonly string[] = []) {
    let pending;
    for (const panel of panels ?? []) {
        const candidate = panelTimeSource(panel, keys);
        if (!candidate || isNumericBaseTimeBlock(panel.blockList[0]) || statViewAxis(panel.blockList[0]) === 'distance') continue;
        if (!candidate.source?.block.table) {
            pending ??= candidate;
            continue;
        }
        // The loader preserves unreadable panels for saving. The grid's cached
        // validation distinguishes those from usable saved charts.
        if (!getPanelLoadError(panel)) yield candidate;
    }
    if (pending) yield pending;
}

export function pickBoardTimeSource(panels: readonly any[] = [], keys: readonly string[] = []) {
    for (const candidate of boardTimeSources(panels, keys)) return candidate;
}

export const pickBoardTimeMinMaxPanel = (panels: readonly any[] = [], keys: readonly string[] = []) => pickBoardTimeSource(panels, keys)?.panel;

/** Compare the source of the extent, independent of panel style and series values. */
export function boardTimeSourceKey(panels: any[] = [], consumer?: any, keys: readonly string[] = []) {
    // A custom TQL window has no table of its own. It borrows the board's
    // first series for "last" even when the board's own dates are fixed.
    if (consumer && (consumer.type !== 'Tql chart' || !consumer.useCustomTime || !usesDataTimeRange(consumer.timeRange))) return;
    const choices = [];
    for (const { source } of boardTimeSources(panels, keys)) {
        if (!source) break;
        const target = getTimeMinMaxFetchTarget(source.block, source.names);
        // IN is a set. Keep the saved order for the chart and SQL.
        const tags = Array.isArray(target.tag) ? [...target.tag].sort() : target.tag;
        const series = usesTableExtent(target) ? undefined : [tagNameColumn(target), tags];
        choices.push([target.type, target.table, target.time, target.timeType, series]);
        // A legacy view may turn out to contain distance only. Edits to its
        // fallback panel must then trigger a new board read as well.
        if (!isTagStatView(target) || statViewAxis(target)) break;
    }
    return choices.length ? JSON.stringify(choices) : undefined;
}

export function boardTimeSourceChanged(previous: any[], panels: any[], range?: { start?: unknown; end?: unknown }, keys: readonly string[] = []) {
    return usesDataTimeRange(range) && boardTimeSourceKey(previous, undefined, keys) !== boardTimeSourceKey(panels, undefined, keys);
}

interface BlockTimeMinMaxDeps {
    /** Settles the catalogue that `isMountedTableName` reads. */
    ensureCurrentDatabase: () => Promise<unknown>;
    /** Tag/log/view/transaction min-max for a block. */
    fetchTimeMinMax: (aTarget: any, empty: EmptyExtent) => Promise<ExtentRows>;
    /** The same, for a table in a mounted database (`db.user.table`). */
    fetchMountTimeMinMax: (aBlock: any, empty: EmptyExtent) => Promise<ExtentRows>;
}

/**
 * "Where do I read this block's time extent from?" — one place, over a given pair of transports.
 *
 * Ten call sites used to answer this inline, and every one of them got the ordering wrong in the
 * same way: `isMountedTableName` reads the catalogue synchronously, but the catalogue is filled by
 * an async probe, so a caller that had not awaited it saw an empty list and read *every* table as
 * unmounted. `/view/*` hits that deterministically — its mount effect goes straight from the .dsh
 * file to the board's time range without touching a repository function, so on first paint a
 * mounted table takes the ordinary min/max query and gets nothing back.
 *
 * Awaiting here rather than at each caller means the requirement cannot be forgotten by the next
 * site that needs this, and the promise is the shared memoised one, so the await is free after the
 * first. Transports stay injected for the reason `createBlockBaseMinMaxFetcher` does it: the
 * public dashboard is unauthenticated and speaks to different endpoints than the editor.
 */
export const createBlockTimeMinMaxFetcher =
    ({ ensureCurrentDatabase: aEnsure, fetchTimeMinMax: aFetch, fetchMountTimeMinMax: aFetchMount }: BlockTimeMinMaxDeps) =>
    async (aBlock: any, aCustomTag?: BlockNameFilter, mode: 'none' | 'board' = 'none'): Promise<any> => {
        const target = getTimeMinMaxFetchTarget(aBlock, aCustomTag);
        if (!target?.table) return;
        await aEnsure();
        // Blocks need actual measurements. The display can use a default hour
        // when empty, but it must never count as a successful read of "last".
        const read = isMountedTableName(target.table) ? aFetchMount : aFetch;
        return read(target, mode);
    };

function panelExtent(aCurrentPanel: any, aFallbackPanels: any[] = [], aPanelId?: string, keys: readonly string[] = []) {
    const current = aCurrentPanel?.blockList?.[0] ? aCurrentPanel : aPanelId && aFallbackPanels.find(panel => panel?.id === aPanelId);
    if (!current) return pickBoardTimeSource(aFallbackPanels, keys);
    // Private SQL can use its selected tag even if the query cannot drive the board.
    // A rejected private selection never borrows another panel's time.
    const draft = !current.type && hasName(current.blockList?.[0]?.table);
    if (draft || (current.useCustomTime && isBoardQueryPanel(current))) {
        const source = selectedTimeBlock(current.blockList[0], keys, current.useCustomTime ? 'panel' : 'draft');
        return source && { panel: current, source };
    }
    const candidate = panelTimeSource(current, keys);
    if (candidate) return candidate;
    // A draft that lost its source must not fall back to its own saved version.
    const id = aPanelId || current.id;
    return pickBoardTimeSource(aFallbackPanels.filter(panel => panel !== current && (!id || panel?.id !== id)), keys);
}

// Drafts retain panel identity. Readers use the validated block and names directly,
// so the unquoted SQL literal is decoded exactly once.
export const getPanelTimeMinMaxTarget = (...args: Parameters<typeof panelExtent>) => panelExtent(...args)?.panel;
export function getPanelTimeMinMaxSource(...args: Parameters<typeof panelExtent>) {
    const source = panelExtent(...args)?.source;
    if (source && shouldFetchBlockTimeMinMax(source.block, source.names)) return source;
}

export const hasResolvedTimeRange = (aStart: any, aEnd: any) => {
    if (aStart === undefined || aStart === null || aEnd === undefined || aEnd === null) return false;
    return !Number.isNaN(Number(aStart)) && !Number.isNaN(Number(aEnd));
};

const timeColumnMinMaxQuery = (aTargetInfo: any) => {
    const sTime = toSqlColumnName(aTargetInfo.time);
    return `select min(${sTime}) as min_time, max(${sTime}) as max_time from ${toSqlTableName(chartTableBlock(aTargetInfo).table)}`;
};

export const createTableScanTimeMinMaxQuery = (aTargetInfo: any) =>
    isTableScanTimeMinMaxTarget(aTargetInfo) ? timeColumnMinMaxQuery(aTargetInfo) : undefined;

export const createLogTimeMinMaxQuery = (aTargetInfo: any) =>
    hasTableTimeColumn(aTargetInfo) ? timeColumnMinMaxQuery(aTargetInfo) : undefined;
