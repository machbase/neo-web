import { isCountAllAggregator, isFirstOrLastAggregator, isValueOrNoneAggregator } from '@/utils/aggregatorConstants';
import { parseJsonValueField, toSqlValueExpressionForAggregator } from '@/utils/dashboardJsonValue';
import { isNonDateTimeBaseTimeColumn } from '@/utils/timeFieldColumns';
import { toSqlColumnName, toSqlTableName } from '@/utils/dashboardSqlName';
import type { VariableMatcher } from './dashboardVariableText';
import { collapsedTagCondition, fullTypingConditions, isSingleVariable } from './dashboardConditions';
import { sqlString } from './queryText';

const ADMIN_ID = 'SYS';

const buildDateBinCaseExpression = (timeColumn: string, periodUnit = `'{{period_unit}}'`, periodValue = '{{period_value}}') =>
    `TO_TIMESTAMP(CASE ${periodUnit} WHEN 'day' THEN DATE_BIN('day', ${periodValue}, ${timeColumn}) WHEN 'hour' THEN DATE_BIN('hour', ${periodValue}, ${timeColumn}) WHEN 'min' THEN DATE_BIN('minute', ${periodValue}, ${timeColumn}) ELSE DATE_BIN('second', ${periodValue}, ${timeColumn}) END) / 1000000`;

const buildIntervalNanosecondsCaseExpression = (periodUnit: string, periodValue: string) =>
    `CASE ${periodUnit} WHEN 'day' THEN ${periodValue} * 86400000000000 WHEN 'hour' THEN ${periodValue} * 3600000000000 WHEN 'min' THEN ${periodValue} * 60000000000 ELSE ${periodValue} * 1000000000 END`;

const buildNumericBaseTimeBucketExpression = (timeColumn: string, periodUnit: string, periodValue: string) => {
    const intervalExpression = buildIntervalNanosecondsCaseExpression(periodUnit, periodValue);
    return `(${timeColumn} / (${intervalExpression}) * (${intervalExpression})) / 1000000`;
};

export const FULL_TYPING_TIME_VALUE_TEMPLATE = buildDateBinCaseExpression('TIME');
export const FULL_TYPING_TIME_EXPRESSION_TEMPLATE = `${FULL_TYPING_TIME_VALUE_TEMPLATE} AS TIME`;

export const MAIN_FULL_TYPING_QUERY_PLACEHOLDER = `SELECT TIME, AVG(VALUE) AS 'SERIES(0)' FROM (SELECT ${FULL_TYPING_TIME_EXPRESSION_TEMPLATE}, value AS VALUE FROM EXAMPLE WHERE TIME BETWEEN FROM_TIMESTAMP({{from_ns}}) AND FROM_TIMESTAMP({{to_ns}})) GROUP BY TIME ORDER BY TIME;`;
const FULL_TYPING_WITHOUT_VAR_TIME_VALUE = buildDateBinCaseExpression('TIME', `'sec'`, '10');
export const MAIN_FULL_TYPING_QUERY_PLACEHOLDER_WITHOUT_VAR = `SELECT TIME, AVG(VALUE) AS 'SERIES(0)' FROM (SELECT ${FULL_TYPING_WITHOUT_VAR_TIME_VALUE} AS TIME, value AS VALUE FROM EXAMPLE WHERE TIME BETWEEN FROM_TIMESTAMP(1745910581000000000) AND FROM_TIMESTAMP(1745914181000000000)) GROUP BY TIME ORDER BY TIME;`;

export const PUBLIC_FULL_TYPING_QUERY_PLACEHOLDER = MAIN_FULL_TYPING_QUERY_PLACEHOLDER;
export const PUBLIC_FULL_TYPING_QUERY_PLACEHOLDER_WITHOUT_VAR = MAIN_FULL_TYPING_QUERY_PLACEHOLDER_WITHOUT_VAR;

export type FullTypingOption = {
    use: boolean;
    text: string;
    dirty: boolean;
};

export const normalizeFullTypingOption = (option: Partial<FullTypingOption> | undefined): FullTypingOption => ({
    use: option?.use ?? false,
    text: option?.text ?? '',
    // Older dashboards did not record whether the generated query was edited. Treat their saved
    // text as user-owned so opening and switching modes can never overwrite it.
    dirty: option?.dirty ?? (option?.text?.trim() !== ''),
});

function metricExpression(value: string, aggregator: string, jsonKey: string, columns?: any[], variables?: VariableMatcher) {
    if (variables) {
        // Without a catalog, keep the source's quoting decision. Reclassifying VALUE - {{period_value}}
        // after substitution would turn the expression into a column named "VALUE - 5".
        if (!columns?.length && !jsonKey && !parseJsonValueField(value)) return variables.sql(toSqlColumnName(value, columns));
        value = variables.sql(value);
        jsonKey = variables.identifier(jsonKey);
    }
    return toSqlValueExpressionForAggregator(value, aggregator, jsonKey, columns);
}

