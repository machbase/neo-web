import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BoardClockContext, createBoardClockStore } from '@/dashboardRuntime/boardClockStore';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { ChartThemeTextColor } from '@/utils/constants';
import { readDashboardExtent } from '@/utils/dashboardExtentQuery';
import { PanelIdParser } from '@/utils/dashboardUtil';
import { sqlString } from '@/utils/queryText';
import { blockTimeSource, getTimeMinMaxFetchTarget } from '@/utils/dashboardTimeMinMax';
import { DefaultChartOption, DefaultGaugeChartOption, DefaultTagTableOption } from '@/utils/eChartHelper';
import { TqlResType } from '@/utils/TQL/TqlResParser';
import { LineChartSink } from './LineChartSink';
import RuntimePanel from '../../panels/RuntimePanel';
import EditorPanelHeader from '../../panels/EditorPanelHeader';

jest.mock('react-tooltip', () => ({ Tooltip: () => null }));
jest.mock('../../extensions/ExtensionPanelRenderer', () => ({ panel }: any) => <output>{panel.extension.typeId}</output>);
jest.mock('@/components/modal/SaveDashboardModal', () => ({
    SaveDashboardModal: ({ pDashboardTime, pRangePending }: any) =>
        <output data-testid="window">{pRangePending ? 'pending' : JSON.stringify(pDashboardTime)}</output>,
}));
// The chart host reports a paint only when explicitly asked. The controller
// still owns the request, acceptance, current selection and publication.
jest.mock('@/components/tql/ShowVisualization', () => ({
    ShowVisualization: ({ pChartRequest, pOnChartReady, pOnAssetsSettled }: any) => pChartRequest ?
        <button onClick={() => { pOnChartReady(); pOnAssetsSettled(); }}>paint</button> : null,
}));

const block = { ...DefaultTagTableOption, table: 'SENSOR', tag: 'A', time: '{{axis}}', value: 'VALUE', aggregator: 'value',
    tableInfo: [['TIME', 6], ['OD', 20, 0, 1, 0x01000000]] };
const line = { ...DefaultChartOption, id: 'p', type: 'Line', blockList: [block] };
const timeRange = { start: 1000, end: 2000, refresh: 'Off' };
const bounds = { min: timeRange.start, max: timeRange.end };
const success = { status: 200, headers: {}, data: { chartID: 'chart', jsCodeAssets: ['/chart.js'] } };
const failure = { status: 500, headers: {}, data: { success: false, reason: 'unavailable' } };
const paint = () => act(async () => { fireEvent.click(screen.getByText('paint')); });
const flush = () => act(async () => {});
const variables = [{ key: '{{axis}}', use: { value: 'OD' } }, { key: '{{unit}}', use: { value: 'rpm' } }];

