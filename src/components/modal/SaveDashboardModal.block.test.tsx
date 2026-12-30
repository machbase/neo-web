// #1565: Save to tql with Output DATA saved the first series whatever Block showed, and the Block
// field was blank right after switching to DATA (`namne`).

import { render, screen, fireEvent, act, within } from '@testing-library/react';
import i18n from '@/i18n';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { SaveDashboardModal } from './SaveDashboardModal';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { getFileList, postFileList } from '@/api/repository/api';
import { parseDashboardSeries } from '@/utils/DashboardQueryParser';
import { enterFullTyping } from '@/utils/fullTypingDateBin';
import { getFiles } from '@/api/repository/fileTree';
import EditorPanelHeader from '@/components/dashboard/panels/EditorPanelHeader';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { panelSeries, visible } from '@/components/dashboard/panelTypes/chartPipeline/project';

jest.mock('@/api/repository/api', () => ({
    getFileList: jest.fn(),
    postFileList: jest.fn(),
}));
jest.mock('@/api/repository/fileTree', () => ({
    getFiles: jest.fn(),
    deleteFile: jest.fn(),
}));
jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn() }));
jest.mock('@/utils/DashboardQueryParser', () => ({
    ...jest.requireActual('@/utils/DashboardQueryParser'),
    parseDashboardSeries: jest.fn(() => ({ slots: [{ origin: { kind: 'block', index: 0 }, visible: true, query: { sql: 'SELECT first' }, alias: { name: 'first(avg)', useQuery: true } }, { origin: { kind: 'block', index: 1 }, visible: true, query: { sql: 'SELECT second' }, alias: { name: 'second(avg)', useQuery: true } }], injection: '' })),
    SqlResDataType: jest.fn(() => 'TIME_VALUE'),
}));
jest.mock('@/utils/DashboardChartOptionParser', () => ({ DashboardChartOptionParser: jest.fn(() => ({})) }));
jest.mock('@/utils/DashboardChartCodeParser', () => ({ DashboardChartCodeParser: jest.fn(() => '') }));
jest.mock('@/utils/eChartHelper', () => ({ chartTypeConverter: jest.fn(() => 'line') }));

const PANEL = { title: 'X', w: 10, h: 10, type: 'Line', blockList: [{}, {}], transformBlockList: [], xAxisOptions: [], yAxisOptions: [], chartOptions: {}, theme: 'dark', isAxisInterval: false, plg: '', useCustomTime: false };

const pick = async (aTrigger: string, aMenu: string, aOption: string) => {
    fireEvent.click(screen.getByTestId(aTrigger));
    fireEvent.click(within(await screen.findByTestId(aMenu)).getByText(aOption, { exact: true }));
};

const savedScript = async () => {
    await act(async () => {
        fireEvent.click(screen.getByTestId('ok'));
    });
    return String((postFileList as jest.Mock).mock.calls[0]?.[0] ?? '');
};

