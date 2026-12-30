import { DashboardChartOptionParser } from './DashboardChartOptionParser';
import { DashboardChartCodeParser } from './DashboardChartCodeParser';
import { VariableParser } from './DashboardQueryParser';
import { boardDistanceSource, dataScript, exportSeries, readPanelSeries, resolvePanelStructure } from './dashboardExport';
import { blockTimeSource } from './dashboardTimeMinMax';
import { GetFilterWhere } from './dashboardConditions';
import { enterFullTyping, resolveFullTypingQuery, usesGeneratedQuery } from './fullTypingDateBin';
import { repairDashboardPanel } from './panelLoadError';
import { normalizeTypedFilterSql, variableMatcher } from './dashboardVariableText';
import { sqlString, tqlString } from './queryText';
import { projectSeries } from './dashboardTypes/seriesSlot';
import { decodeFormatterFunction } from './dashboardUtil';
import { chartTypeConverter, DefaultChartOption, DefaultTagTableOption, DefaultTextchartOpntion } from './eChartHelper';

const time = { start: 1000, end: 2000, interval: { IntervalType: 'sec', IntervalValue: 5 } };
const block = { ...DefaultTagTableOption, table: 'SENSOR', tag: 'other', value: 'VALUE' };
const variable = (key: string, value: string) => ({ key, use: { value } });

describe('explicit operator and aggregator variables', () => {
    const source = { ...block, table: '{{tbl}}', aggregator: '{{agg}}', useCustom: true,
        values: [{ value: 'VALUE', aggregator: '{{agg}}', alias: '' }],
        filter: [{ column: 'VALUE', operator: '{{op}}', value: '50', useFilter: true }] };
    const vars = [variable('{{tbl}}', 'SYS.SENSOR'), variable('{{op}}', '>'), variable('{{agg}}', 'max')];
    const csv = ['in', 'like', 'max', 'sum', 'avg'].map(key => variable(key, 'BAD'));

    test('a bare CSV name cannot fill an unregistered operation placeholder', () => {
        const panel = { type: 'Line', blockList: [source, { ...source, customFullTyping: enterFullTyping(source) }] };
        const { slots } = exportSeries(panel, [], time, [variable('agg', 'BAD'), variable('op', 'BAD')]);
        for (const slot of slots) {
            expect(slot.query.sql).toContain('{{agg}}(VALUE)');
            expect(slot.query.sql).toContain('VALUE {{op}} 50');
        }
    });

    test.each([false, true])('live and saved SQL expand both SELECTs before aggregation (expanded %s)', useCustom => {
        const input = { type: 'Line', blockList: [{ ...source, useCustom }] };
        const original = structuredClone(input);
        const { slots: [live] } = readPanelSeries(input, [], time, [...vars, ...csv], 'live');
        expect(live.query.sql.match(/max\(VALUE\)/gi)).toHaveLength(2);
        expect(live.query.sql).toContain('from SYS.SENSOR');
        if (useCustom) expect(live.query.sql).toContain('VALUE > 50');
        const saved = exportSeries(input, [], time, [...vars, ...csv]).slots[0];
        expect(saved.query.sql).toBe(live.query.sql);
        for (const format of ['json', 'csv', 'download'] as const) {
            expect(dataScript(saved, format, time)).toContain('SQL(' + tqlString(live.query.sql) + ')');
        }
        expect(input).toEqual(original);
    });

    test.each([false, true])('generated SQL uses the original template and resolves choices once (expanded %s)', useCustom => {
        const form = { ...source, useCustom };
        const input = { type: 'Line', blockList: [{ ...form, customFullTyping: enterFullTyping(form) }] };
        const original = structuredClone(input);
        const { slots: [live], panel } = readPanelSeries(input, [], time, [...vars, ...csv], 'live');
        expect(usesGeneratedQuery(panel.blockList[0])).toBe(true);
        expect(live.query.sql).toContain('max(VALUE)');
        if (useCustom) expect(live.query.sql).toContain('VALUE > 50');
        expect(exportSeries(input, [], time, vars).slots[0].query.sql).toBe(live.query.sql);
        const nested = [variable('{{agg}}', '{{other}}'), variable('{{op}}', '{{other}}'), variable('{{other}}', 'BAD')];
        const sql = exportSeries(input, [], time, nested).slots[0].query.sql;
        expect(sql).toContain('{{other}}(VALUE)');
        if (useCustom) expect(sql).toContain('VALUE {{other}} 50');
        expect(input).toEqual(original);
    });

    test('the resolved table finds its rollup and count(*) keeps a row with no metric', () => {
        const rollup = { SYS: { 'MACHBASEDB.SENSOR': { VALUE: [5000], EXT_TYPE: [0] } } };
        const input = { type: 'Line', blockList: [source] };
        const sql = exportSeries(input, rollup, time, vars).slots[0].query.sql;
        expect(sql).toContain("ROLLUP('SEC', 5, TIME)");
        expect(sql).toContain('max(VALUE)');
        const form = { ...source, values: [{ ...source.values[0], value: '' }] };
        const panel = { ...input, blockList: [form, { ...form, customFullTyping: enterFullTyping(form) }] };
        const { slots } = exportSeries(panel, [], time, [variable('{{agg}}', 'count(*)'), ...vars]);
        expect(slots[0].query.sql).toContain('count(*) as VALUE');
        expect(slots[1].query.sql).toContain('COUNT(*) AS');
    });

    test.each([
        ['FIRST', 'FIRST(RAW_TIME, VALUE)'], ['LAST', 'LAST(RAW_TIME, VALUE)'], ['DIFF', 'DIFF(VALUE)'],
        ['count(*)', 'COUNT(*)'], ['value', 'VALUE'], ['{{other}}', '{{other}}(VALUE)'],
    ])('generated SQL resolves %s before choosing the aggregate arguments', (aggregator, expected) => {
        const form = { ...source, values: [{ ...source.values[0], value: aggregator === 'count(*)' ? '' : 'VALUE' }] };
        const generated = { ...form, customFullTyping: enterFullTyping(form) };
        const choices = [variable('{{agg}}', aggregator), variable('{{other}}', 'BAD'), ...vars];
        const sql = resolveFullTypingQuery(generated, variableMatcher(VariableParser(choices, time)));
        const exported = exportSeries({ type: 'Line', blockList: [generated] }, [], time, choices).slots[0].query.sql;
        expect(exported).toBe(sql);
        expect(sql).toContain('SELECT TIME, ' + expected + ' AS ');
        expect(sql).toContain('VALUE > 50');
        expect(sql).not.toContain('BAD');
    });

    test('a resolved in operator groups rows and quotes their values once', () => {
        const form = { ...source, filter: ['A', "B's"].map(value => ({ ...source.filter[0], column: 'NAME', value })) };
        const generated = { ...form, customFullTyping: enterFullTyping(form) };
        const sql = resolveFullTypingQuery(generated, variableMatcher([{ key: '{{op}}', value: 'in' }, { key: 'in', value: 'BAD' }]));
        expect(sql).toContain("NAME in ('A','B''s')");
    });

    test('operator changes do not regenerate SQL edited after opening the form', () => {
        const text = 'SELECT TIME, VALUE FROM {{tbl}} WHERE VALUE {{op}} 100 LIMIT 1';
        for (const dirty of [true, false]) {
            const input = { type: 'Line', blockList: [{ ...source, customFullTyping: { use: true, dirty, text } }] };
            const { panel, slots } = exportSeries(input, [], time, vars);
            expect(panel.blockList[0].customFullTyping.text).toBe(text);
            expect(slots[0].query.sql).toBe('SELECT TIME, VALUE FROM SYS.SENSOR WHERE VALUE > 100 LIMIT 1');
        }
    });

    test.each(['max', 'avg', 'sum'])('bare CSV names never override literal %s, in or like', aggregator => {
        const form = { ...source, aggregator, values: [{ ...source.values[0], aggregator }],
            filter: ['in', 'like'].map(operator => ({ ...source.filter[0], operator })) };
        for (const item of [form, { ...form, customFullTyping: enterFullTyping(form) }]) {
            const input = { type: 'Line', blockList: [item] };
            const { panel, slots: [slot] } = exportSeries(input, [], time, [...vars, ...csv]);
            expect(panel.blockList[0]).toMatchObject({ aggregator, filter: form.filter, values: form.values });
            expect(slot.query.sql).toContain('VALUE in (50) AND VALUE like 50');
            expect(slot.query.sql).not.toContain('BAD');
        }
    });
});