beforeAll(() => {
    global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

const surfaces = ['main', 'standalone', 'public'];
const tql = { ...DefaultChartOption, id: 'script', type: 'Tql chart', blockList: [], useCustomTime: true,
    timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' },
    tqlInfo: { path: 'live.tql', params: [{ name: '$from_ms', value: 'from' }, { name: '$to_ms', value: 'to' }] } };
const visual = { status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'demo', jsCodeAssets: [] } };
const textResult = { status: 200, headers: { 'content-type': 'text/plain' }, data: 'previous' };
const now = 1_700_000_000_000;
const hour = 3_600_000;

async function renderClockPanel(surface: string, panel: object, api: object, vars: typeof variables = []) {
    const store = createBoardClockStore();
    const resolve = (kind: 'range' | 'autoRefresh' | 'refresh') => store.resolve(timeRange.start, timeRange.end, Promise.resolve(undefined), kind);
    await resolve('range');
    // A TQL panel with no blocks borrows the first series for its "last" edge.
    const source = { ...line, id: 'source', blockList: [{ ...block, time: 'TIME', timeType: 6 }] };
    const board = { id: 'b', dashboard: { panels: [source, panel], variables: vars, timeRange: { ...timeRange, refresh: '5 seconds' } } };
    const scene = () => <TabsTestRoot>
        <BoardClockContext.Provider value={store.read()}>
            <RuntimePanel env={{ surface, ...api }} pPanelInfo={panel} pBoardInfo={board} pIsActiveTab pParentWidth={320} pChartVariableId="b" />
        </BoardClockContext.Provider>
    </TabsTestRoot>;
    const view = render(scene());
    await flush();
    return async (kind: 'autoRefresh' | 'refresh') => {
        await resolve(kind);
        await act(async () => { view.rerender(scene()); });
    };
}

describe('board refresh with a custom range', () => {
    beforeEach(() => { jest.useFakeTimers({ now }); });
    afterEach(() => { jest.useRealTimers(); });
    const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

    describe.each([
        { surface: 'main', vars: [], automatic: true },
        { surface: 'standalone', vars: [], automatic: true },
        { surface: 'public', vars: variables, automatic: true },
        { surface: 'public', vars: [], automatic: false },
    ])('$surface (automatic $automatic)', ({ surface, vars, automatic }) => {
        test.each(['now', 'last', 'fixed'])('keeps the custom %s hour on board ticks and manual refresh', async edge => {
            const range = edge === 'fixed' ? { start: hour, end: 2 * hour } : { start: edge + '-1h', end: edge };
            const panel = { ...tql, timeRange: { ...range, refresh: 'Off' } };
            const getTqlScripts = jest.fn().mockResolvedValue(visual);
            const fetchBlockTimeMinMax = jest.fn(async () => [[0, (10 * hour + Date.now() - now) * 1e6]]);
            const pulse = await renderClockPanel(surface, panel, { getTqlScripts, fetchBlockTimeMinMax }, vars);
            const expectHour = async (count: number, elapsed: number) => {
                const end = edge === 'fixed' ? 2 * hour : (edge === 'last' ? 10 * hour : now) + elapsed;
                expect(getTqlScripts).toHaveBeenCalledTimes(count);
                expect(getTqlScripts.mock.calls.at(-1)?.[0]).toBe(`live.tql?from=${end - hour}&to=${end}`);
                expect(fetchBlockTimeMinMax).toHaveBeenCalledTimes(edge === 'last' ? count : 0);
                await paint();
            };
            await expectHour(1, 0);
            for (const tick of [1, 2]) {
                await advance(5000);
                await pulse('autoRefresh');
                await expectHour(automatic ? tick + 1 : 1, automatic ? tick * 5000 : 0);
            }
            await pulse('refresh');
            await expectHour(automatic ? 4 : 2, 10000);
        });
    });

    test.each(surfaces)('%s follows board ticks for distance alone', async surface => {
        const panel = { ...line, blockList: [{ ...block, time: 'OD' }], useCustomDistance: true, distanceRange: { start: 10, end: 30 } };
        const getTqlChart = jest.fn().mockResolvedValue(success);
        const pulse = await renderClockPanel(surface, panel, { getTqlChart });
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        await paint();
        for (const kind of ['autoRefresh', 'autoRefresh', 'refresh'] as const) {
            if (kind === 'autoRefresh') await advance(5000);
            await pulse(kind);
            await paint();
        }
        expect(getTqlChart).toHaveBeenCalledTimes(4);
        for (const [query] of getTqlChart.mock.calls) expect(query).toContain('OD BETWEEN 10 AND 30');
    });

    test('a variable-free public chart still uses its own timer without duplicate board ticks', async () => {
        const panel = { ...tql, timeRange: { ...tql.timeRange, refresh: '3 seconds' } };
        const getTqlScripts = jest.fn().mockResolvedValue(visual);
        const pulse = await renderClockPanel('public', panel, { getTqlScripts });
        await paint();
        for (const ms of [3000, 2000, 1000, 3000, 1000]) {
            await advance(ms);
            if ((Date.now() - now) % 5000 === 0) await pulse('autoRefresh');
            else await paint();
        }
        await pulse('refresh');
        expect(getTqlScripts.mock.calls.map(([path]) => path)).toEqual(
            [0, 3000, 6000, 9000, 10000].map(ms => `live.tql?from=${now + ms - hour}&to=${now + ms}`));
    });
});

test('Apply waits for a range and only clears the accepted edit, even if the next edit has the same ID', async () => {
    const panel = { ...tql, useCustomTime: false };
    const edit = { id: PanelIdParser('b-script'), state: true };
    const clear = jest.fn();
    const getTqlScripts = jest.fn().mockResolvedValue(failure);
    const scene = (ready: boolean) => <TabsTestRoot>
        <RuntimePanel env={{ surface: 'preview', getTqlScripts }} pType="edit" pPanelInfo={panel} pBoardInfo={{ id: 'b', dashboard: { timeRange, variables: [] } }}
            pChartVariableId="b" pModifyState={edit} pSetModifyState={clear} pParentWidth={320} pBoardTimeMinMax={ready ? bounds : undefined} />
    </TabsTestRoot>;
    const view = render(scene(false));
    await flush();
    expect(clear).not.toHaveBeenCalled();
    expect(getTqlScripts).not.toHaveBeenCalled();
    await act(async () => { view.rerender(scene(true)); });
    expect(getTqlScripts).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
    const update = clear.mock.calls[0][0];
    expect(update(edit)).toEqual({ id: '', state: false });
    const newer = { ...edit };
    expect(update(newer)).toBe(newer);
});

test('the TQL sink uses the app text variable without a literal fallback', () => {
    // jsdom drops CSS variable colors. Check the style emitted by React instead.
    const html = renderToStaticMarkup(<LineChartSink active Markdown={() => null}
        sink={{ kind: 'sink', request: 1, type: TqlResType.TEXT, data: 'text' }} />);
    expect(html).toContain('color:var(--neo-text-primary)');
});

describe.each(surfaces)('%s static TQL result', surface => {
    test.each(['dark', 'white'] as const)('uses the %s chart color as the parent fallback only while showing content', async theme => {
        const getTqlScripts = jest.fn().mockResolvedValueOnce(textResult).mockResolvedValueOnce(failure);
        const pulse = await renderClockPanel(surface, { ...tql, theme }, { getTqlScripts }, variables);
        expect(screen.getByTestId('wrap')).not.toHaveClass('neo-dark-island');
        expect(screen.getByTestId('chart')).toHaveStyle({ color: ChartThemeTextColor[theme] });
        await pulse('refresh');
        expect(screen.getByTestId('chart-error')).toHaveTextContent('unavailable');
        expect(screen.getByTestId('chart').style.color).toBe('');
    });

    test('ignores automatic ticks and keeps the loading color separate during a manual refresh', async () => {
        let finish!: () => void;
        const getTqlScripts = jest.fn().mockResolvedValueOnce(textResult)
            .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(failure); }));
        const pulse = await renderClockPanel(surface, tql, { getTqlScripts }, variables);
        await pulse('autoRefresh');
        expect(getTqlScripts).toHaveBeenCalledTimes(1);
        await pulse('refresh');
        expect(getTqlScripts).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('tql-sink')).toHaveTextContent('previous');
        expect(screen.getByTestId('chart-loading')).toHaveClass('loading', 'chart-message-success');
        await act(async () => { finish(); });
        expect(screen.queryByTestId('chart-loading')).toBeNull();
    });
});

