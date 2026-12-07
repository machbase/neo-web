// #1565: Save to tql with Output DATA saved the first series whatever Block showed, and the Block
// field was blank right after switching to DATA (`namne`).

import { render, screen, fireEvent, act, within } from '@testing-library/react';
import i18n from '@/i18n';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { SaveDashboardModal } from './SaveDashboardModal';
import { getFileList, postFileList } from '@/api/repository/api';
import { DashboardQueryParser } from '@/utils/DashboardQueryParser';
import { getFiles } from '@/api/repository/fileTree';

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
    DashboardQueryParser: jest.fn(() => [
        [{ sql: 'SELECT first' }, { sql: 'SELECT second' }],
        [{ name: 'first(avg)' }, { name: 'second(avg)' }],
        '',
    ]),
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
    const parse = jest.mocked(DashboardQueryParser);
    parse.mockReturnValue([[{ sql: 'SELECT {{from_ns}}, {{to_ns}}' }], [{ name: 'Range' }], '']);
    const group = { start: 3123.5, end: 6456.5, exactMilliseconds: true };
    const panel = { ...PANEL, useCustomTime: true, timeRange: { start: 1, end: 2 } };
    render(<TabsTestRoot initialBoards={[{ id: 'd', type: 'dsh', dashboard: { panels: [panel] } }] as any} initialSelectedTab="d"><SaveDashboardModal setIsOpen={jest.fn()} pDashboardTime={group} pPanelInfo={panel} /></TabsTestRoot>);
    await screen.findByDisplayValue('X.tql');
    await pick('output', 'dashboard-save-tql-output-menu', 'DATA(JSON)');
    expect(await savedScript()).toContain('SELECT 3123500000, 6456500000');
    expect(parse.mock.lastCall?.[6]).toMatchObject(group);
});