export const buildFullTypingQuery = (blockInfo: any, variables?: VariableMatcher) => {
    // Resolve each source field once. Generated aliases and SQL keywords can also be CSV keys.
    const sql = (text: string) => variables ? variables.sql(text) : text;
    const explicit = (text: string) => variables ? variables.explicit(text) : text;
    const table = toSqlTableName(
        blockInfo?.customTable || `${blockInfo.table}`.match(/\{\{.*\}\}/) ? blockInfo.table : blockInfo.table.split('.').length === 1 ? `${ADMIN_ID}.${blockInfo.table}` : blockInfo.table
    );
    // FROM gives the matcher table-path context. Discard the prefix even if CSV renamed FROM.
    const tableName = variables ? variables.sql('FROM ' + table).slice(variables.sql('FROM ').length) : table;
    const timeField = String(blockInfo?.time ?? '');
    const resolvedTime = sql(timeField);
    // The matcher already quotes a variable inside a quoted identifier. Only the catalog
    // needs the decoded name. Quotes in a bare variable's value belong to the name itself.
    const quotedAxis = variables && timeField.startsWith('"') && timeField.endsWith('"') && isSingleVariable(timeField.slice(1, -1));
    const timeColumn = quotedAxis ? resolvedTime : toSqlColumnName(resolvedTime);
    const lookupTimeColumn = quotedAxis ? resolvedTime.slice(1, -1).replaceAll('""', '"') : resolvedTime;
    const metric = blockInfo.useCustom ? blockInfo.values?.[0] : blockInfo;
    const aggregator = explicit(metric?.aggregator ?? '');
    const valueColumn = blockInfo.useCustom && metric?.value === '' ? false : metric?.value ?? '';
    const sqlValueExpression = valueColumn ? metricExpression(String(valueColumn), aggregator, metric?.jsonKey ?? '', blockInfo?.tableInfo, variables) : valueColumn;
    const alias = metric?.alias !== '' ? sql(String(metric?.alias)) : "'SERIES(0)'";
    const whereClauses = blockInfo.useCustom ? fullTypingConditions(blockInfo, variables)
        : blockInfo.tag !== '' ? [collapsedTagCondition(blockInfo, variables)] : [];

    const useNumericBaseTime = isNonDateTimeBaseTimeColumn(blockInfo?.tableInfo, lookupTimeColumn);
    const periodUnit = sqlString(explicit('{{period_unit}}'));
    const periodValue = explicit('{{period_value}}');
    const from = explicit('{{from_ns}}');
    const to = explicit('{{to_ns}}');
    const timeValueExpression = useNumericBaseTime
        ? buildNumericBaseTimeBucketExpression(timeColumn, periodUnit, periodValue)
        : buildDateBinCaseExpression(timeColumn, periodUnit, periodValue);
    const timeRangeExpression = useNumericBaseTime ? `${timeColumn} BETWEEN ${from} AND ${to}` : `${timeColumn} BETWEEN FROM_TIMESTAMP(${from}) AND FROM_TIMESTAMP(${to})`;
    const select = (outer: string, inner: string) => {
        const query = `SELECT TIME, ${outer} AS ${alias} FROM (SELECT ${inner} FROM ${tableName} WHERE (${timeRangeExpression})`;
        return query + (whereClauses.length ? ' AND ' + whereClauses.join(' AND ') : '');
    };
    if (aggregator === '' || isValueOrNoneAggregator(aggregator)) {
        return select('VALUE', `${timeValueExpression} AS TIME, (${sqlValueExpression}) AS VALUE`) + ') ORDER BY TIME';
    }

    const subQueryColumns = [`${timeValueExpression} AS TIME`];
    let outerValueExpression: string;

    if (isFirstOrLastAggregator(aggregator)) {
        subQueryColumns.push(`${timeColumn} AS RAW_TIME`, `${sqlValueExpression} AS VALUE`);
        outerValueExpression = `${aggregator}(RAW_TIME, VALUE)`;
    } else if (isCountAllAggregator(aggregator)) {
        outerValueExpression = 'COUNT(*)';
    } else {
        subQueryColumns.push(`${sqlValueExpression} AS VALUE`);
        outerValueExpression = `${aggregator}(VALUE)`;
    }

    return select(outerValueExpression, subQueryColumns.join(', ')) + ') GROUP BY TIME ORDER BY TIME';
};

// A stale dirty flag alone cannot prove that the saved text is still generated.
// Ignore only outer whitespace so spaces inside tag literals stay significant.
export function usesGeneratedQuery(block: any): boolean {
    const option = block?.customFullTyping;
    if (typeof option?.text !== 'string' || typeof block.table !== 'string') return false;
    try {
        return option.text.trim() === buildFullTypingQuery(block).trim();
    } catch {
        // Incomplete block metadata cannot establish a time source.
        return false;
    }
}

export function resolveFullTypingQuery(block: any, variables: VariableMatcher) {
    return block.customFullTyping.dirty === false && usesGeneratedQuery(block)
        ? buildFullTypingQuery(block, variables)
        : variables.sql(block.customFullTyping.text ?? '');
}

export const enterFullTyping = (blockInfo: any): FullTypingOption => {
    const current = normalizeFullTypingOption(blockInfo?.customFullTyping);
    return {
        ...current,
        use: true,
        text: current.dirty ? current.text : buildFullTypingQuery(blockInfo),
    };
};

export const exitFullTyping = (blockInfo: any): FullTypingOption => {
    const current = normalizeFullTypingOption(blockInfo?.customFullTyping);
    if (current.text.trim() === '') {
        return {
            use: false,
            text: buildFullTypingQuery(blockInfo),
            dirty: false,
        };
    }
    return { ...current, use: false };
};

export const updateFullTypingText = (blockInfo: any, text: string): FullTypingOption => ({
    ...normalizeFullTypingOption(blockInfo?.customFullTyping),
    text,
    dirty: true,
});

export const deactivateFullTyping = (blockInfo: any): FullTypingOption => ({
    ...normalizeFullTypingOption(blockInfo?.customFullTyping),
    use: false,
});

export const fullTypingAfterTableChange = (blockInfo: any): FullTypingOption => {
    const current = normalizeFullTypingOption(blockInfo?.customFullTyping);
    if (current.dirty) return { ...current, use: false };
    return { use: false, text: '', dirty: false };
};