test.each(surfaces)('%s renders an extension despite leftover null chart columns', async surface => {
    const panel = { id: 'note', type: 'Extension', blockList: [{ tableInfo: null }],
        extension: { installName: 'notes', typeId: 'note', settings: { v: 1 } } };
    const board = { id: 'b', type: 'dsh', dashboard: { timeRange, panels: [panel], variables } };
    render(<TabsTestRoot initialBoards={[board] as any}>
        <RuntimePanel env={{ surface }} EditorHeader={surface === 'main' ? EditorPanelHeader : undefined}
            pPanelInfo={panel} pBoardInfo={board} pIsActiveTab />
    </TabsTestRoot>);
    await flush();
    expect(screen.getByText('note')).toBeInTheDocument();
    expect(panel.blockList).toEqual([{ tableInfo: null }]);
});

const tag = { column: 'NAME', operator: '=', value: 'A', useFilter: true };
const limit = { column: 'VALUE', operator: '>', value: '{{limit}}', useFilter: true };
const filtered = (filter: object[], stringValue = false) => ({ ...line, blockList: [{ ...block, useCustom: true, filter,
    values: [{ value: 'READING', aggregator: 'value', alias: 'distance' }],
    tableInfo: [...block.tableInfo, ['NAME', 5], ['VALUE', stringValue ? 5 : 20], ['READING', 20]],
}] });

