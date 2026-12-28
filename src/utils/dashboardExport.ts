import { parseDashboardSeries, VariableParser, VariableParserForTql } from './DashboardQueryParser';
import { panelSpec, type DataKind } from './dashboardTypes/panelSpecs';
import type { SeriesSlot } from './dashboardTypes/seriesSlot';
import { tqlString } from './queryText';
import { normalizeTypedFilterSql, variableMatcher, type VariableMatcher } from './dashboardVariableText';
import { calcInterval } from './dashboardUtil';
import { isNumericBaseTimeBlock } from './timeFieldColumns';
import { filterTerms, isBoardQueryPanel, rememberTimeFilters } from './dashboardTimeMinMax';
import { quoteFilter } from './dashboardConditions';
import { buildFullTypingQuery, usesGeneratedQuery } from './fullTypingDateBin';
import { tagNameColumn } from './dashboardFilterOperators';
import { parseDistanceValue } from './distanceRange';
import { VALUE_EXPRESSION_SYNTAX, type ValueKind } from './dashboardSqlName';

type Time = Parameters<typeof parseDashboardSeries>[6];
export type DashboardVariables = Parameters<typeof VariableParser>[0];

// Resolve names before choosing an axis or a rollup. Tags and filters stay
// raw until the block parser decides which conditions are present.
export function resolvePanelStructure(panel: any, variables: DashboardVariables = [], matcher?: VariableMatcher, resolveSeries?: (copy: any) => void) {
    // A previous chart's fields may still be saved on a non-query panel.
    // Keep them out of the header's axis lookup without changing the saved panel.
    if (panelSpec(panel?.type)?.blocks === false && panel.blockList) return { ...panel, blockList: [] };
    if ((!variables?.length && !matcher) || !Array.isArray(panel?.blockList)) return panel;
    const variablesForBlock = matcher ?? variableMatcher(VariableParserForTql(variables));
    const { identifier, explicit } = variablesForBlock;
    const fields = (record: any, names: string[]) => {
        const copy = { ...record };
        for (const key of names) {
            // Only the final pass has a time interval. Read both forms of
            // Value from the source, never from a previously expanded copy.
            if (key === 'value' && resolveSeries) resolveSeries(copy);
            else if (typeof record?.[key] === 'string') {
                copy[key] = key === 'operator' || key === 'aggregator' ? explicit(record[key]) : identifier(record[key]);
            }
        }
        return copy;
    };
    const blockList = panel.blockList.map((block: any, index: number) => {
        if (!block) return block;
        const copy = fields(block, ['table', 'name', 'time', 'value', 'jsonKey', 'aggregator']);
        if (Array.isArray(block.filter)) copy.filter = block.filter.map((item: any) => fields(item, ['column', 'operator']));
        if (Array.isArray(block.values)) copy.values = block.values.map((item: any) => fields(item, ['value', 'jsonKey', 'aggregator']));
        if (index === 0 && (panel.useCustomTime || !panel.type)) rememberTimeFilters(copy, block, variablesForBlock);
        const typing = block.customFullTyping;
        if (typing?.use && !typing.dirty && usesGeneratedQuery(block)) {
            copy.customFullTyping = { ...typing, text: buildFullTypingQuery(copy) };
        }
        return copy;
    });
    return { ...panel, blockList };
}