describe.each([false, true])('generated full SQL (expanded %s)', useCustom => {
    const generated = (metric: object, fields: object = {}) => {
        const form = { ...block, ...metric, useCustom, values: [{ ...block.values[0], ...metric }], ...fields };
        return { ...form, customFullTyping: enterFullTyping(form) };
    };

    // Saved panels are identified by their exact template, including spacing and quotes.
    const dateBucket = "TO_TIMESTAMP(CASE '{{period_unit}}' WHEN 'day' THEN DATE_BIN('day', {{period_value}}, TIME) WHEN 'hour' THEN DATE_BIN('hour', {{period_value}}, TIME) WHEN 'min' THEN DATE_BIN('minute', {{period_value}}, TIME) ELSE DATE_BIN('second', {{period_value}}, TIME) END) / 1000000";
    const interval = "CASE '{{period_unit}}' WHEN 'day' THEN {{period_value}} * 86400000000000 WHEN 'hour' THEN {{period_value}} * 3600000000000 WHEN 'min' THEN {{period_value}} * 60000000000 ELSE {{period_value}} * 1000000000 END";
    test.each([
        ['TIME', dateBucket, 'FROM_TIMESTAMP({{from_ns}}) AND FROM_TIMESTAMP({{to_ns}})'],
        ['OD', `(OD / (${interval}) * (${interval})) / 1000000`, '{{from_ns}} AND {{to_ns}}'],
    ])('preserves saved %s templates with plain and JSON metrics', (axis, bucket, bounds) => {
        const fields = { time: axis, tableInfo: [['TIME', 6], ['OD', 20, 0, 0, 16777216], ['PAYLOAD', 61]], tag: '' };
        for (const jsonKey of ['', 'metrics.{{period}}']) {
            const value = jsonKey ? "PAYLOAD->'$[metrics][{{period}}]'" : 'VALUE';
            const number = jsonKey ? `TO_NUMBER_SAFE(${value})` : value;
            const numeric = ['avg', 'sum', 'min', 'max', 'sumsq', 'stddev', 'stddev (pop)', 'variance', 'variance (pop)'];
            const group = ' GROUP BY TIME';
            const cases = [
                ...['', 'none', 'value'].map(op => [op, 'VALUE', `, (${value}) AS VALUE`, '']),
                ...['first', 'last'].map(op => [op, `${op}(RAW_TIME, VALUE)`, `, ${axis} AS RAW_TIME, ${value} AS VALUE`, group]),
                ['count(*)', 'COUNT(*)', '', group],
                ...['count', 'diff', 'diff (abs)', 'diff (no-negative)'].map(op => [op, `${op}(VALUE)`, `, ${value} AS VALUE`, group]),
                ...numeric.map(op => [op, `${op}(VALUE)`, `, ${number} AS VALUE`, group]),
            ];
            for (const [aggregator, outer, columns, suffix] of cases) {
                const text = `SELECT TIME, ${outer} AS 'SERIES(0)' FROM (SELECT ${bucket} AS TIME${columns} FROM SYS.SENSOR WHERE (${axis} BETWEEN ${bounds}))${suffix} ORDER BY TIME`;
                const saved = generated({ aggregator, jsonKey, value: jsonKey ? 'PAYLOAD' : 'VALUE' }, fields);
                expect(saved.customFullTyping).toEqual({ use: true, text, dirty: false });
                expect(usesGeneratedQuery(saved)).toBe(true);
            }
        }
    });

    test.each([
        ['value', 'VALUE', ', (READING) AS VALUE'],
        ['avg', 'avg(VALUE)', ', READING AS VALUE'],
        ['first', 'first(RAW_TIME, VALUE)', ', TIME AS RAW_TIME, READING AS VALUE'],
        ['last', 'last(RAW_TIME, VALUE)', ', TIME AS RAW_TIME, READING AS VALUE'],
        ['count(*)', 'COUNT(*)', ''],
    ])('reopened %s keeps internal names and SQL keywords out of CSV substitution', (aggregator, outer, columns) => {
        const countAll = aggregator === 'count(*)';
        const saved = generated({ aggregator, value: countAll ? '' : 'VALUE' }, {
            type: countAll ? 'log' : 'tag', tag: countAll ? '' : 'T1',
            tableInfo: [['NAME', 5], ['TIME', 6], ['TS', 6], ['VALUE', 20], ['READING', 20]],
            filter: countAll ? [] : [{ column: 'NAME', operator: '=', value: 'T1', useFilter: true }],
        });
        const panel = repairDashboardPanel(JSON.parse(JSON.stringify({ ...DefaultChartOption, blockList: [saved] })));
        const original = structuredClone(panel);
        expect(panel.blockList[0].customFullTyping).toEqual(saved.customFullTyping);
        expect(usesGeneratedQuery(panel.blockList[0])).toBe(true);
        const csv = [variable('VALUE', 'READING'), variable('RAW_TIME', 'TS'), variable('AND', '17'), variable('CASE', 'X'),
            ...['AS', 'FROM', 'WHERE', 'WHEN', 'THEN', 'ELSE', 'END', 'BETWEEN', 'day', 'DATE_BIN', 'TO_TIMESTAMP', 'FROM_TIMESTAMP'].map(key => variable(key, 'BAD'))];
        const condition = countAll ? '' : useCustom ? " AND NAME = 'T1'" : " AND NAME IN ('T1')";
        const group = aggregator === 'value' ? '' : ' GROUP BY TIME';
        for (const axis of ['TIME', 'TS']) {
            const vars = axis === 'TIME' ? csv : [...csv, variable('TIME', 'TS')];
            const bucket = dateBucket.replaceAll('{{period_unit}}', 'sec').replaceAll('{{period_value}}', '5').replaceAll('TIME)', axis + ')');
            const expected = `SELECT TIME, ${outer} AS 'SERIES(0)' FROM (SELECT ${bucket} AS TIME${columns.replace('TIME AS', axis + ' AS')} FROM SYS.SENSOR WHERE (${axis} BETWEEN FROM_TIMESTAMP(1000000000) AND FROM_TIMESTAMP(2000000000))${condition})${group} ORDER BY TIME`;
            expect(readPanelSeries(panel, [], time, vars, 'live').slots[0].query.sql).toBe(expected);
            expect(exportSeries(panel, [], time, vars).slots[0].query.sql).toBe(expected);
        }
        expect(panel).toEqual(original);
    });

    test.each([
        ['EVENT-TIME', '"EVENT-TIME"', '"EVENT-TIME"'],
        ['a"b', '"a""b"', '"a""b"'],
        ['TIME', 'TIME', '"TIME"'],
        ['OD-1', '"OD-1"', '"OD-1"'],
        ['{{other}}', '{{other}}', '"{{other}}"'],
    ])('quotes axis %s once in live and exported full SQL', (value, bare, quoted) => {
        const vars = [variable('{{axis}}', value), variable('{{other}}', 'BAD'), variable('TIME', 'TS'),
            variable('AND', '17'), variable('VALUE', 'READING'), variable('RAW_TIME', 'TS')];
        // An embedded quote must be decoded for the catalog lookup, too.
        const distance = value === 'OD-1' || value === 'a"b';
        const tableInfo = [distance ? [value, 20, 0, 0, 16777216] : [value, 6], ['READING', 20]];
        for (const [source, axis] of [['{{axis}}', bare], ['"{{axis}}"', quoted]]) {
            const saved = generated({ aggregator: 'first', value: 'VALUE' }, { time: source, tableInfo, tag: '' });
            const template = dateBucket.replaceAll('TIME)', source + ')');
            expect(saved.customFullTyping.text).toBe(`SELECT TIME, first(RAW_TIME, VALUE) AS 'SERIES(0)' FROM (SELECT ${template} AS TIME, ${source} AS RAW_TIME, VALUE AS VALUE FROM SYS.SENSOR WHERE (${source} BETWEEN FROM_TIMESTAMP({{from_ns}}) AND FROM_TIMESTAMP({{to_ns}}))) GROUP BY TIME ORDER BY TIME`);
            expect(usesGeneratedQuery(saved)).toBe(true);
            const panel = { type: 'Line', blockList: [saved] };
            const original = structuredClone(panel);
            const sql = readPanelSeries(panel, [], time, vars, 'live').slots[0].query.sql;
            const slot = exportSeries(panel, [], time, vars).slots[0];
            expect(slot.query.sql).toBe(sql);
            expect(sql).toContain('SELECT TIME, first(RAW_TIME, VALUE)');
            expect(sql).toContain(`AS TIME, ${axis} AS RAW_TIME, READING AS VALUE`);
            if (distance) {
                expect(sql).toContain(`(${axis} / (CASE 'sec'`);
                expect(sql).toContain(`WHERE (${axis} BETWEEN 1000000000 AND 2000000000)`);
            } else {
                expect(sql).toContain(`DATE_BIN('day', 5, ${axis})`);
                expect(sql).toContain(`WHERE (${axis} BETWEEN FROM_TIMESTAMP(1000000000) AND FROM_TIMESTAMP(2000000000))`);
            }
            for (const format of ['json', 'csv', 'download'] as const) {
                expect(dataScript(slot, format, time)).toContain('SQL(' + tqlString(sql) + ')');
            }
            expect(panel).toEqual(original);
        }
    });

    test('looks up resolved numeric and JSON columns and expands the JSON path before quoting it', () => {
        const saved = generated({ aggregator: 'avg', value: '{{val}}', jsonKey: 'metrics.{{key}}.{{period}}', alias: "'{{label}}'" }, {
            table: 'SOURCE', customTable: true, time: '{{axis}}', tag: '', tableInfo: [['OD-M', 20, 0, 0, 16777216], ['JSON-DATA', 61]],
        });
        const vars = [variable('SOURCE', 'SYS.Q-1'), variable('{{axis}}', 'OD-M'), variable('{{val}}', 'JSON-DATA'),
            variable('{{key}}', "a'b"), variable('{{label}}', "A's"), variable('AND', '17'), variable('CASE', 'X'),
            ...['AS', 'CAST', 'DOUBLE', 'JSON_VALUE', 'TO_NUMBER_SAFE', 'WHEN', 'END'].map(key => variable(key, 'BAD'))];
        const sql = exportSeries({ type: 'Line', blockList: [saved] }, [], time, vars).slots[0].query.sql;
        expect(sql).toContain(`avg(VALUE) AS 'A''s' FROM (SELECT ("OD-M" / (CASE 'sec' WHEN 'day' THEN 5 * 86400000000000`);
        expect(sql).toContain(`AS TIME, TO_NUMBER_SAFE("JSON-DATA"->'$[metrics]["a''b"][5s]') AS VALUE FROM SYS."Q-1" WHERE ("OD-M" BETWEEN 1000000000 AND 2000000000)`);
        expect(sql).not.toContain('BAD');
    });

    test('never rescans inserted placeholders as time or other variables', () => {
        const saved = generated({ aggregator: '{{agg}}', value: '{{val}}', alias: "'{{label}}'" }, {
            table: '{{tbl}}', time: '{{axis}}', filter: [{ column: 'VALUE', operator: '{{op}}', value: '5', useFilter: true }],
        });
        const vars = [variable('{{agg}}', '{{other}}'), variable('{{op}}', '{{other}}'), variable('{{other}}', 'BAD'),
            variable('{{val}}', '{{from_ns}}'), variable('{{tbl}}', '{{to_ns}}'), variable('{{axis}}', '{{period_unit}}'), variable('{{label}}', '{{period_value}}')];
        const panel = { type: 'Line', blockList: [saved] };
        const sql = readPanelSeries(panel, [], time, vars, 'live').slots[0].query.sql;
        expect(sql).toContain("{{other}}(VALUE) AS '{{period_value}}'");
        expect(sql).toContain("CASE 'sec' WHEN 'day' THEN DATE_BIN('day', 5, {{period_unit}})");
        expect(sql).toContain('{{from_ns}} AS VALUE FROM "{{to_ns}}" WHERE ({{period_unit}} BETWEEN FROM_TIMESTAMP(1000000000) AND FROM_TIMESTAMP(2000000000))');
        if (useCustom) expect(sql).toContain('VALUE {{other}} 5');
        expect(exportSeries(panel, [], time, vars).slots[0].query.sql).toBe(sql);
    });

    test('a resolved metric stays an expression unless the catalog names that exact column', () => {
        const metric = { aggregator: 'avg', value: 'VALUE - {{period_value}}' };
        for (const tableInfo of [undefined, [], [['VALUE - 5', 20]]]) {
            const saved = generated(metric, { tableInfo });
            const sql = exportSeries({ type: 'Line', blockList: [saved] }, [], time).slots[0].query.sql;
            expect(sql).toContain(tableInfo?.length ? '"VALUE - 5" AS VALUE' : 'VALUE - 5 AS VALUE');
        }
    });
});

