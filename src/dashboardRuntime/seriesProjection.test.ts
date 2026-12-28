import { parseDashboardSeries } from '@/utils/DashboardQueryParser';
import { DefaultTagTableOption } from '@/utils/eChartHelper';
import { dataKind } from '@/utils/dashboardTypes/panelSpecs';
import { replaceVariablesInTql } from '@/utils/TqlVariableReplacer';
import { exportSeries, dataScript } from '@/utils/dashboardExport';
import { projectSeries } from '@/utils/dashboardTypes/seriesSlot';
import { DashboardChartOptionParser } from '@/utils/DashboardChartOptionParser';
import { DefaultChartOption } from '@/utils/eChartHelper';
import { panelSeries, visible } from '@/components/dashboard/panelTypes/chartPipeline/project';
import { sqlString, tqlString } from '@/utils/queryText';
import { decodeFormatterFunction } from '@/utils/dashboardUtil';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';

const blocks = ['A', 'B'].map((alias, index) => ({ ...DefaultTagTableOption, alias, table: 'SENSOR', time: 'TIME', tag: alias, isVisible: index !== 0 }));
const transforms = [4, 1].map((idx, i) => ({ id: String(i), alias: 'T' + i, value: i ? 'B + {{B}}' : 'E', valid: true, selectedBlockIdxList: [idx], isVisible: true, color: 'gold' }));
const time = { start: 1000, end: 2000, interval: { IntervalType: 'sec', IntervalValue: 1 } };
const vars = [{ key: '{{B}}', use: { value: '2' } }] as any;
it.each(['pie', 'gauge', 'liquidFill', 'line', 'text', 'advScatter'])('keeps %s queries and aliases paired without changing the board', type => {
    const original = JSON.stringify({ blocks, transforms });
    const { slots } = parseDashboardSeries(type, dataKind(type), blocks, transforms, [], [], time);
    expect(slots.map(slot => slot.alias.name)).toEqual(['A', 'B', 'T1']);
    expect(slots).toHaveLength(3);
    const col = dataKind(type) === 'NAME_VALUE' ? 0 : type === 'advScatter' ? 2 : 1;
    expect(replaceVariablesInTql(slots[2].query.query, vars, time)).toContain('value(' + col + ') + 2');
    expect(JSON.stringify({ blocks, transforms })).toBe(original);
});

it.each(['Pie', 'Gauge', 'Liquid fill'])('keeps the %s CSV chooser complete and the direct CSV visible only', type => {
    const { slots } = exportSeries({ type, blockList: blocks, transformBlockList: transforms }, [], time, vars);
    expect(slots.map(slot => slot.alias.name)).toEqual(['A', 'B', 'T1']);
    const visible = slots.filter(slot => slot.visible);
    expect(projectSeries(visible).aliases.map(alias => [alias.name, alias.sourceIndex])).toEqual([['B', 1], ['T1', 101]]);
    const csv = visible.map(slot => dataScript(slot, 'download', time));
    for (const script of csv) {
        expect(script).toContain("'NAME'");
        expect(script).toContain("'VALUE'");
        expect(script).not.toContain('round(value');
    }
    expect(csv[1]).toContain('$.yield($.values[0].value)');
    expect(csv[1]).toContain('value(0) + 2');
});

it('keeps the original secondary-axis assignments while compacting bar series and omitting public barMaxWidth', () => {
    const panel = { ...DefaultChartOption, type: 'Bar', blockList: blocks, transformBlockList: transforms,
        yAxisOptions: [{ ...DefaultChartOption.yAxisOptions[0] }, { ...DefaultChartOption.yAxisOptions[0], useBlockList: [1, 101] }] };
    const { slots } = exportSeries(panel, [], time);
    const { aliases } = projectSeries(slots.filter(slot => slot.visible));
    const range = { startTime: time.start, endTime: time.end };
    const editor = DashboardChartOptionParser(panel, aliases, range);
    const shared = DashboardChartOptionParser(panel, aliases, range, {});
    expect(editor.series.map((s: any) => [s.name, s.yAxisIndex, s.barMaxWidth])).toEqual([['B', 1, 50], ['T1', 1, 50]]);
    expect(shared.series).toHaveLength(2);
    for (const series of shared.series) expect(series).not.toHaveProperty('barMaxWidth');
});

