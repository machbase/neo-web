import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Dashboard from './index';
import { useTabBoards } from '@/features/tabs/runtime';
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