// Only a panel's distance lookup uses selected filter values. The board
// clock still examines the original rows and rejects dynamic predicates.
export function resolveDistanceFilters(block: any, variables: DashboardVariables = []) {
    if (!block?.useCustom || !Array.isArray(block.filter)) return block;
    const entries = VariableParserForTql(variables);
    const strings = variableMatcher(entries.map(({ key, value }) => ({ key, value: value === '' ? key : value })));
    const numeric = variableMatcher(entries.map(({ key, value }) => ({ key, value: parseDistanceValue(value) === null ? key : value })));
    const name = tagNameColumn(block);
    const filter = block.filter.map((row: any) => {
        if (row?.useTyping) {
            const sql = String(row.typingValue ?? '');
            const fullSql = block.customFullTyping?.use;
            if (!entries.length) return { ...row, typingValue: normalizeTypedFilterSql(sql, fullSql) };
            const syntax = numeric.filterSyntax(sql, fullSql);
            const terms = filterTerms(syntax, name);
            if (!terms) return row;
            // The tag analysis unwraps grouped conjunctions. Substitute only
            // their terms so the original parentheses and separators survive.
            let cursor = 0;
            let typingValue = '';
            for (const { text, tag } of terms) {
                const start = syntax.indexOf(text, cursor);
                const original = sql.slice(start, start + text.length);
                typingValue += sql.slice(cursor, start) + numeric.sql(original, !fullSql, tag ? numeric.replace : strings.replace);
                cursor = start + text.length;
            }
            return { ...row, typingValue: typingValue + sql.slice(cursor) };
        }
        if (!entries.length || !row?.useFilter) return row;
        const matcher = row.column !== name && quoteFilter(block, row.column) ? strings : numeric;
        return { ...row, value: matcher.replace(row.value) };
    });
    return { ...block, filter };
}

// Resolve just the first series. Saved flags can still describe the column
// selected before the user typed a variable into the axis field.
function resolvedDistanceBlock(first: any, variables: DashboardVariables) {
    if (!first) return;
    const block = resolvePanelStructure({ blockList: [first] }, variables).blockList[0];
    return isNumericBaseTimeBlock(block) ? block : undefined;
}

export function panelDistanceBlock(panel: any, variables: DashboardVariables = []) {
    if (!isBoardQueryPanel(panel) || !Array.isArray(panel.blockList)) return;
    return resolvedDistanceBlock(panel.blockList[0], variables);
}

// An explicit draft must qualify on its own, without borrowing another panel's axis.
export function boardDistanceSource(dashboard: any, boundsBlock?: any) {
    const variables: DashboardVariables = dashboard?.variables ?? [];
    let block;
    if (boundsBlock) block = resolvedDistanceBlock(boundsBlock, variables);
    else {
        for (const panel of dashboard?.panels ?? []) {
            block = panelDistanceBlock(panel, variables);
            if (block) break;
        }
    }
    if (block) return { block: resolveDistanceFilters(block, variables), keys: variables.map(item => item.key) };
}

export function resolvePanelInterval(panel: any, start: number, end: number, width: number, distance = isNumericBaseTimeBlock(panel.blockList?.[0])) {
    if (panel.type === 'Geomap') return { IntervalType: panel.chartOptions.intervalType, IntervalValue: panel.chartOptions.intervalValue };
    const manual = panel.isAxisInterval && panel.axisInterval;
    if (manual && !(distance && /^(sec|min|hour|day)$/i.test(manual.IntervalType))) return manual;
    return distance ? { IntervalType: '', IntervalValue: '' } : calcInterval(start, end, width);
}

// Only display text may contain substitutions. Keep the rest of the saved
// settings (thresholds, styles and executable code) out of the matcher.
function displayOptions(panel: any, replace: (text: string) => string) {
    const unit = (value: any) => typeof value?.suffix === 'string' ? { ...value, suffix: replace(value.suffix) } : replace(value);
    const numericX = panel.type === 'Adv scatter' || isNumericBaseTimeBlock(panel.blockList?.[0]);
    const axis = (item: any, x: boolean) => {
        const copy = { ...item };
        if (x && typeof item.name === 'string') copy.name = replace(item.name);
        if (!x || numericX) {
            if (item.label) {
                copy.label = { ...item.label, unit: unit(item.label.unit) };
                if (!x) copy.label.title = replace(item.label.title);
            }
            if (item.unit) copy.unit = unit(item.unit);
        }
        return copy;
    };
    const { commonOptions, chartOptions } = panel;
    const chart = chartOptions && { ...chartOptions };
    if (chart?.unit && ['Gauge', 'Liquid fill', 'Text'].includes(panel.type)) chart.unit = unit(chart.unit);
    const mark = chartOptions?.markLine;
    if (mark) {
        chart.markLine = { ...mark };
        if (Array.isArray(mark.data)) chart.markLine.data = mark.data.map((point: any) =>
            typeof point?.name === 'string' ? { ...point, name: replace(point.name) } : point);
        const formatter = mark.label?.formatter;
        if (typeof formatter === 'string' && !/^\s*function\b/.test(formatter)) {
            chart.markLine.label = { ...mark.label, formatter: replace(formatter) };
        }
    }
    return {
        title: replace(panel.title),
        commonOptions: commonOptions && { ...commonOptions, title: replace(commonOptions.title), tooltipUnit: unit(commonOptions.tooltipUnit) },
        xAxisOptions: panel.xAxisOptions?.map((item: any) => axis(item, true)),
        yAxisOptions: panel.yAxisOptions?.map((item: any) => axis(item, false)),
        chartOptions: chart,
    };
}