describe('SaveDashboardModal — Save to tql block', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (getFileList as jest.Mock).mockResolvedValue({ success: true, data: { children: [] } });
        (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [] } });
        (postFileList as jest.Mock).mockResolvedValue({ success: true });
        render(
            <TabsTestRoot initialBoards={[{ id: 'd', type: 'dsh', dashboard: { panels: [PANEL] } }] as any} initialSelectedTab="d">
                <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={PANEL} pDashboardTime={{ start: '1000', end: '2000' }} />
            </TabsTestRoot>
        );
    });

    it('shows the first series once Output is DATA', async () => {
        await screen.findByDisplayValue('X.tql');
        await pick('output', 'dashboard-save-tql-output-menu', 'DATA(JSON)');
        expect(screen.getByTestId('block')).toHaveTextContent('first(avg)');
    });

    it('saves the series picked in Block', async () => {
        await screen.findByDisplayValue('X.tql');
        await pick('output', 'dashboard-save-tql-output-menu', 'DATA(JSON)');
        await pick('block', 'dashboard-save-tql-block-menu', 'second(avg)');
        const sScript = await savedScript();
        expect(sScript).toContain('SELECT second');
        expect(sScript).not.toContain('SELECT first');
    });

    it('saves the first series when Block is left as it is', async () => {
        await screen.findByDisplayValue('X.tql');
        await pick('output', 'dashboard-save-tql-output-menu', 'DATA(CSV)');
        expect(await savedScript()).toContain('SELECT first');
    });

    it.each([
        { lang: 'ko', labels: ['데이터(JSON)', '데이터(CSV)', '차트'], index: 0, output: 'JSON()' },
        { lang: 'ja', labels: ['データ（JSON）', 'データ（CSV）', 'グラフ'], index: 1, output: 'CSV()' },
        { lang: 'zh', labels: ['数据（JSON）', '数据（CSV）', '图表'], index: 2, output: 'CHART(' },
    ])('translates the open menu in $lang and saves the original $output format after switching back', async ({ lang, labels, index, output }) => {
        const filename = await screen.findByDisplayValue('X.tql');
        fireEvent.change(filename, { target: { value: 'My_file.TQL' } });
        fireEvent.click(screen.getByTestId('output'));
        await screen.findByTestId('dashboard-save-tql-output-menu');
        try {
            await act(async () => { await i18n.changeLanguage(lang); });
            const menu = within(screen.getByTestId('dashboard-save-tql-output-menu'));
            for (const label of labels) expect(menu.getByText(label)).toBeInTheDocument();
            fireEvent.click(menu.getByText(labels[index]));
            expect(screen.getByTestId('output')).toHaveTextContent(labels[index]);
            if (index !== 2) await pick('block', 'dashboard-save-tql-block-menu', 'second(avg)');
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
        expect(screen.getByTestId('output')).toHaveTextContent(['DATA(JSON)', 'DATA(CSV)', 'CHART'][index]);
        expect(postFileList).not.toHaveBeenCalled();
        const script = await savedScript();
        expect(postFileList).toHaveBeenCalledTimes(1);
        expect(jest.mocked(postFileList).mock.calls[0][2]).toBe('My_file.TQL');
        expect(script).toContain(output);
        if (index !== 2) expect(script).toContain('SELECT second');
    });
});

test('an active group range reaches the saved query without losing fractional milliseconds to panel time', async () => {
    jest.mocked(postFileList).mockClear();
    const parse = jest.mocked(parseDashboardSeries);
    parse.mockImplementation(jest.requireActual('@/utils/DashboardQueryParser').parseDashboardSeries);
    const group = { start: 3123.5, end: 6456.5, exactMilliseconds: true };
    const panel = { ...PANEL, useCustomTime: true, timeRange: { start: 1, end: 2 },
        blockList: [{ isVisible: true, customFullTyping: { use: true, text: 'SELECT {{from_ns}}, {{to_ns}}' } }] };
    render(<TabsTestRoot initialBoards={[{ id: 'd', type: 'dsh', dashboard: { panels: [panel] } }] as any} initialSelectedTab="d"><SaveDashboardModal setIsOpen={jest.fn()} pDashboardTime={group} pPanelInfo={panel} /></TabsTestRoot>);
    await screen.findByDisplayValue('X.tql');
    await pick('output', 'dashboard-save-tql-output-menu', 'DATA(JSON)');
    expect(await savedScript()).toContain('SELECT 3123500000, 6456500000');
    expect(parse.mock.lastCall?.[6]).toMatchObject(group);
});