const kind = { ...tag, column: 'VALUE', value: '{{kind}}' };
const typed = (typingValue: string) => ({ ...tag, useTyping: true, typingValue });
describe.each(surfaces)('%s panel with a variable threshold', surface => {
    test.each([
        { name: 'T1', operator: '=', where: "NAME = 'T1'" },
        { name: 'device_id', operator: 'in', key: 'id', where: "NAME in ('device_id')" },
        { name: 'T1', operator: 'in', key: 'in', where: "NAME in ('T1')" },
        { name: 'in', operator: 'in', key: 'in', where: undefined },
    ])('reads the last hour only for a fixed tag ($name, CSV $key)', async ({ name, operator, key, where }) => {
        const sample = filtered([{ ...tag, operator, value: name }, key ? limit : { ...limit, operator: '{{op}}', useTyping: false }]);
        const panel = { ...sample, useCustomTime: true, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' },
            blockList: [{ ...sample.blockList[0], table: 'TAG', time: 'TIME', values: [{ value: 'VALUE', aggregator: '{{agg}}', alias: '' }] }] };
        const vars = [['{{op}}', '>'], ['{{limit}}', '5'], ['{{agg}}', 'max']].map(([key, value]) => ({ key, use: { value } }));
        if (key) vars.push({ key, use: { value: '17' } });
        const original = structuredClone(panel);
        const query = jest.fn().mockResolvedValue({ status: 200, success: true, data: { rows: [[0, 10 * hour * 1e6]] } });
        const fetchBlockTimeMinMax = (target: any, names?: string) => readDashboardExtent(getTimeMinMaxFetchTarget(target, names), false, query);
        const getTqlChart = jest.fn().mockResolvedValue(success);
        await renderClockPanel(surface, panel, { getTqlChart, fetchBlockTimeMinMax }, vars);
        expect(query).toHaveBeenCalledTimes(where ? 1 : 0);
        if (where) {
            expect(query.mock.calls[0][0]).toContain('from SYS.V$TAG_STAT where name in (' + sqlString(name) + ')');
            expect(getTqlChart).toHaveBeenCalledTimes(1);
            const script = getTqlChart.mock.calls[0][0];
            expect(script).toContain('TIME BETWEEN ' + 9 * hour * 1e6 + ' AND ' + 10 * hour * 1e6);
            expect(script).toContain(where + ' AND VALUE > 5');
            expect(script).toContain('max(VALUE)');
            await paint();
        }
        expect(panel).toEqual(original);
    });
});