export function readPanelSeries(input: any, rollup: unknown, time: Time, variables: DashboardVariables = [], live?: string) {
    const matcher = variableMatcher(VariableParser(variables, time));
    const { replace } = matcher;
    // Keep the interpretation with the exact expanded row. Two rows can
    // produce the same text (Z-1) from a column key or from subtraction.
    const valueKinds = new WeakMap<object, ValueKind>();
    const structure = resolvePanelStructure(input, variables, matcher, row => {
        if (typeof row.alias === 'string') row.alias = replace(row.alias);
        if (typeof row.value !== 'string') return;
        // With a gap visitor, replace applies the same word boundaries as
        // identifier, and exposes only source text outside matched keys.
        const gaps: string[] = [];
        const value = replace(row.value, part => {
            gaps.push(part);
            return part;
        });
        row.value = value;
        if (gaps.length < 2) return;
        if (parseDistanceValue(value) !== null || VALUE_EXPRESSION_SYNTAX.test(value) || /\s-|-\s/.test(value) || gaps.some(part => part.includes('-'))) {
            valueKinds.set(row, 'expression');
        } else if (gaps.length === 2 && !gaps[0] && !gaps[1]) valueKinds.set(row, 'column');
    });
    const panel = { ...structure, ...displayOptions(structure, replace) };
    const spec = panelSpec(panel.type);
    const kind = spec?.dataKind ?? 'TIME_VALUE';
    // Full SQL resolves operations and values together from the original template.
    const blocks = panel.blockList?.map((block: any, i: number) => block?.customFullTyping?.use ? input.blockList[i] : block);
    const parse = (dataKind: DataKind) => parseDashboardSeries(spec?.code ?? panel.type, dataKind, blocks,
        panel.transformBlockList, rollup, panel.xAxisOptions, time, live, live === undefined, matcher, valueKinds);
    const { slots, injection, xAxisSeriesName } = parse(kind);
    if (spec?.code === 'advScatter') panel.xAxisSeriesName = xAxisSeriesName;
    return { slots, injection, time, kind, panel, read: (dataKind: DataKind) => parse(dataKind).slots };
}

export const exportSeries = (panel: any, rollup: unknown, time: Time, variables: DashboardVariables = []) =>
    readPanelSeries(panel, rollup, time, variables);

export function dataScript({ query, alias }: SeriesSlot, output: 'csv' | 'json' | 'download', time: Time) {
    const pipeline = query.trx ? query.sql : `SQL(${tqlString(query.sql)})`;
    if (output === 'json') return pipeline + '\nJSON()';
    if (output === 'csv' && query.dataType !== 'NAME_VALUE') return pipeline + '\nCSV()';
    const name = tqlString(alias.name || 'UNKNOWN');
    if (query.dataType === 'NAME_VALUE') {
        // A Transform yields a dictionary. Its value can legitimately be zero.
        const scalar = query.trx ? '\nSCRIPT("js", { $.yield($.values[0].value); })' : '';
        return `${pipeline}${scalar}\nMAPVALUE(0, value(0), 'VALUE')\nPUSHVALUE(0, ${name}, 'NAME')\nCSV(header(true))`;
    }
    const value = time.axis === 'distance' ? 'value(1)' : 'round(value(1) * 1000) / 1000000';
    return `${pipeline}\nPUSHVALUE(0, ${name}, 'NAME')\nMAPVALUE(1, ${value}, 'TIME')\nCSV(header(true))`;
}