test('CSV keys leave partial words intact in display text, aliases and SQL literals', () => {
    const input = { type: 'Gauge', title: 'Grid Power', chartOptions: { unit: 'solid' },
        blockList: [{ ...block, alias: 'Grid id', tag: 'device_id', tableInfo: [['NAME', 5]] }] };
    const { panel, slots: [slot] } = exportSeries(input, [], time, [variable('id', '17')]);
    expect(panel.title).toBe('Grid Power');
    expect(panel.chartOptions.unit).toBe('solid');
    expect(slot.alias.name).toBe('Grid 17');
    expect(slot.query.sql).toContain("NAME in ('device_id')");
});

test.each([false, true])('select mode expands the interval in table names and JSON keys only once (expanded %s)', useCustom => {
    const minute = { ...time, interval: { IntervalType: 'min', IntervalValue: 1 } };
    const value = { value: 'PAYLOAD', jsonKey: 'metrics.{{period}}', aggregator: 'value', diff: 'none' };
    const input = { type: 'Line', blockList: ['{{period}}', '{{period_value}}', '{{period_unit}}'].map(key => ({
        ...block, ...value, table: 'SYS.SENSOR_' + key, useCustom, values: [value], filter: [],
    })) };
    const original = structuredClone(input);
    expect(resolvePanelStructure(input).blockList[0].table).toBe('SYS.SENSOR_{{period}}');
    const { slots } = exportSeries(input, [], minute);
    expect(slots).toHaveLength(3);
    ['1m', '1', 'min'].forEach((suffix, i) => {
        expect(slots[i].query.sql).toContain('SYS.SENSOR_' + suffix + ' ');
        expect(slots[i].query.sql).toContain('$[metrics][1m]');
    });
    const nested = { type: 'Line', blockList: [{ ...input.blockList[0], table: 'SYS.SENSOR_{{key}}' }] };
    const vars = [variable('{{key}}', '{{period}}')];
    expect(exportSeries(nested, [], minute, vars).slots[0].query.sql).toContain('SYS.SENSOR_{{period}}');
    expect(input).toEqual(original);
});