describe.each(surfaces)('%s distance with a selected filter', surface => {
    test.each([
        { rows: [tag, { ...kind, value: 'grid' }], where: "NAME = 'A' AND VALUE = 'grid'", fixed: true, csv: true },
        { rows: [typed("NAME = 'A' AND VALUE = 'grid'")], where: "NAME = 'A' AND VALUE = 'grid'", fixed: true, csv: true },
        { rows: [tag, typed("TO_NUMBER_SAFE(PAYLOAD->'$[temp]') > 0")], where: "NAME = 'A' AND TO_NUMBER_SAFE(PAYLOAD->'$[temp]') > 0", fixed: true },
        { rows: [tag, typed('CAST(READING AS DOUBLE) > 1')], where: "NAME = 'A' AND CAST(READING AS DOUBLE) > 1", fixed: true },
        { rows: [typed('NAME = (("A"))')], where: "NAME = (('A'))", fixed: true },
        { rows: [typed('NAME IN (("A"))')], where: "NAME IN (('A'))", fixed: true },
        { rows: [tag, typed('VALUE LIKE "{{kind}}" || "%"')], where: "NAME = 'A' AND VALUE LIKE 'idle' || '%'" },
        { rows: [tag, typed('VALUE = LOWER("{{kind}}")')], where: "NAME = 'A' AND VALUE = LOWER('idle')" },
        { rows: [tag, limit], where: "NAME = 'A' AND VALUE > 5" },
        { rows: [tag, typed('VALUE > {{limit}}')], where: "NAME = 'A' AND VALUE > 5" },
        { rows: [typed("NAME = 'A' AND VALUE > {{limit}}")], where: "NAME = 'A' AND VALUE > 5" },
        { rows: [typed("VALUE > {{limit}} AND NAME = 'A'")], where: "VALUE > 5 AND NAME = 'A'" },
        { rows: [typed("NAME in ('A') AND VALUE > {{limit}}")], where: "NAME in ('A') AND VALUE > 5" },
        { rows: [typed("(NAME = 'A') AND (VALUE > {{limit}})")], where: "(NAME = 'A') AND (VALUE > 5)" },
        { rows: [tag, kind], where: "NAME = 'A' AND VALUE = 'idle'" },
        { rows: [tag, typed("VALUE = '{{kind}}'")], where: "NAME = 'A' AND VALUE = 'idle'" },
        { rows: [tag, typed('VALUE = "{{kind}}"')], where: "NAME = 'A' AND VALUE = 'idle'" },
        { rows: [tag, typed('VALUE REGEXP "{{kind}}"')], where: "NAME = 'A' AND VALUE REGEXP 'idle'" },
        { rows: [tag, typed('VALUE = ("{{kind}}")')], where: "NAME = 'A' AND VALUE = ('idle')" },
        { rows: [tag, typed('VALUE BETWEEN "{{kind}}" AND "zz"')], where: "NAME = 'A' AND VALUE BETWEEN 'idle' AND 'zz'" },
        { rows: [tag, typed('VALUE = CURRENT_DATABASE()')], where: "NAME = 'A' AND VALUE = CURRENT_DATABASE()", fixed: true },
        { rows: [{ ...typed('NAME = "O""Neil"'), value: "O'Neil" }], where: "NAME = 'O''Neil'", fixed: true, name: "O'Neil" },
        { rows: [tag, typed('VALUE IN ("{{kind}}")')], where: "NAME = 'A' AND VALUE IN ('idle')" },
        { rows: [tag, typed('VALUE IN ("{{kind}}", "NAME")')], where: "NAME = 'A' AND VALUE IN ('idle', 'NAME')", fixedAxis: true },
        { rows: [tag, { ...typed(''), useFilter: false }], where: "NAME = 'A'", fixed: true },
        { rows: [tag, { ...typed('   '), useFilter: false }], where: "NAME = 'A'", fixed: true },
        { rows: [typed("NAME = 'A' AND VALUE = '{{kind}}'")], where: "NAME = 'A' AND VALUE = 'idle'" },
        { rows: [typed("NAME = 'A' AND VALUE > 5")], where: "NAME = 'A' AND VALUE > 5", fixed: true },
    ])('reads only the selected tag and paints the measured range (filter %#)', async ({ rows, where, fixed, fixedAxis, csv, name = 'A' }) => {
        const panel = filtered([...rows, { ...limit, useFilter: false, value: '{{unknown}}' }], csv || where.includes('idle'));
        panel.blockList[0].tag = name;
        if (fixed || fixedAxis) panel.blockList[0].time = 'OD';
        const vars = fixed ? [] : [...variables, { key: '{{limit}}', use: { value: '5' } }, { key: '{{kind}}', use: { value: 'idle' } }];
        if (csv) vars.push({ key: 'id', use: { value: '17' } });
        const board = { id: 'b', type: 'dsh', dashboard: { timeRange, panels: [panel], variables: vars, distanceRange: { start: 'first', end: 'last' } } };
        const original = structuredClone(board);
        const query = jest.fn().mockResolvedValue({ status: 200, success: true, data: { rows: [[7, 92]] } });
        const getTqlChart = jest.fn().mockResolvedValue(success);
        const fetchBlockTimeMinMax = (target: any, names?: string) => readDashboardExtent(getTimeMinMaxFetchTarget(target, names), false, query);
        const view = render(<TabsTestRoot initialBoards={[board] as any}>
            <RuntimePanel env={{ surface, getTqlChart, fetchBlockTimeMinMax }} EditorHeader={surface === 'main' ? EditorPanelHeader : undefined}
                pPanelInfo={panel} pBoardInfo={board} pIsActiveTab pParentWidth={320} pChartVariableId="b" />
        </TabsTestRoot>);
        await flush();
        expect(query).toHaveBeenCalledTimes(1);
        expect(query.mock.calls[0][0]).toContain('from SYS.V$SENSOR_STAT where name in (' + sqlString(name) + ')');
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        expect(getTqlChart.mock.calls[0][0]).toContain('OD BETWEEN 7 AND 92 AND ' + where);
        await paint();
        if (surface === 'main') {
            fireEvent.click(view.container.querySelector('.menu__trigger')!);
            expect(screen.getByTestId('download-data')).toBeEnabled();
            expect(screen.getByTestId('save-to-tql')).toBeEnabled();
        }
        expect(board).toEqual(original);
        const clock = blockTimeSource({ ...panel.blockList[0], time: 'TIME' }, vars.map(v => v.key));
        if (fixed) expect(clock?.names).toBe(name);
        else expect(clock).toBeUndefined();
    });

    test.each([
        typed('(READING > 0 AND READING)'),
        typed('(READING BETWEEN 1 AND 2 AND 3)'),
        typed('READING IS NOT NOT NULL'),
        typed('READING >'),
        typed('(READING BETWEEN 1)'),
        typed('NOT (READING BETWEEN 1)'),
        typed('READING IN (1 2)'),
        typed('READING NOT IN 1'),
        { ...tag, column: 'READING', value: '' },
        { ...tag, column: 'READING', operator: 'in', value: '' },
    ])('an incomplete numeric condition stops both distance requests (%#)', async row => {
        const panel = filtered([typed("NAME = 'A'"), row]);
        Object.assign(panel.blockList[0], { time: 'OD', tag: '' });
        const dashboard = { timeRange, panels: [panel], variables: [], distanceRange: { start: 'first', end: 'last' } };
        const fetchBlockTimeMinMax = jest.fn().mockResolvedValue([[7, 92]]);
        const getTqlChart = jest.fn().mockResolvedValue(success);
        render(<TabsTestRoot>
            <RuntimePanel env={{ surface, getTqlChart, fetchBlockTimeMinMax }} pPanelInfo={panel}
                pBoardInfo={{ id: 'b', dashboard }} pIsActiveTab pParentWidth={320} pChartVariableId="b" />
        </TabsTestRoot>);
        await flush();
        expect([fetchBlockTimeMinMax.mock.calls.length, getTqlChart.mock.calls.length]).toEqual([0, 0]);
    });
});