const axes = [
    { axis: 'time', start: 1000, end: 2000 },
    { axis: 'time', start: 1000.5, end: 2000.5, exactMilliseconds: true },
    { axis: 'distance', start: 1, end: 300 },
] as const;
test.each(axes.flatMap(time => ['CHART', 'DATA(JSON)', 'DATA(CSV)'].map(output => ({ time, output }))))('substitutes real board variables for $output at $time', async ({ time, output }) => {
        jest.clearAllMocks();
        jest.mocked(getFileList).mockResolvedValue({ success: true, data: { children: [] } } as any);
        jest.mocked(getFiles).mockResolvedValue({ success: true, data: { isDir: true, children: [] } } as any);
        jest.mocked(postFileList).mockResolvedValue({ success: true } as any);
        const { DefaultTagTableOption } = jest.requireActual('@/utils/eChartHelper');
        const { DashboardChartCodeParser } = await import('@/utils/DashboardChartCodeParser');
        jest.mocked(DashboardChartCodeParser).mockImplementation((_opt, _type, queries) => JSON.stringify(queries));
        jest.mocked(parseDashboardSeries).mockImplementation(jest.requireActual('@/utils/DashboardQueryParser').parseDashboardSeries);
        const panel = { ...PANEL, type: 'Liquid fill',
            blockList: ['A', 'B'].map((tag, i) => ({ ...DefaultTagTableOption, alias: tag, tag, table: 'SENSOR', time: 'TIME', isVisible: !!i })),
            transformBlockList: [{ alias: 'T1', value: 'A + {{B}}', valid: true, selectedBlockIdxList: [0], isVisible: true }] };
        const board = { id: 'd', type: 'dsh', dashboard: { panels: [panel], variables: [{ key: '{{B}}', use: { value: '2' } }] } };
        const original = JSON.stringify(board);
        render(<TabsTestRoot initialBoards={[board] as any} initialSelectedTab="d">
            <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={panel} pDashboardTime={time} />
        </TabsTestRoot>);
        await screen.findByDisplayValue('X.tql');
        if (output !== 'CHART') await pick('output', 'dashboard-save-tql-output-menu', output);
        fireEvent.click(screen.getByTestId('block'));
        const menu = within(await screen.findByTestId('dashboard-save-tql-block-menu'));
        expect(!!menu.queryByText('A')).toBe(output !== 'CHART');
        expect(menu.getByText('B')).toBeVisible();
        fireEvent.click(menu.getByText('T1'));
        const script = await savedScript();
        expect(script).toContain('value(0) + 2');
        expect(script).not.toContain('{{B}}');
        expect(script).toContain('SENSOR');
        if (output === 'CHART') {
            expect(jest.mocked(DashboardChartCodeParser).mock.calls[0][2].map((q: any) => q.alias)).toEqual(['T1']);
        } else if (output === 'DATA(CSV)') {
            expect(script).toContain('$.values[0].value');
            expect(script).toContain('CSV(header(true))');
            expect(script).not.toContain('round(value');
        } else expect(script).toContain('JSON()');
        expect(JSON.stringify(board)).toBe(original);
    });