describe.each([
    ['D * (strHasPrefix(`{{`, "{") ? {{factor}} : 1)', 'value(1) * (strHasPrefix(`{{`, "{") ? 7 : 1)'],
    ['D * (strHasPrefix(`<<TXT\nx `B`\nTXT`, "x") ? {{factor}} : 1)', 'value(1) * (strHasPrefix(`<<TXT\nx `B`\nTXT`, "x") ? 7 : 1)'],
    ['D * (`root\\{{dir}}` == `root\\logs` ? 2025-Q1 : 1)', 'value(1) * (`root\\logs` == `root\\logs` ? 7 : 1)'],
    ['D * (strHasPrefix(`root\\logs`, `root\\`) ? 2025-Q1 : 1)', 'value(1) * (strHasPrefix(`root\\logs`, `root\\`) ? 7 : 1)'],
    ['D + `root\\{{raw}}`', 'value(1) + "root\\\\a`b"'],
])('raw Transform string in %s', (value, expected) => {
    const vars = [variable('{{factor}}', '7'), variable('{{dir}}', 'logs'), variable('{{raw}}', 'a`b'), variable('2025-Q1', '7'), variable('Q1', '1')];
    const panel = { type: 'Line', blockList: ['a', 'b', 'c', 'd'].map(tag => ({
        ...block, tag, tableInfo: [['NAME', 5], ['TIME', 6], ['VALUE', 20]],
    })),
        transformBlockList: [{ id: 'tr', selectedBlockIdxList: [3], value, alias: 'derived', valid: true, isVisible: true }] };
    test('compiles the live query', () => {
        const live = readPanelSeries(panel, [], time, vars, 'live').slots.find(slot => slot.query.trx);
        expect(live?.query.query).toContain("NAME in ('d')");
        expect(live?.query.query).toContain('MAPVALUE(1, ' + expected + ')');
    });
    test('preserves the formula in all exports and leaves the source untouched', () => {
        const original = structuredClone(panel);
        const saved = exportSeries(panel, [], time, vars).slots.find(slot => slot.query.trx);
        expect(saved).toBeDefined();
        for (const format of ['csv', 'json', 'download'] as const) {
            expect(dataScript(saved!, format, time)).toContain('MAPVALUE(1, ' + expected + ')');
        }
        expect(panel).toEqual(original);
    });
});