test.each([
    [tag, '{{unknown}}'], [tag, '5 OR 1=1'], [tag, '{{axis}}'], [{ ...tag, operator: 'like' }, '5'],
    [{ useTyping: true, typingValue: "NAME = 'A' OR NAME = 'B'" }, '5'],
    [{ useTyping: true, typingValue: "NAME = 'A' AND VALUE > {{unknown}}" }, '5'],
    [{ useTyping: true, typingValue: "NAME = 'A' AND VALUE > {{limit}} OR NAME = 'B'" }, '5'],
] as const)('rejects an ambiguous distance source or unsafe selection (%#)', async (name, value) => {
    const panel = filtered([name, limit]);
    const fetchBlockTimeMinMax = jest.fn().mockResolvedValue([[7, 92]]);
    const getTqlChart = jest.fn().mockResolvedValue(success);
    const dashboard = { timeRange, panels: [panel], variables: [...variables, { key: '{{limit}}', use: { value } }],
        distanceRange: { start: 'first', end: 'last' } };
    render(<TabsTestRoot>
        <RuntimePanel env={{ surface: 'main', getTqlChart, fetchBlockTimeMinMax }} pPanelInfo={panel}
            pBoardInfo={{ id: 'b', dashboard }} pIsActiveTab pParentWidth={320} pChartVariableId="b" />
    </TabsTestRoot>);
    await flush();
    expect(fetchBlockTimeMinMax).not.toHaveBeenCalled();
    expect(getTqlChart).not.toHaveBeenCalled();
});

