import { act, render, screen } from '@testing-library/react';
import { DefaultTagTableOption } from '@/utils/eChartHelper';
import { ChartThemeBackgroundColor } from '@/utils/constants';
import { usePanelRollup } from '@/dashboardRuntime/boardStartup';
import RuntimePanel from '../panels/RuntimePanel';
import { GeomapPanelBody } from './GeomapPanelBody';
import { SeriesPanelBody } from './SeriesPanelBody';
import { TextPanelBody } from './TextPanelBody';
import { TqlPanelBody } from './TqlPanelBody';
import PanelQueryController from './chartPipeline/PanelQueryController';
import { panelSeries } from './chartPipeline/project';
import { useChartRefresh } from './chartPipeline/useChartRefresh';

jest.mock('./chartPipeline/PanelQueryController', () => jest.fn(() => null));
const controller = jest.mocked(PanelQueryController);
const props = () => controller.mock.lastCall![0];
const time = { start: 1000, end: 2000, interval: { IntervalType: 'sec', IntervalValue: 1 } };
const blockList = ['A', 'B'].map(alias => ({ ...DefaultTagTableOption, table: 'SENSOR', time: 'TIME', tag: alias, alias, isVisible: true }));
const transformBlockList = [{ alias: 'T1', value: 'A + 1', valid: true, selectedBlockIdxList: [0], isVisible: true }];
const series = (type: string, chartOptions = {}) => panelSeries({ type, chartOptions, blockList, transformBlockList }, [], time, 'p', props().project);

afterEach(() => {
    controller.mockReset();
    jest.useRealTimers();
});

test.each([
    { label: [], spark: [1], expected: [null, 'B'] },
    { label: [1], spark: [], expected: ['B', null] },
    { label: [], spark: [], expected: [null, null] },
    { label: [0], spark: [100], expected: ['A', 'T1'] },
    { label: 0, spark: 1, expected: ['A', 'B'] },
    { label: '0', spark: '', expected: ['A', null] },
    { label: null, spark: ['bad'], expected: [null, null] },
])('Text resolves separate label $label and spark $spark selections', ({ label, spark, expected }) => {
    render(<TextPanelBody />);
    const { queries } = series('Text', { textSeries: label, chartSeries: spark });
    expect(queries.map(query => query.isFakePlaceholder ? null : query.alias)).toEqual(expected);
    if (expected[0]) expect(queries[0].dataType).toBe('NAME_VALUE');
    if (expected[1]) expect(queries[1].dataType).toBe('TIME_VALUE');
});

test('Series keeps hidden inputs available to a visible transform and preserves original indices', () => {
    render(<SeriesPanelBody />);
    const panel = { type: 'Line', blockList: [{ ...blockList[0], isVisible: false }, blockList[1]], transformBlockList };
    const { aliases, queries } = panelSeries(panel, [], time, 'p', props().project);
    expect(aliases.map(item => [item.name, item.sourceIndex])).toEqual([['B', 1], ['T1', 100]]);
    expect(queries[1].query).toContain('value(1) + 1');
    expect(queries[1].query).toContain('SENSOR');
});

test('Geomap keeps coordinates and marker settings paired with the visible original slot', () => {
    render(<GeomapPanelBody zoomRevision={1} />);
    const second = series('Line').slots[1];
    const options = { marker: [{}, { shape: 'circle', radius: 7 }], coorLat: [1, 4], coorLon: [2, 5] };
    expect(props().mapSeries(options, [second])).toEqual({
        columns: [[4, 5]], shapes: ['circle'], radii: [7], colors: [second.alias.color], sql: [{ sql: second.query.sql }],
    });
    expect(props().mapSeries({ ...options, coorLon: [2, 4] }, [second]).columns).toEqual([[0, 1]]);
});