describe('editor header to saved script', () => {
    const parse = jest.mocked(parseDashboardSeries).getMockImplementation()!;
    const code = jest.mocked(DashboardChartCodeParser).getMockImplementation()!;
    const convert = jest.mocked(chartTypeConverter).getMockImplementation()!;
    afterEach(() => {
        jest.mocked(parseDashboardSeries).mockImplementation(parse);
        jest.mocked(DashboardChartCodeParser).mockImplementation(code);
        jest.mocked(chartTypeConverter).mockImplementation(convert);
    });

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(getFileList).mockResolvedValue({ success: true, data: { children: [] } } as any);
        jest.mocked(getFiles).mockResolvedValue({ success: true, data: { isDir: true, children: [] } } as any);
        jest.mocked(postFileList).mockResolvedValue({ success: true } as any);
        jest.mocked(chartTypeConverter).mockImplementation(jest.requireActual('@/utils/eChartHelper').chartTypeConverter);
        jest.mocked(DashboardChartCodeParser).mockImplementation(jest.requireActual('@/utils/DashboardChartCodeParser').DashboardChartCodeParser);
        jest.mocked(parseDashboardSeries).mockImplementation(jest.requireActual('@/utils/DashboardQueryParser').parseDashboardSeries);
    });

    const outputs = ['CHART', 'DATA(JSON)', 'DATA(CSV)'];
    const save = async (panel: any, variables: any[], range: object, output: string) => {
        const board = { id: 'd', type: 'dsh', dashboard: { timeRange: range, panels: [panel], variables } };
        const before = structuredClone(board);
        const { container } = render(<TabsTestRoot initialBoards={[board] as any} initialSelectedTab="d">
            <EditorPanelHeader pPanelInfo={panel} pBoardInfo={board} queryRange={range} />
        </TabsTestRoot>);
        fireEvent.click(container.querySelector('.menu__trigger')!);
        fireEvent.click(screen.getByTestId('save-to-tql'));
        await screen.findByDisplayValue('X.tql');
        if (output !== 'CHART') {
            await pick('output', 'dashboard-save-tql-output-menu', output);
            await pick('block', 'dashboard-save-tql-block-menu', 'T1');
        }
        const saved = await savedScript();
        expect(board).toEqual(before);
        return saved;
    };
    const { DefaultTagTableOption } = jest.requireActual('@/utils/eChartHelper');
    const block = { ...DefaultTagTableOption, table: 'SENSOR', name: 'DEVICE', tableInfo: [['DEVICE', 5]], tag: 'A', alias: 'A', value: 'VALUE' };
    const transform = { alias: 'T1', value: 'A + 2', valid: true, selectedBlockIdxList: [0], isVisible: true };

    test.each([
        ['table', '{{table}}', 'SYS.C2SENSOR', 'DATA(JSON)'], ['value', '{{metric}}', 'VALUE', 'DATA(CSV)'],
    ])('saves the last measured hour after resolving the generated %s', async (field, key, value, output) => {
        const row = { ...block, table: 'SYS.C2SENSOR', tableInfo: [], timeType: 6, tag: "A'1", alias: '', [field]: key };
        const timeRange = { start: 'last-1h', end: 'last' };
        const panel = { ...PANEL, id: 'p', useCustomTime: true, timeRange, blockList: [{ ...row, customFullTyping: enterFullTyping(row) }] };
        const variables = [{ key, use: { value } }];
        const board = { id: 'd', type: 'dsh', dashboard: { panels: [panel], variables } };
        const hour = 3600000;
        jest.mocked(fetchBlockTimeMinMax).mockResolvedValueOnce([[0, 10 * hour * 1e6]]);
        render(<TabsTestRoot initialBoards={[board] as any} initialSelectedTab="d">
            <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={panel} pDashboardTime={timeRange} pVariables={variables} />
        </TabsTestRoot>);
        await screen.findByDisplayValue('X.tql');
        await pick('output', 'dashboard-save-tql-output-menu', output);
        const script = await savedScript();
        expect(fetchBlockTimeMinMax).toHaveBeenCalledTimes(1);
        expect(fetchBlockTimeMinMax).toHaveBeenCalledWith(expect.objectContaining({ table: 'SYS.C2SENSOR', tag: "A'1" }), undefined);
        expect(script).toContain('VALUE AS VALUE FROM SYS.C2SENSOR');
        expect(script).toContain('BETWEEN FROM_TIMESTAMP(' + 9 * hour * 1e6 + ') AND FROM_TIMESTAMP(' + 10 * hour * 1e6 + ')');
        expect(script).toContain("DEVICE IN ('A''1')");
    });

    test.each(outputs)('%s uses the same raw distance as the screen for a hidden formula input', async output => {
        const range = { start: 1, end: 300 };
        const panel = { ...PANEL, id: 'p', version: '1.0.1', blockList: [{ ...block, isVisible: false, time: 'ODOMETER', timeBaseTime: true, timeType: 20 }],
            transformBlockList: [{ ...transform, value: 'A + {{to_ms}} + {{B}}' }] };
        const variables = [{ key: '{{B}}', use: { value: '2' } }] as any;
        const time = { ...range, axis: 'distance' as const, interval: { IntervalType: '', IntervalValue: 0 } };
        const screenQuery = panelSeries(panel, [], time, 'p', visible, variables).queries[0];
        const expected = 'value(1) + 300 + 2';
        expect(screenQuery.query).toContain(expected);
        const saved = await save(panel, variables, range, output);
        expect(saved).toContain('ODOMETER BETWEEN 1 AND 300');
        expect(saved).toContain(expected);
        expect(jest.mocked(parseDashboardSeries).mock.lastCall![6].exactMilliseconds).toBeUndefined();
    });

    test.each(outputs)('%s preserves millisecond precision, period and board variables in a Transform', async output => {
        const panel = { ...PANEL, id: 'p', version: '1.0.1', blockList: [{ ...block, tag: '{{from}}_{{period}}', isVisible: false }],
            transformBlockList: [{ ...transform, value: 'A + {{from_ns}} + {{to_ms}}' }],
            isAxisInterval: true, axisInterval: { IntervalType: 'sec', IntervalValue: 5 } };
        const saved = await save(panel, [{ key: '{{from}}', use: { value: 'SITE' } }], { start: 1234, end: 2345 }, output);
        expect(saved).toContain("DEVICE in ('SITE_5s')");
        expect(saved).toContain('value(1) + 1234000000 + 2345');
    });

    test.each(outputs)('%s quotes Pie variables inside both JavaScript and nested Transform request strings', async output => {
        const site = 'Room "B" $&';
        const panel = { ...PANEL, id: 'p', version: '1.0.1', type: 'Pie', blockList: [{ ...block, tag: '{{site}}', alias: '{{site}}' }],
            transformBlockList: [transform], isAxisInterval: true, axisInterval: { IntervalType: 'sec', IntervalValue: 5 } };
        const saved = await save(panel, [{ key: '{{site}}', use: { value: site } }], { start: 1000, end: 2345 }, output);
        let script = saved;
        if (output === 'CHART') {
            const js = saved.match(/chartJSCode\((\{[\s\S]*\})\)\s*\)$/)![1];
            expect(() => new Function('_chart', '_chartOption', 'fetch', js)).not.toThrow();
            const queries = JSON.parse(js.match(/let sQuery = (.*);/)![1]);
            expect(queries[0].alias).toBe(site);
            script = queries[1].query;
        }
        const body = JSON.parse(script.match(/body: (.*)\n/)![1]);
        const sql = JSON.parse(body.match(/^SQL\((.*)\)\n/)![1]);
        expect(sql).toContain("DEVICE in ('" + site + "')");
        expect(script).toContain('value(0) + 2');
        expect(saved).not.toContain('{{site}}');
    });
});

