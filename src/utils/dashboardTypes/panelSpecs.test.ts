import {
    ALLOWED_TRX_CHART_TYPE, AXIS_CHART_TYPES, BLOCK_CHART_TYPES, ChartTypeList, PANEL_SPECS,
    STORED_PANEL_TYPES, TAG_INDEPENDENT_PANEL_TYPES, canExportChart, createWidth, familyOf, resolveBlockRule,
} from './panelSpecs';
import { CombineTableUser, SqlResDataType, getChartSeriesName } from './sqlTypes';
import { DEFAULT_VARIABLE_LIST } from './defaultVariables';
import * as legacy from '@/components/dashboard/variable/defaultVariables';

const blocks = ['Line', 'Bar', 'Scatter', 'Adv scatter', 'Gauge', 'Pie', 'Liquid fill', 'Text', 'Geomap'];
test('the persisted types, repair sets and both picker orders stay independent', () => {
    expect(STORED_PANEL_TYPES).toEqual([...blocks, 'Tql chart', 'Extension']);
    expect([...BLOCK_CHART_TYPES]).toEqual(blocks);
    expect([...AXIS_CHART_TYPES]).toEqual(blocks);
    expect(ChartTypeList.map(item => item.key)).toEqual([...blocks, 'Tql chart']);
    expect(ChartTypeList.map(item => item.value)).toEqual(['line', 'bar', 'scatter', 'advScatter', 'gauge', 'pie', 'liquidFill', 'text', 'geomap', 'tql']);
    expect(ALLOWED_TRX_CHART_TYPE).toEqual(['line', 'bar', 'scatter', 'pie', 'advScatter', 'liquidFill', 'gauge', 'text']);
    expect(TAG_INDEPENDENT_PANEL_TYPES).toEqual(['Tql chart']);
    expect(STORED_PANEL_TYPES.filter(canExportChart)).toEqual(blocks.slice(0, 7));
    expect(canExportChart('unknown')).toBe(false);
    expect(familyOf('constructor')).toBeUndefined();
    expect(STORED_PANEL_TYPES.map(familyOf)).toEqual([...Array(7).fill('series'), 'text', 'geomap', 'tql', 'extension']);
});

test('creation widths preserve polar Bar, the legacy Tql alias and opaque extensions', () => {
    expect(STORED_PANEL_TYPES.map(key => createWidth(key))).toEqual([17, 17, 17, 17, 7, 7, 7, 17, 17, 17, undefined]);
    expect(createWidth('Bar', true)).toBe(7);
    expect(createWidth('Tql')).toBe(7);
    expect(ChartTypeList.filter(item => SqlResDataType(item.value) === 'NAME_VALUE').map(item => item.key)).toEqual(['Gauge', 'Pie', 'Liquid fill']);
});

test('editor block rules keep the special aggregation and color policies separate from file repair', () => {
    expect(resolveBlockRule(PANEL_SPECS.Pie, { table: 'stat' })).toMatchObject({ fallback: 'sum', statView: true });
    expect(resolveBlockRule(PANEL_SPECS.Pie, { table: 'tag' }).fallback).toBe('last');
    expect(resolveBlockRule(PANEL_SPECS.Geomap, { table: 'other' }).fallback).toBe('value');
    expect(resolveBlockRule(PANEL_SPECS.Text, { table: 'tag' }).colorEnabled).toBe(false);
    const x = resolveBlockRule(PANEL_SPECS['Adv scatter'], { table: 'tag', isX: true });
    expect(x.allowed).not.toContain('value');
    expect(x).toMatchObject({ fallback: 'avg', colorEnabled: false, fullTyping: false });
    expect(resolveBlockRule(PANEL_SPECS.Line, { table: 'tag' })).toMatchObject({ fallback: 'count', fullTyping: true });
});

test('legacy defaults share identity, while variables, custom tables and explicit owners keep their spelling', () => {
    expect(DEFAULT_VARIABLE_LIST).toBe(legacy.DEFAULT_VARIABLE_LIST);
    expect(CombineTableUser('T')).toBe('SYS.T');
    expect(CombineTableUser('T', true)).toBe('T');
    expect(CombineTableUser('{{table}}')).toBe('{{table}}');
    expect(CombineTableUser('db.user.T')).toBe('db.user.T');
    expect(getChartSeriesName({ alias: '', table: 'T', column: 'value', aggregator: 'avg' })).toBe('T_value(avg)');
});

test.each(Object.entries(PANEL_SPECS))('%s always repairs to an allowed aggregator', (_type, spec) => {
    for (const table of ['stat', 'tag', 'other'] as const) {
        for (const isX of [true, false]) {
            const rule = resolveBlockRule(spec, { table, isX });
            expect(rule.allowed).toContain(rule.fallback);
        }
    }
});