describe.each([true, false])('Value expressions (expanded %s)', useCustom => {
    const panel = (value: string, aggregator = 'value') => ({
        type: 'Line', blockList: [{ ...block, useCustom, aggregator, value, values: [{ value, aggregator, diff: 'none' }] }],
    });
    describe.each(['value', 'avg', 'sum'])('%s on a typed table', aggregator => {
        const columns = [['TIME', 6], ['VALUE', 20], ['Z-1', 20]];
        const cases = [
            ['COL-NAME', '"Z-1"'], ['{{col}}', '"Z-1"'], ['VALUE-DELTA', 'VALUE-5'],
            ['VALUE - {{period_value}}', 'VALUE - 5'], ['VALUE - {{delta}}', 'VALUE - 5'],
            ['{{period_value}}', '5'], ['VALUE * {{period_value}}', 'VALUE * 5'], ['Z-1', '"Z-1"'],
        ];
        test.each([undefined, [], columns].flatMap((tableInfo, i) => cases.map(([value, sql]) => ({ tableInfo, i, value, sql }))))(
            'column set $i keeps $value in the live query and every export', ({ tableInfo, value, sql }) => {
                const source = panel(value, aggregator).blockList[0];
                const input = { type: 'Line', blockList: [{ ...source, table: 'SYS.SENSOR', customTable: true, ...(tableInfo && { tableInfo }) }] };
                const original = structuredClone(input);
                const vars = [variable('{{delta}}', '5'), variable('COL-NAME', 'Z-1'), variable('{{col}}', 'Z-1'), variable('DELTA', '5')];
                const { slots: [live], panel: copy } = readPanelSeries(input, [], time, vars, 'live');
                const saved = exportSeries(input, [], time, vars).slots[0];
                const expected = aggregator === 'value' ? sql + ' as VALUE' : 'sum(' + sql + ')';
                expect(live.query.sql).toContain(expected);
                expect(saved.query.sql).toBe(live.query.sql);
                for (const format of ['csv', 'json', 'download'] as const) {
                    expect(dataScript(saved, format, time)).toContain('SQL(' + tqlString(live.query.sql) + ')');
                }
                expect(input).toEqual(original);
                expect(Object.keys(copy.blockList[0])).toEqual(Object.keys(input.blockList[0]));
                expect(copy.blockList[0].values[0]).toStrictEqual({ ...source.values[0], value: copy.blockList[0].value });
            }
        );
    });

    test('resolved arithmetic and numerals are expressions unless the table has that exact column', () => {
        for (const value of ['VALUE - 5', 'abs(VALUE)', 'VALUE+5', '-2.5e-2']) {
            const vars = [variable('COL-NAME', value)];
            const input = panel('COL-NAME');
            expect(exportSeries(input, [], time, vars).slots[0].query.sql).toContain(value + ' as VALUE');
            const exact = { ...input, blockList: [{ ...input.blockList[0], tableInfo: [[value, 20]] }] };
            expect(exportSeries(exact, [], time, vars).slots[0].query.sql).toContain('"' + value + '" as VALUE');
        }
    });

    test('an actual column takes priority over a substituted expression', () => {
        const input = panel('VALUE - {{delta}}');
        const series = { ...input, blockList: [{ ...input.blockList[0], tableInfo: [['VALUE - 5', 20]] }] };
        expect(exportSeries(series, [], time, [variable('{{delta}}', '5')]).slots[0].query.sql).toContain('"VALUE - 5" as VALUE');
    });

    test('keeps a whole hyphenated column selected by name and allows a CSV subtraction without spaces', () => {
        const vars = [variable('{{column-name}}', 'Z-1'), variable('DELTA', '5')];
        expect(exportSeries(panel('{{column-name}}'), [], time, vars).slots[0].query.sql).toContain('"Z-1" as VALUE');
        expect(exportSeries(panel('VALUE-DELTA'), [], time, vars).slots[0].query.sql).toContain('VALUE-5 as VALUE');
    });

    test.each(['value', 'avg'])('%s handles time without board variables or column metadata', aggregator => {
        const input = panel('VALUE * {{period_value}}', aggregator);
        const { slots, panel: copy } = exportSeries(input, [], time);
        expect(copy.blockList[0].value).toBe('VALUE * 5');
        expect(copy.blockList[0].values[0].value).toBe('VALUE * 5');
        expect(slots[0].query.sql).toContain('VALUE * 5');
        expect(slots[0].query.sql).not.toContain('"VALUE * 5"');
        expect(input).toEqual(panel('VALUE * {{period_value}}', aggregator));
    });

    test('resolves source tokens once, never replacing a CSV key inside a column name', () => {
        const input = panel('VALUE * {{factor}} + {{period_value}}');
        const vars = [variable('A', 'BAD'), variable('{{factor}}', '{{period_value}}')];
        expect(exportSeries(input, [], time, vars).slots[0].query.sql).toContain('VALUE * {{period_value}} + 5');
        expect(exportSeries(panel('VALUE * 5'), [], time).slots[0].query.sql).not.toContain('"VALUE * 5"');
        expect(exportSeries(panel('Z-1'), [], time).slots[0].query.sql).toContain('"Z-1"');
    });
});