const seriesBlock = { ...blocks[1], name: 'NAME', tableInfo: [['NAME', 5], ['TIME', 6], ['VALUE', 20]], value: 'VALUE', tag: '{{long_variable}}', alias: '{{long_variable}}', aggregator: 'value', diff: 'none' };
const variable = (value: string, key = '{{long_variable}}') => ({ key, use: { value } } as any);
const outputs = ['live', 'chart', 'json', 'csv', 'download'] as const;
function outputFor(output: typeof outputs[number], panel: any, variables: any[], range = time) {
    const original = JSON.stringify({ panel, variables });
    const result = output === 'live' ? panelSeries(panel, [], range, 'p', visible, variables) : exportSeries(panel, [], range, variables);
    const slot = result.slots[result.slots.length - 1];
    const text = output === 'live' || output === 'chart'
        ? DashboardChartCodeParser({}, 'line', [slot.query], '1.0.1', output === 'chart', 'p', [])
        : dataScript(slot, output, range);
    expect(JSON.stringify({ panel, variables })).toBe(original);
    return { text, slot, result };
}
describe.each(outputs)('%s compiles source text once', output => {
    test('uses the interval for table and JSON names without rescanning selected text', () => {
        const minute = { ...time, interval: { IntervalType: 'min', IntervalValue: 1 } };
        const panel = (key: string) => ({ type: 'Line', blockList: [{
            ...seriesBlock, table: 'SYS.SENSOR_' + key, tag: 'A', jsonKey: 'metrics.' + key,
        }] });
        const { text } = outputFor(output, panel('{{period}}'), [], minute);
        expect(text).toContain('SYS.SENSOR_1m');
        expect(text).toContain('$[metrics][1m]');
        const literal = outputFor(output, panel('{{key}}'), [variable('{{period}}', '{{key}}')], minute);
        expect(literal.text).toContain('SYS.SENSOR_{{period}}');
        expect(literal.text).toContain('$[metrics][{{period}}]');
    });
    test.each(['', "O'Brien", 'tail\\', 'a""b', '$&', "$\u0027", '$1', '$$', '{{to_ms}}', 'Room "B" $&', 'a,b', 'a\nb', 'a`b'])('preserves %j', value => {
        const { slot, text } = outputFor(output, { type: 'Line', blockList: [seriesBlock] }, [variable(value)]);
        expect(slot.query.sql).toContain('NAME in (' + sqlString(value) + ')');
        const sql = 'SQL(' + tqlString(slot.query.sql) + ')';
        expect(text).toContain(output === 'live' || output === 'chart' ? JSON.stringify(sql).slice(1, -1) : sql);
    });
    test('retains empty tag without column metadata', () => {
        const { slot } = outputFor(output, { type: 'Line', blockList: [{ ...seriesBlock, tableInfo: undefined }] }, [variable('')]);
        expect(slot.query.sql).toContain("NAME in ('')");
    });
    test.each(['A', 'B'])('does not convert inserted %s or rewrite generated value references', value => {
        const panel = { type: 'Line', blockList: [{ ...seriesBlock, math: 'value * RATE' }],
            transformBlockList: [{ ...transforms[1], value: "A + ('{{x}}' == 'north' ? RATE : 0)", selectedBlockIdxList: [0] }] };
        const { slot } = outputFor(output, panel, [variable(value, '{{x}}'), variable('X', 'value'), variable('3', 'RATE')]);
        expect(slot.query.sql).toContain('value(1) * 3');
        expect(slot.query.sql).toContain("value(1) + ('" + value + "' == 'north' ? 3 : 0)");
    });
});
describe.each(['Line', 'Pie', 'Adv scatter'])('%s nested requests', type => {
    test.each(['chart', 'json', 'csv', 'download'] as const)('never reads login data or edits nested markers during %s', output => {
        const markers = '${TOKEN}-${DO}-${BODY}-${REQUEST}';
        const get = jest.spyOn(Storage.prototype, 'getItem').mockReturnValue('fake-session-value');
        try {
            const panel = { type, blockList: [{ ...seriesBlock, tag: 'A' }, { ...seriesBlock, tag: markers }],
                xAxisOptions: [{ useBlockList: [1] }], transformBlockList: [{ ...transforms[1], value: 'A+B', selectedBlockIdxList: [0, 1] }] };
            const { text, result } = outputFor(output, panel, []);
            expect(text + result.injection).toContain(markers);
            expect(text + result.injection).not.toContain('fake-session-value');
            expect(get).not.toHaveBeenCalledWith('accessToken');
        } finally { get.mockRestore(); }
    });
});
test.each([undefined, '\t'])('title is text and only formatter fields become functions (%#)', spacing => {
    const panel = { ...DefaultChartOption, type: 'Line', blockList: [seriesBlock],
        commonOptions: { ...DefaultChartOption.commonOptions, isInsideTitle: true, title: '$gridTop$', gridTop: 50 } };
    const opts = DashboardChartOptionParser(panel, [], { startTime: 1, endTime: 2 });
    expect(opts.title.text).toBe('$gridTop$');
    expect(Number(opts.grid.top)).toBe(50);
    const fn = 'function (params) {return params;}';
    const decode = decodeFormatterFunction(JSON.stringify({ title: { text: fn }, tooltip: { formatter: fn }, axis: { formatter: '{value}' } }, null, spacing));
    const decoded = new Function('return ' + decode)();
    expect(decoded.title.text).toBe(fn);
    expect(decoded.tooltip.formatter(42)).toBe(42);
    expect(decoded.axis.formatter).toBe('{value}');
});

