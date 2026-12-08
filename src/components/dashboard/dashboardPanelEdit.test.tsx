import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Dashboard from './index';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { requestRegistry } from '@/extensions/registryQuery';
import { loadExtensionModule } from '@/extensions/moduleLoader';
import type { ExtensionPanelProps } from '@/extensions/types';
import { useBoardActive, useBoardRefresh, useBoardTime, usePanel } from '@machbase/neo-web';

jest.mock('@/extensions/moduleLoader', () => ({ loadExtensionModule: jest.fn() }));
import { useTabBoards, useTabRuntimeCommands, useSelectedTabId } from '@/features/tabs/runtime';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';
import { getTqlScripts } from '@/api/repository/machiot';
import toast from 'react-hot-toast';

jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/components/tql/ShowVisualization', () => ({ ShowVisualization: () => null }));
jest.mock('@/api/repository/machiot', () => ({
    getRollupTableList: jest.fn(async () => []),
    getTqlScripts: jest.fn(async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'data' })),
}));
jest.mock('@/api/repository/api', () => ({ getTableList: jest.fn(async () => ({ success: false })), getFileList: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => false }));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn(async () => ({})) }));
jest.mock('@/hooks/useBoardFileSave', () => ({ useBoardFileSave: () => jest.fn() }));

function dashboard() {
    const panel = (id: string) => ({ id, type: 'Tql chart', title: id, tqlInfo: { path: id + '.tql', params: [] } });
    const board = CheckDataCompatibility(JSON.stringify({ id: 'board', path: '/', type: 'dsh', name: 'board.dsh', dashboard: {
        title: 'Board', panels: [panel('chart'), panel('sibling')], syncGroups: [{ id: 'A', name: 'A', panelIds: ['chart', 'broken'] }],
    } }), 'dsh');
    board.dashboard.panels.push({ id: 'broken', title: 'Broken', type: 'Unknown' });
    function Board() {
        const current = useTabBoards()[0];
        return <><output data-testid="board-state">{JSON.stringify(current.dashboard)}</output>
            <Dashboard pInfo={current} pWidth={900} pDragStat={false} pSetIsSaveModal={() => {}} /></>;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><Board /></TabsTestRoot>);
    return () => JSON.parse(screen.getByTestId('board-state').textContent!);
}

