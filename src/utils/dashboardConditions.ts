import { sqlSegments, VARIABLE_REGEX, variableMatcher, type VariableMatcher } from './dashboardVariableText';
import { filterValueSql, normalizeFilterOperator, tagNameColumn, typedFilterSql } from './dashboardFilterOperators';
import { parseSqlStringLiteral } from './queryText';
import { isTaglessTableType } from './dashboardTableKind';
import { toSqlColumnName } from './dashboardSqlName';
import { parseDistanceValue } from './distanceRange';
import { findColumnByName } from './timeFieldColumns';

const tagColumn = (block: any, column: string) => (block.type === undefined || block.type === 'tag') && column === tagNameColumn(block);
const bareTag = /^[\w.][\w.']*$/;
const quotedTags = (value: string) => /^\s*''(?:\s*,\s*'')*\s*$/.test(
    sqlSegments(String(value ?? ''), (part, kind) => kind === 'literal' ? "''" : part)
);

// Generated tag SQL carries the literal's type even before the catalog answers.
// It does not prove that the editor may move the row to another column.
export function isTagFormSql(block: any, row: any): boolean {
    return tagColumn(block, row.column) && row.operator === 'in' && row.typingValue === typedFilterSql(row.column, 'in', row.value, true);
}

export const isSingleVariable = (source: unknown): boolean =>
    typeof source === 'string' && source.match(VARIABLE_REGEX)?.[0] === source;

export function quoteFilter(block: any, column: string, row?: any, value = row?.value): boolean {
    const { tableInfo } = block;
    if (tableInfo !== undefined) {
        if (!Array.isArray(tableInfo)) return false;
        const found = findColumnByName(tableInfo, column);
        if (found) return found[1] === 5;
    }
    if (value === undefined || !tagColumn(block, column) || (row && row.operator !== 'in')) return false;
    // Older forms can already contain SQL literals, including after variable substitution.
    const source = row ? row.value : block.tag;
    if (quotedTags(value) || typeof source !== 'string' || !source) return false;
    if (row && isTagFormSql(block, row)) return true;
    if (isSingleVariable(source)) return true;
    if (row) return bareTag.test(source) && parseDistanceValue(source) === null;
    // A slash in a collapsed tag (rack/a) is part of its name, unlike division in a Value expression.
    return !/[()*+%]/.test(source) && !source.split(',').every(part => parseDistanceValue(part) !== null);
}

// In unquoted mode the form value itself is SQL. Only one literal can identify a tag.
// Legacy drafts without column metadata also carry plain, unquoted tag names.
export function tagFilterLiteral(block: any, column: string, value: string, row?: any) {
    if (block.tableInfo !== undefined && !Array.isArray(block.tableInfo)) return;
    if (quoteFilter(block, column, row, value)) return value;
    if (!findColumnByName(block.tableInfo, column) && bareTag.test(value)) return value;
    return parseSqlStringLiteral(value.trim());
}

function fullTypingValue(block: any, column: string, row: any, variables?: VariableMatcher) {
    const source = row ? row.value : block.tag;
    // A tag selection can already be an SQL list. Resolve it before choosing quotes, exactly once.
    if (variables && tagColumn(block, column) && (!row || row.operator === 'in') && isSingleVariable(source)) {
        const value = variables.replace(source);
        return filterValueSql(value, quoteFilter(block, column, row, value));
    }
    const sql = filterValueSql(source, quoteFilter(block, column, row, source));
    return variables ? variables.sql(sql) : sql;
}

export function collapsedTagCondition(block: any, variables?: VariableMatcher) {
    const name = tagNameColumn(block);
    const column = toSqlColumnName(name);
    const value = fullTypingValue(block, name, undefined, variables);
    return `${variables ? variables.sql(column) : column} IN (${value})`;
}

export function collapsedFilters(block: any) {
    if (isTaglessTableType(block.type) || block.tag === '') return [];
    return [{ ...block.filter?.[0], column: block.name, operator: 'in', value: block.tag }];
}

// Opening the form promotes only the visible tag. Keep a first row for the Add button.
export function expandedTagFilters(block: any) {
    const name = tagNameColumn(block);
    const [row] = collapsedFilters({ ...block, name, tag: block.tag ?? '' });
    if (!row) return [{ id: block.filter?.[0]?.id, column: name, operator: 'in', value: '', useFilter: false, useTyping: false, typingValue: '' }];
    const typingValue = typedFilterSql(name, 'in', row.value, quoteFilter(block, name, undefined, block.tag));
    return [{ ...row, useFilter: true, useTyping: false, typingValue }];
}

// Decide from the original row. An empty selection in a nonempty expression
// must still be checked, and generated full SQL uses the form's enable flag.
export function isActiveFilter(row: any, fullTyping = false): boolean {
    if (!fullTyping && row?.useTyping) return String(row.typingValue ?? '').trim() !== '';
    return !!row?.useFilter;
}

export function fullTypingConditions(blockInfo: any, variables?: VariableMatcher) {
    const activeFilters = blockInfo?.filter?.filter((item: any) => isActiveFilter(item, true)) ?? [];
    // Match GetFilterWhere: one IN list per column at the first row's
    // position. A comma inside one row is part of the literal (#1566).
    type InList = { column: string; values: string[] };
    const lists = new Map<string, InList>();
    const conditions: (string | InList)[] = [];
    for (const filter of activeFilters) {
        if (filter.useTyping) {
            const sql = String(filter.typingValue ?? '');
            conditions.push(variables ? variables.sql(sql) : sql);
            continue;
        }
        const operator = variables && typeof filter.operator === 'string' ? variables.explicit(filter.operator) : filter.operator;
        const row = operator === filter.operator ? filter : { ...filter, operator };
        const value = fullTypingValue(blockInfo, filter.column, row, variables);
        const name = toSqlColumnName(filter.column);
        const column = variables ? variables.sql(name) : name;
        if (operator !== 'in') {
            conditions.push(`${column} ${operator} ${value}`);
            continue;
        }
        let list = lists.get(column);
        if (!list) {
            list = { column, values: [] };
            lists.set(column, list);
            conditions.push(list);
        }
        list.values.push(value);
    }
    return conditions.map(clause => typeof clause === 'string' ? clause : `${clause.column} in (${clause.values.join(',')})`);
}

export const GetFilterWhere = (aFilterList: any, aUseCustom: boolean, aQuery: any, variables = variableMatcher([])) => {
    if (aFilterList.length === 0) return '';
    const columns = Array.isArray(aQuery.tableInfo) ? aQuery.tableInfo : [];
    // Keep the original rows together. Two values in the same IN list can have
    // different quoting rules when only one came from the tag form.
    const groups = new Map<string, any[]>();
    for (const row of aFilterList) {
        if (aUseCustom && !isActiveFilter(row)) continue;
        const typed = aUseCustom && row.useTyping;
        const key = typed ? row.typingValue : row.column + row.operator;
        const group = groups.get(key);
        if (!group) groups.set(key, [row]);
        else if (!typed) group.push(row);
    }
    return [...groups.values()].map(rows => {
        const first = rows[0];
        if (aUseCustom && first.useTyping) return variables.sql(String(first.typingValue ?? ''), true);
        // Old boards can have an empty operator. Public views never open the editor to repair it.
        const operator = normalizeFilterOperator(first.operator);
        const column = toSqlColumnName(first.column);
        const values = rows.map(row => {
            const value = variables.replace(row.value);
            const quote = quoteFilter(aQuery, row.column, aUseCustom ? row : undefined, value);
            const empty = value === '' && row.value !== '' && !findColumnByName(columns, row.column);
            return filterValueSql(value, quote || empty);
        });
        if (!aUseCustom || operator === 'in') return `${column} ${operator} (${values.join(',')})`;
        return values.map(value => `${column} ${operator} ${value}`).join(' AND ');
    }).filter(clause => clause.trim() !== '').join(' AND ');
};