test('the open chooser ignores a late extent and saves exactly the displayed interval and alias', async () => {
    jest.clearAllMocks();
    (getFileList as jest.Mock).mockResolvedValue({ success: true, data: { children: [] } });
    (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [] } });
    (postFileList as jest.Mock).mockResolvedValue({ success: true });
    const parse = jest.mocked(parseDashboardSeries);
    parse.mockImplementation(jest.requireActual('@/utils/DashboardQueryParser').parseDashboardSeries);
    const { DefaultTagTableOption } = jest.requireActual('@/utils/eChartHelper');
    const panel = { ...PANEL, id: 'p', useCustomTime: true, blockList: [{ ...DefaultTagTableOption, time: 'TIME',
        table: 'SYS.T', name: 'NAME', value: 'VALUE', tag: 'A', tableInfo: [['NAME', 5], ['TIME', 6]], alias: 'series-{{period}}' }] };
    const board = { id: 'd', type: 'dsh', dashboard: { panels: [panel], variables: [] } };
    let release!: (rows: number[][]) => void;
    (fetchBlockTimeMinMax as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const scene = (range: object) => <TabsTestRoot initialBoards={[board] as any} initialSelectedTab="d">
        <SaveDashboardModal setIsOpen={jest.fn()} pPanelInfo={panel} pDashboardTime={range} />
    </TabsTestRoot>;
    const view = render(scene({ start: 'last-1h', end: 'last', interval: { IntervalType: 'min', IntervalValue: 1 } }));
    await screen.findByDisplayValue('X.tql');
    view.rerender(scene({ start: 3123.5, end: 6456.5, interval: { IntervalType: 'sec', IntervalValue: 30 } }));
    await act(async () => { release([[0, 3600e9]]); });
    await pick('output', 'dashboard-save-tql-output-menu', 'DATA(JSON)');
    expect(screen.getByTestId('block')).toHaveTextContent('series-30s');
    const count = parse.mock.calls.length;
    expect(await savedScript()).toContain('TIME BETWEEN 3123500000 AND 6456500000');
    expect(parse).toHaveBeenCalledTimes(count);
    expect(fetchBlockTimeMinMax).toHaveBeenCalledTimes(1);
});