test('two identical expansions retain different meanings after an empty row is skipped', () => {
    const values = ['', 'COL-NAME', 'Z-DELTA'].map(value => ({ value, aggregator: 'value', alias: '' }));
    const input = { type: 'Line', blockList: [{ ...block, useCustom: true, values }] };
    const original = structuredClone(input);
    const { slots, panel } = exportSeries(input, [], time, [variable('COL-NAME', 'Z-1'), variable('DELTA', '1')]);
    expect(slots[0].query.sql).toContain('"Z-1" as VALUE');
    expect(slots[0].query.sql).toContain('Z-1 as VALUE2');
    expect(panel.blockList[0].values).toEqual(values.map((item, i) => ({ ...item, value: i ? 'Z-1' : '' })));
    expect(input).toEqual(original);
});

describe('distance filter selection', () => {
    const source = { ...block, time: 'OD', useCustom: true, name: 'NAME', tableInfo: [['NAME', 5], ['VALUE', 5], ['READING', 20], ['OD', 20, 0, 1, 0x01000000]] };
    const typed = (typingValue: string) => ({ useTyping: true, typingValue });
    const pick = (filter: object[], variables: ReturnType<typeof variable>[]) => {
        const original = structuredClone(filter);
        const result = boardDistanceSource({ variables }, { ...source, filter })!;
        expect(filter).toEqual(original);
        return blockTimeSource(result.block, result.keys);
    };
    const tag = { useFilter: true, column: 'NAME', operator: '=', value: 'A' };
    test.each([
        ['NAME = "O""Neil"', "NAME = 'O''Neil'", "O'Neil"],
        [`NAME = 'O""Neil'`, "NAME = 'O''Neil'", "O'Neil"],
        ['VALUE = "a""b"', "VALUE = 'a''b'", 'A'],
        ['VALUE = "{{v}}"', 'VALUE = ' + sqlString('x""y'), 'A'],
        ['VALUE LIKE "prefix" || "%"', "VALUE LIKE 'prefix' || '%'", 'A'],
        ['VALUE = LOWER("IDLE")', "VALUE = LOWER('IDLE')", 'A'],
        ['VALUE = CONCAT("a","b")', "VALUE = CONCAT('a','b')", 'A'],
        ['NAME = ("A")', "NAME = ('A')", 'A'],
        ['NAME = (("A"))', "NAME = (('A'))", 'A'],
        ['NAME IN (("A"))', "NAME IN (('A'))", 'A'],
        ['VALUE REGEXP "{{kind}}"', "VALUE REGEXP 'idle'", 'A'],
        ['VALUE = ("{{kind}}")', "VALUE = ('idle')", 'A'],
        ['VALUE BETWEEN "{{kind}}" AND "zz"', "VALUE BETWEEN 'idle' AND 'zz'", 'A'],
        ['VALUE IN ("{{kind}}", "NAME")', "VALUE IN ('idle', 'NAME')", 'A'],
        ['"NAME" = "{{tag}}"', `"NAME" = '5'`, '5'],
        ['("NAME" = "{{tag}}")', `("NAME" = '5')`, '5'],
        [`NAME = 'A' AND "VALUE" = 'B'`, `NAME = 'A' AND "VALUE" = 'B'`, 'A'],
        ['VALUE = "5 OR 1=1"', "VALUE = '5 OR 1=1'", 'A'],
    ])('chart and distance read the same typed filter %s', (input, expected, name) => {
        const vars = input.includes('{{') ? [variable('{{v}}', 'x""y'), variable('{{kind}}', 'idle'), variable('{{tag}}', '5')] : [];
        const matcher = variableMatcher(vars.map(({ key, use }) => ({ key, value: use.value })));
        const row = typed(input);
        expect(GetFilterWhere([row], true, source, matcher)).toBe(expected);
        expect(matcher.sql(normalizeTypedFilterSql(input))).toBe(expected);
        const result = pick(input.startsWith('VALUE') ? [row, tag] : [row], vars);
        expect(result?.names).toBe(name);
        expect(result?.block.filter[0].typingValue).toBe(expected);
    });
    test.each([
        ["{{O'Brien}}", "VALUE = '{{O'Brien}}'", "VALUE = '5'"],
        ['{{a--b}}', 'READING > {{a--b}}', 'READING > 5'],
        ['{{a/*b*/c}}', 'READING > {{a/*b*/c}}', 'READING > 5'],
        ['{{a"b}}', 'VALUE = LOWER("{{a"b}}")', "VALUE = LOWER('5')"],
    ])('keeps the whole registered key %s in live, exported and distance SQL', (key, input, expected) => {
        const vars = [variable(key, '5')];
        const filter = [tag, typed(input)];
        const panel = { type: 'Line', blockList: [{ ...source, filter, values: [{ value: 'READING', aggregator: 'value' }] }] };
        expect(GetFilterWhere([typed(input)], true, source, variableMatcher([{ key, value: '5' }]))).toBe(expected);
        expect(exportSeries(panel, [], time, vars).slots[0].query.sql).toContain(expected);
        const result = pick(filter, vars);
        expect(result?.names).toBe('A');
        expect(result?.block.filter[1].typingValue).toBe(expected);
    });
    test('classifies quoted names by position before selecting the numeric or string matcher', () => {
        const vars = [variable('{{kind}}', 'idle')];
        const filter = [tag, typed('VALUE IN ("{{kind}}", "NAME")')];
        const result = pick(filter, vars);
        expect(result?.names).toBe('A');
        expect(result?.block.filter[1].typingValue).toBe("VALUE IN ('idle', 'NAME')");
        expect(pick([typed('"NAME" = "{{kind}}"')], vars)).toBeUndefined();
        expect(pick([typed('"NAME" = "{{kind}}"')], [variable('{{kind}}', '5')])?.names).toBe('5');
        expect(pick([tag, typed('VALUE = "5 OR 1=1"')], vars)?.block.filter[1].typingValue).toBe("VALUE = '5 OR 1=1'");
        expect(pick([tag, typed('VALUE = 5 OR 1=1')], vars)).toBeUndefined();
    });
    test('decodes a legacy apostrophe only in the source and preserves selected double quotes', () => {
        const value = 'a""b';
        const filter = [tag, typed(`VALUE IN ('O""Neil', "{{kind}}")`)];
        const vars = [variable('{{kind}}', value)];
        const sql = "VALUE IN ('O''Neil', " + sqlString(value) + ')';
        expect(pick(filter, vars)?.block.filter[1].typingValue).toBe(sql);
        const panel = { type: 'Line', blockList: [{ ...source, filter, values: [{ value: 'READING', aggregator: 'value' }] }] };
        expect(exportSeries(panel, [], time, vars).slots[0].query.sql).toContain(sql);
    });
    test('full SQL keeps double-quoted column identifiers', () => {
        const text = 'SELECT * FROM SENSOR WHERE "VALUE" > {{limit}}';
        const panel = { type: 'Line', blockList: [{ ...source, customFullTyping: { use: true, text } }] };
        expect(exportSeries(panel, [], time, [variable('{{limit}}', '5')]).slots[0].query.sql).toContain('"VALUE" > 5');
    });
    test('an explicit editor block must resolve to a numeric axis, even on a board with another distance panel', () => {
        const draft = { ...source, time: '{{axis}}', timeType: 20, timeBaseTime: true, tableInfo: [...source.tableInfo, ['RECORDED', 6]] };
        const board = (axis: string) => ({ variables: [variable('{{axis}}', axis)], panels: [{ type: 'Line', blockList: [source] }] });
        expect(boardDistanceSource(board('RECORDED'), draft)).toBeUndefined();
        expect(boardDistanceSource(board('OD'), { ...draft, timeType: 6, timeBaseTime: false })?.block.time).toBe('OD');
        expect(boardDistanceSource(board('OD'), { ...draft, customFullTyping: { use: true } })).toBeUndefined();
        expect(draft.time).toBe('{{axis}}');
    });
    test.each(['idle', "O'Brien", "O' OR 1=1 --", 'AND', 'a\\b', 'a$&b'])('quotes a selected string exactly once (%s)', value => {
        const vars = [variable('{{kind}}', value)];
        const form = pick([tag, { ...tag, column: 'VALUE', value: '{{kind}}' }], vars);
        expect(form?.names).toBe('A');
        expect(form?.block.filter[1].value).toBe(value);
        const row = pick([typed("VALUE = '{{kind}}' AND NAME = 'A'")], vars);
        expect(row?.names).toBe('A');
        expect(row?.block.filter[0].typingValue).toBe("VALUE = " + sqlString(value) + " AND NAME = 'A'");
        const double = pick([typed(`NAME = 'A' AND VALUE IN ("{{kind}}")`)], vars);
        expect(double?.names).toBe('A');
        expect(double?.block.filter[0].typingValue).toBe(`NAME = 'A' AND VALUE IN (${sqlString(value)})`);
    });
    test('only a numeric selection may enter a tag predicate or unquoted SQL', () => {
        for (const value of ['', 'A', '5 OR 1=1', '{{other}}']) {
            const vars = [variable('{{tag}}', value)];
            expect(pick([typed("NAME = '{{tag}}'")], vars)).toBeUndefined();
            expect(pick([typed('NAME = "{{tag}}"')], vars)).toBeUndefined();
            expect(pick([typed(`("NAME" IN ('{{tag}}')) AND VALUE = 'idle'`)], vars)).toBeUndefined();
            expect(pick([tag, typed('READING > {{tag}}')], vars)).toBeUndefined();
            expect(pick([tag, { ...tag, column: 'READING', value: '{{tag}}' }], vars)).toBeUndefined();
        }
        expect(pick([typed("NAME = '{{tag}}'")], [variable('{{tag}}', '5')])?.names).toBe('5');
        for (const value of ['', '{{unknown}}', '{{other}}', 'CSV_KEY', 'pre CSV_KEY post']) {
            const vars = [variable('{{kind}}', value), variable('{{other}}', 'idle'), variable('CSV_KEY', 'idle')];
            expect(pick([tag, typed("VALUE = '{{kind}}'")], vars)).toBeUndefined();
            expect(pick([tag, typed('VALUE = "{{kind}}"')], vars)).toBeUndefined();
            expect(pick([tag, typed('{{kind}}')], vars)).toBeUndefined();
            expect(pick([tag, { ...tag, column: 'VALUE', value: '{{kind}}' }], vars)).toBeUndefined();
        }
    });
    test('a partial CSV key stays literal in form and typed distance filters', () => {
        const value = 'pre_CSV_KEY_post';
        const vars = [variable('{{kind}}', value), variable('CSV_KEY', 'idle')];
        expect(pick([tag, typed('{{kind}}')], vars)).toBeUndefined();
        for (const row of [typed("VALUE = '{{kind}}'"), typed('VALUE = "{{kind}}"'), { ...tag, column: 'VALUE', value: '{{kind}}' }]) {
            const filter = [tag, row];
            expect(pick(filter, vars)?.names).toBe('A');
            const panel = { type: 'Line', blockList: [{ ...source, filter, values: [{ value: 'READING', aggregator: 'value' }] }] };
            expect(exportSeries(panel, [], time, vars).slots[0].query.sql).toContain("VALUE = 'pre_CSV_KEY_post'");
        }
    });
    test.each(['5', '-5', '.5', '0', '1e-3'])('resolves quoted text and numeric %s in one row and keeps the board clock independent', value => {
        const vars = [variable('{{kind}}', 'idle'), variable('{{limit}}', value)];
        const filter = [typed("(READING > {{limit}} AND NAME = 'A') AND VALUE = '{{kind}}'")];
        expect(pick(filter, vars)?.names).toBe('A');
        expect(blockTimeSource({ ...source, time: 'TIME', filter }, vars.map(entry => entry.key))).toBeUndefined();
    });
});