test('TQL uses its own script and precise time parameters', () => {
    render(<TqlPanelBody />);
    const tql = { path: 'panel.tql', params: [{ name: '$to_ms', value: 'end' }, { name: '{{site}}', value: 'site' }] };
    expect(props().script(tql, { ...time, end: 2345, exactMilliseconds: true }, time.interval,
        [{ key: '{{site}}', use: { value: 'B' } }])).toBe('panel.tql?end=2345&site=B');
});

test('the same shell follows the resolved TQL theme and stops its timer throughout preview', () => {
    jest.useFakeTimers();
    const start = jest.fn(async () => {});
    controller.mockImplementation(function TestBody({ pPanelInfo: panel, pType }) {
        useChartRefresh({
            panel, dashboard: {}, bounds: { min: 1000, max: 2000, autoRefresh: true }, group: null, rollup: usePanelRollup(panel, []),
            variableId: 'board', visible: true, error: false, header: false, nonVisual: false, preview: !!pType, parentWidth: 900, start,
        });
        return <div />;
    });
    const header = jest.fn(() => null);
    const scene = (type: string, preview: boolean) => <RuntimePanel env={{ surface: preview ? 'preview' : 'main' }}
        EditorHeader={header} pType={preview ? 'edit' : undefined}
        pPanelInfo={{ id: 'p', type, theme: 'dark', timeRange: { refresh: '5 seconds' } }} />;
    const view = render(scene('Line', false));
    const shell = screen.getByTestId('wrap');
    expect(shell).toHaveClass('neo-dark-island');
    expect(shell).toHaveStyle({ backgroundColor: ChartThemeBackgroundColor.dark });
    act(() => jest.advanceTimersByTime(5000));
    expect(start).toHaveBeenCalledTimes(2);
    view.rerender(scene('Tql chart', true));
    expect(screen.getByTestId('wrap')).toBe(shell);
    expect(shell).not.toHaveClass('neo-dark-island');
    act(() => props().pOnResolveTheme('dark'));
    expect(shell).toHaveClass('neo-dark-island');
    act(() => props().pOnResolveTheme('white'));
    expect(shell).not.toHaveClass('neo-dark-island');
    expect(shell).toHaveStyle({ backgroundColor: ChartThemeBackgroundColor.white });
    expect(header).toHaveBeenLastCalledWith(expect.objectContaining({ dark: false, pResolvedTheme: 'white' }), expect.anything());
    act(() => props().pOnResolveTheme('dark'));
    start.mockClear();
    act(() => jest.advanceTimersByTime(15000));
    expect(start).not.toHaveBeenCalled();
    expect(header).toHaveBeenLastCalledWith(expect.objectContaining({ dark: true, pRefreshCycleId: 1 }), expect.anything());
});

test('a stale TQL callback cannot recolor a new panel or a later return to the same ID', () => {
    controller.mockImplementation(() => <div />);
    const header = jest.fn(() => null);
    const scene = (id: string, type = 'Tql chart') => <RuntimePanel env={{ surface: 'main' }} EditorHeader={header}
        pPanelInfo={{ id, type, theme: 'dark', timeRange: { refresh: 'Off' } }} />;
    const view = render(scene('A'));
    const root = screen.getByTestId('wrap');
    const stale = props().pOnResolveTheme;
    act(() => stale('dark'));
    expect(root).toHaveClass('neo-dark-island');
    view.rerender(scene('B'));
    expect(root).not.toHaveClass('neo-dark-island');
    view.rerender(scene('A'));
    act(() => stale('dark'));
    expect(root).not.toHaveClass('neo-dark-island');
    act(() => props().pOnResolveTheme('dark'));
    view.rerender(scene('A', 'Line'));
    view.rerender(scene('A'));
    expect(root).not.toHaveClass('neo-dark-island');
    act(() => props().pOnResolveTheme('white'));
    expect(header).toHaveBeenLastCalledWith(expect.objectContaining({ dark: false, pResolvedTheme: 'white' }), expect.anything());
});