test.each(["O'Brien", 'tail\\', 'a""b', '{{to_ms}}', "a'b\\"])('direct SQL and typed filters quote %j once and skip comments', value => {
    const sql = `-- don't '{{x}}'
SELECT "a'b", "{{col}}" FROM {{tbl}} /* '{{x}}' */ WHERE ID='It''s X_{{x}}'`;
    const vars = [variable(value, '{{x}}'), variable('A"B', '{{col}}'), variable('Z-1', '{{tbl}}')];
    const panel = { type: 'Line', blockList: [{ ...seriesBlock, customFullTyping: { use: true, text: sql } },
        { ...seriesBlock, useCustom: true, values: [seriesBlock], filter: [{ useTyping: true, typingValue: 'DEVICE = "X_{{x}}" /* {{x}} */' }] }] };
    const { slots } = exportSeries(panel, [], time, vars);
    expect(slots[0].query.sql).toBe(`-- don't '{{x}}'
SELECT "a'b", "A""B" FROM "Z-1" /* '{{x}}' */ WHERE ID=${sqlString("It's X_" + value)}`);
    expect(slots[1].query.sql).toContain('DEVICE = ' + sqlString('X_' + value) + ' /* {{x}} */');
});

test('quoted identifiers in typed filters stay identifiers, including embedded quotes', () => {
    const panel = { type: 'Line', blockList: [{ ...seriesBlock, useCustom: true, values: [seriesBlock],
        filter: [{ useTyping: true, typingValue: `"{{col}}" = 'X_{{x}}' AND "a'b" = 1 -- '{{x}}'` }] }] };
    const { slots } = exportSeries(panel, [], time, [variable('A"B', '{{col}}'), variable("O'Brien", '{{x}}')]);
    expect(slots[0].query.sql).toContain(`"A""B" = 'X_O''Brien' AND "a'b" = 1 -- '{{x}}'`);
});

test.each(outputs)('%s resolves structural names before column lookup without replacing letters within SQL names', output => {
    const panel = { type: 'Line', blockList: [{ ...seriesBlock, table: '{{tbl}}', value: 'JSON_DATA', name: 'NAME',
        jsonKey: '{{path}}', useCustom: true, tableInfo: [['NAME', 5], ['JSON_DATA', 61]],
        values: [{ ...seriesBlock, value: 'JSON_DATA', jsonKey: '{{path}}' }],
        filter: [{ useFilter: true, column: '{{col}}', operator: 'in', value: '{{x}}' }] }] };
    const { slot } = outputFor(output, panel, [variable('X', 'A'), variable('Z-1', '{{tbl}}'), variable('NAME', '{{col}}'),
        variable('a.b', '{{path}}'), variable("O'Brien", '{{x}}')]);
    expect(slot.query.sql).toContain('SYS."Z-1"');
    expect(slot.query.sql).toContain("NAME in ('O''Brien')");
    expect(slot.query.sql).toContain("JSON_DATA");
    expect(slot.query.sql).toContain('$[a][b]');
});

test('ordinary DATA exports keep the raw SQL and omit display-only math', () => {
    const panel = { type: 'Line', blockList: [{ ...seriesBlock, math: 'value * {{period_value}}' }] };
    const { slots: [slot] } = exportSeries(panel, [], time, [variable('north')]);
    expect(slot.query.query).toContain('value(1) * 1');
    for (const output of ['json', 'csv', 'download'] as const) {
        const text = dataScript(slot, output, time);
        expect(text).toContain('SQL(' + tqlString(slot.query.sql) + ')');
        expect(text).not.toContain('value(1) * 1)');
    }
});