test.each(['axis', 'item'])('Adv scatter %s tooltip uses the original X block, including hidden blocks and fallback', trigger => {
    const vars = [variable('{{tag}}', "O'Brien"), variable('{{unit}}', 'rpm')];
    for (const index of [1, 2, undefined]) {
        const input = { ...DefaultChartOption, type: 'Adv scatter',
            blockList: [block, { ...block, tag: '{{tag}}', isVisible: false }],
            transformBlockList: [{ id: 'tr', selectedBlockIdxList: [0], value: 'A', alias: 'derived', valid: true, isVisible: true }],
            xAxisOptions: [{ ...DefaultChartOption.xAxisOptions[0], useBlockList: index === undefined ? [] : [index] }],
            commonOptions: { ...DefaultChartOption.commonOptions, tooltipTrigger: trigger, tooltipUnit: { suffix: '{{unit}}' } },
        };
        const { panel, slots } = exportSeries(input, [], time, vars);
        const { aliases } = projectSeries(slots.filter(slot => slot.visible));
        expect(aliases.map(item => item.name)).toEqual(['other(avg)', 'derived']);
        const options = DashboardChartOptionParser(panel, aliases, { startTime: time.start, endTime: time.end });
        const { tooltip } = new Function('return ' + decodeFormatterFunction(JSON.stringify(options)))();
        const point = { data: [2, 3], axisValue: 2, seriesIndex: 0, seriesName: 'other(avg)' };
        const html = tooltip.formatter(trigger === 'axis' ? [point] : point);
        expect(html.split('</tr>')[0]).toContain(index === 1 ? "O'Brien(avg)" : 'other(avg)');
        expect(html).toContain('rpm');
        expect(html).not.toContain('{{');
    }
});