test('an edit save re-queries only the changed chart with its new settings, retaining ID and group', async () => {
    const data = dashboard();
    const panel = await screen.findByTestId('panel-chart');
    await waitFor(() => expect(getTqlScripts).toHaveBeenCalledWith('sibling.tql?'));
    const count = (path: string) => jest.mocked(getTqlScripts).mock.calls.filter(([request]) => request === path).length;
    const siblings = count('sibling.tql?');
    fireEvent.click(within(panel).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    const editor = await screen.findByTestId('dashboard-panel-editor');
    fireEvent.change(await within(editor).findByTestId('tql-path'), { target: { value: 'edited.tql' } });
    expect(count('edited.tql?')).toBe(0);
    fireEvent.click(within(editor).getByTestId('save'));
    await waitFor(() => expect(count('edited.tql?')).toBe(1));
    expect(count('sibling.tql?')).toBe(siblings);
    expect(data().panels[0]).toMatchObject({ id: 'chart', tqlInfo: { path: 'edited.tql' } });
    expect(data().syncGroups[0].panelIds).toContain('chart');
    toast.remove();
});

test('confirming Delete on an unreadable panel removes its group membership', async () => {
    const data = dashboard();
    const broken = await screen.findByTestId('panel-broken');
    fireEvent.click(within(broken).getByTestId('delete-panel'));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(data().panels.map((panel: any) => panel.id)).toEqual(['chart', 'sibling']);
    expect(data().syncGroups[0].panelIds).toEqual(['chart']);
});

test('the first extension on an empty board receives board time without redrawing its static sibling or header', async () => {
    const board = CheckDataCompatibility(JSON.stringify({ id: 'board', name: 'empty.dsh', path: '/', type: 'dsh',
        dashboard: { panels: [], timeRange: { start: 1000, end: 3000, refresh: 'Off' } } }), 'dsh');
    const modulePath = './probe.mjs';
    const url = '/public/.neo-extensions-assets/probe/probe.' + 'a'.repeat(64) + '.mjs';
    const record = { apiVersion: 1, published: true, assets: { [modulePath]: url }, previousAssets: [],
        features: { dashboard: { panels: [{ panelType: 'probe', module: modulePath, label: 'Probe' }] } } };
    jest.mocked(requestRegistry).mockResolvedValue({ success: true, data: { rows: [JSON.stringify({
        marker: REGISTRY_COMPLETION, ok: true, entries: [{ installName: 'probe', record }], diagnostics: [],
    })] } });
    const readStatic = jest.fn();
    const manual = jest.fn();
    const refreshRenders = jest.fn();
    function RefreshOnly() {
        refreshRenders();
        useBoardRefresh(manual);
        return null;
    }
    function Clock() {
        const { surface } = usePanel();
        return <><output>{JSON.stringify(useBoardTime())}</output><span>{surface}/{String(useBoardActive())}</span></>;
    }
    function View({ settings }: ExtensionPanelProps) {
        if (settings.static) { readStatic(); return <><span>Static</span><RefreshOnly /></>; }
        return <Clock />;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { View } });
    function Workbench() {
        const boards = useTabBoards();
        const selected = useSelectedTabId();
        const { updateBoards, selectTab: setSelected } = useTabRuntimeCommands();
        const add = () => updateBoards(boards => [{ ...boards[0], dashboard: { ...boards[0].dashboard, panels: ['clock', 'static'].map(id => ({
            id, type: 'Extension', extension: { installName: 'probe', typeId: 'probe', settings: { static: id === 'static' } },
        })) } }, ...boards.slice(1)]);
        return <><button onClick={() => setSelected(selected === board.id ? 'other' : board.id)}>Switch tab</button><button onClick={add}>Insert panels</button><Dashboard pInfo={boards[0]} pWidth={900} /></>;
    }
    render(<TabsTestRoot initialBoards={[board, { ...board, id: 'other', name: 'other.dsh' }]}><Workbench /></TabsTestRoot>);
    await screen.findByTestId('create-first-panel');
    fireEvent.click(screen.getByText('Insert panels'));
    await screen.findByText('{"start":1000,"end":3000}');
    const calls = readStatic.mock.calls.length;
    const refreshCalls = refreshRenders.mock.calls.length;
    const header = within(screen.getByTestId('panel-static')).getByTestId('custom-range-dot');
    const id = header.id; // PanelHeader generates a fresh DOM id on each render.
    fireEvent.click(screen.getByRole('button', { name: 'TIME next' }));
    await screen.findByText('{"start":2000,"end":4000}');
    fireEvent.click(screen.getByTestId('refresh'));
    await act(async () => {});
    expect(header.id).toBe(id);
    expect(manual).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('refresh'));
    await act(async () => {});
    expect(manual).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText('Switch tab'));
    expect(screen.getByText('main/false')).toBeVisible();
    fireEvent.click(screen.getByText('Switch tab'));
    expect(screen.getByText('main/true')).toBeVisible();
    fireEvent.click(within(screen.getByTestId('panel-clock')).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    const editor = await screen.findByTestId('dashboard-panel-editor');
    expect(screen.getByText('main/false')).toBeVisible();
    expect(await within(editor).findByText('preview/true')).toBeVisible();
    fireEvent.click(screen.getByText('Switch tab'));
    expect(within(editor).getByText('preview/false')).toBeVisible();
    fireEvent.click(screen.getByText('Switch tab'));
    fireEvent.click(within(editor).getByTestId('discard'));
    expect(screen.getByText('main/true')).toBeVisible();
    expect(manual).toHaveBeenCalledTimes(2);
    expect(refreshRenders).toHaveBeenCalledTimes(refreshCalls);
    expect(readStatic).toHaveBeenCalledTimes(calls);

    // Editing an extension panel title and saving keeps its mounted DOM element intact (no player remount).
    const mountedClock = within(screen.getByTestId('panel-clock')).getByRole('status');
    fireEvent.click(within(screen.getByTestId('panel-clock')).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    const editModal = await screen.findByTestId('dashboard-panel-editor');
    fireEvent.change(within(editModal).getByTestId('title'), { target: { value: 'Renamed Clock' } });
    fireEvent.click(within(editModal).getByTestId('save'));
    await waitFor(() => expect(screen.queryByTestId('dashboard-panel-editor')).toBeNull());
    expect(within(screen.getByTestId('panel-clock')).getByRole('status')).toBe(mountedClock);
});