test('a variable distance axis gates both exports and the open dialog until the new range paints', async () => {
    const store = createBoardClockStore();
    await store.resolve(1000, 2000, Promise.resolve(undefined));
    const getTqlChart = jest.fn().mockResolvedValue(success);
    const fetchBlockTimeMinMax = jest.fn().mockResolvedValue([[7, 92]]);
    const env = { surface: 'main', getTqlChart, fetchBlockTimeMinMax };
    const board = { id: 'b', type: 'dsh', path: '', name: 'b', dashboard: { timeRange, panels: [line], variables } };
    const original = JSON.stringify(board);
    const scene = (start: string | number, end: string | number) => <TabsTestRoot initialBoards={[board] as any}>
        <BoardClockContext.Provider value={store.read()}>
            <RuntimePanel env={env} EditorHeader={EditorPanelHeader} pIsActiveTab pPanelInfo={line} pParentWidth={320}
                pBoardInfo={{ ...board, dashboard: { ...board.dashboard, distanceRange: { start, end } } }} pChartVariableId="b" />
        </BoardClockContext.Provider>
    </TabsTestRoot>;
    const view = render(scene('first', 'last'));
    const open = () => fireEvent.click(view.container.querySelector('.menu__trigger')!);
    const expectPending = () => {
        expect(screen.getByTestId('download-data')).toBeDisabled();
        expect(screen.getByTestId('save-to-tql')).toBeDisabled();
    };
    await flush();
    open();
    expectPending();
    await paint();
    open();
    expect(screen.getByTestId('download-data')).toBeEnabled();
    fireEvent.click(screen.getByTestId('save-to-tql'));
    const window = () => screen.getByTestId('window').textContent!;
    expect(JSON.parse(window())).toMatchObject({ axis: 'distance', start: 7, end: 92 });
    getTqlChart.mockResolvedValueOnce(failure);
    view.rerender(scene('last-20', 'last'));
    await flush();
    expect(screen.getByTestId('chart-error')).toHaveTextContent('unavailable');
    open();
    expectPending();
    expect(window()).toBe('pending');
    view.rerender(scene('last-10', 'last'));
    await flush();
    expect(window()).toBe('pending');
    await paint();
    expect(JSON.parse(window())).toMatchObject({ axis: 'distance', start: 82, end: 92 });
    open();
    expect(screen.getByTestId('save-to-tql')).toBeEnabled();
    view.rerender(scene(5, 15));
    await flush();
    expect(JSON.parse(window())).toMatchObject({ start: 5, end: 15 });
    expect(JSON.stringify(board)).toBe(original);
});

test.each([line, filtered([tag, limit])])('an extent HTTP 500 stops the chart request, while measured and explicit zero are valid (%#)', async panel => {
    const query = jest.fn().mockResolvedValue(failure);
    const getTqlChart = jest.fn().mockResolvedValue(success);
    const env = { surface: 'main', getTqlChart, fetchBlockTimeMinMax: (target: any) => readDashboardExtent(target, false, query) };
    const publish = jest.fn();
    const scene = (start: string | number, end: string | number) => <TabsTestRoot>
        <RuntimePanel env={env} pIsActiveTab pPanelInfo={panel} pParentWidth={320} pChartVariableId="b" onQuerySuccess={publish}
            pBoardInfo={{ id: 'b', dashboard: { timeRange, panels: [panel], variables: [...variables, { key: '{{limit}}', use: { value: '0' } }], distanceRange: { start, end } } }} />
    </TabsTestRoot>;
    const view = render(scene('first', 'last'));
    await flush();
    expect(query).toHaveBeenCalled();
    expect(getTqlChart).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    query.mockResolvedValue({ status: 200, success: true, data: { rows: [[0, 92]] } });
    view.rerender(scene('first', 'last-1'));
    await flush();
    expect(getTqlChart.mock.calls[0][0]).toContain('OD BETWEEN 0 AND 91');
    await paint();
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ start: 0, end: 91 }));
    view.rerender(scene(0, 15));
    await flush();
    expect(getTqlChart.mock.calls[1][0]).toContain('OD BETWEEN 0 AND 15');
});

test.each(['main', 'preview'])('editing keeps timers stopped and publishes only a background paint on %s', async surface => {
    jest.useFakeTimers();
    try {
        const getTqlChart = jest.fn().mockResolvedValue(success);
        const publish = jest.fn();
        const panel = { ...line, type: 'Gauge', timeRange: { refresh: '3 seconds' },
            chartOptions: { ...DefaultGaugeChartOption, unit: { suffix: '{{unit}}' } }, blockList: [{ ...block, time: 'TIME' }] };
        const scene = (width: number) => <TabsTestRoot>
            <RuntimePanel env={{ surface, getTqlChart }} pType="edit" pIsActiveTab pPanelInfo={panel} pParentWidth={width}
                pBoardInfo={{ id: 'b', dashboard: { timeRange, panels: [panel], variables } }} pBoardTimeMinMax={bounds}
                pChartVariableId="b" onQuerySuccess={publish} />
        </TabsTestRoot>;
        const view = render(scene(320));
        await flush();
        await paint();
        view.rerender(scene(500));
        await act(async () => { jest.advanceTimersByTime(3000); });
        await paint();
        expect(getTqlChart).toHaveBeenCalledTimes(2);
        expect(publish).toHaveBeenCalledTimes(surface === 'main' ? 2 : 0);
        expect(getTqlChart.mock.calls[1][0]).toContain('rpm');
        expect(getTqlChart.mock.calls[1][0]).not.toContain('{{unit}}');
    } finally {
        jest.useRealTimers();
    }
});