test.each(['Gauge', 'Liquid fill', 'Text'])('%s resolves both legacy and current units once', type => {
    for (const unit of ['{{unit}}', { suffix: '{{unit}}', sourceScale: 1000 }]) {
        const input = { type, blockList: [block], chartOptions: { unit, color: DefaultTextchartOpntion.color }, commonOptions: { tooltipUnit: unit } };
        const original = JSON.stringify(input);
        const { panel, slots } = exportSeries(input, [], time, [variable('{{unit}}', '{{period}}')]);
        const expected = typeof unit === 'string' ? '{{period}}' : { ...unit, suffix: '{{period}}' };
        expect(panel.chartOptions.unit).toEqual(expected);
        expect(panel.commonOptions.tooltipUnit).toEqual(expected);
        const version = typeof unit === 'string' ? '1.0.0' : '1.0.1';
        const script = DashboardChartCodeParser(panel.chartOptions, chartTypeConverter(type), projectSeries(slots).queries, version, true);
        expect(script).toContain('{{period}}');
        expect(script).not.toContain('{{unit}}');
        expect(JSON.stringify(input)).toBe(original);
    }
});

test('changing the selected live column from OD to TIME switches the SQL scale despite a saved distance flag', () => {
    const input = { type: 'Line', blockList: [{ ...block, aggregator: 'value', time: '{{axis}}', timeBaseTime: true, timeType: 20,
        tableInfo: [['TIME', 6], ['OD', 20, 0, 1, 0x01000000]] }] };
    const sql = (axis: string) => exportSeries(input, [], time, [variable('{{axis}}', axis)]).slots[0].query.sql;
    expect(sql('OD')).toContain('OD BETWEEN 1000 AND 2000');
    expect(sql('TIME')).toContain('TIME BETWEEN 1000000000 AND 2000000000');
    expect(input.blockList[0].time).toBe('{{axis}}');
});

test('axis labels and mark lines resolve text while leaving thresholds, colors, code and the source alone', () => {
    const axis = { useBlockList: [0], label: { title: '{{unit}}', unit: '{{unit}}' }, unit: { suffix: '{{unit}}' }, thresholds: [{ value: 10, color: '{{unit}}' }] };
    const markLine = { label: { formatter: '{b} {{unit}}' }, data: [{ name: 'at {{period}}', xAxis: 9, lineStyle: { color: '{{unit}}' } }] };
    const input = { ...DefaultChartOption, blockList: [{ ...block, timeType: 20, timeBaseTime: true, time: 'OD' }],
        chartOptions: { markLine, code: '{{unit}}' }, xAxisOptions: [{ ...axis, name: 'X {{unit}}' }], yAxisOptions: [axis, axis] };
    const original = JSON.stringify(input);
    const { panel, slots } = exportSeries(input, [], time, [variable('{{unit}}', 'a$&b')]);
    expect(panel.xAxisOptions[0].name).toBe('X a$&b');
    for (const item of [...panel.yAxisOptions, ...panel.xAxisOptions]) {
        expect(item.label.unit).toBe('a$&b');
        expect(item.unit.suffix).toBe('a$&b');
        expect(item.thresholds).toEqual(axis.thresholds);
    }
    expect(panel.yAxisOptions.map((item: any) => item.label.title)).toEqual(['a$&b', 'a$&b']);
    expect(panel.chartOptions.code).toBe('{{unit}}');
    expect(panel.chartOptions.markLine.data[0]).toEqual({ ...markLine.data[0], name: 'at 5s' });
    const options = DashboardChartOptionParser(panel, projectSeries(slots).aliases, { startTime: time.start, endTime: time.end });
    expect(options.series[0].markLine.label.formatter).toBe('{b} a$&b');
    expect(JSON.stringify(input)).toBe(original);
});
