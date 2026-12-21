import {act, fireEvent, render, screen} from '@testing-library/react';
import { TabsTestRoot, withConfirmedBaseline } from '@/features/tabs/runtime/testUtils';
import { useTabBoards, useTabRuntimeCommands } from '@/features/tabs/runtime';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { removeRecentFile, useRecentFiles } from '@/utils/recentFiles';
import { captureFileObservation } from '@/api/repository/fileWriteQueue';
import {loadBoardFromFile} from '@/components/side/FileExplorer/loadBoardFromFile';
import NewBoard from './index';

jest.mock('@/components/side/FileExplorer/loadBoardFromFile', () => ({
    ...jest.requireActual('@/components/side/FileExplorer/loadBoardFromFile'),
    loadBoardFromFile: jest.fn(),
}));
jest.mock('@/utils/recentFiles', () => ({useRecentFiles: jest.fn(() => [{name: 'recent.sql', path: '/', openedAt: 1}]), recordRecentFile: jest.fn(), removeRecentFile: jest.fn()}));
jest.mock('./layout/useNewTabLayout', () => ({useNewTabLayout: () => ({nodes: [], save: jest.fn(), refresh: async () => ({ok: true, nodes: [{id: 'recent', kind: 'section', title: 'Recent', children: []}]})})}));
jest.mock('./groups/useNewTabGroups', () => ({useNewTabGroups: () => ({groups: [], isPartial: false, saveGroup: jest.fn(), deleteGroup: jest.fn()})}));
jest.mock('./widgetAccess', () => ({useStatzAccess: () => 'no', isWidgetAvailable: () => true}));
jest.mock('@/components/side/Shell/useOpenShellCreate', () => ({useOpenShellCreate: () => jest.fn()}));
jest.mock('./layout/LayoutBoard', () => ({LayoutBoard: ({pNodes, pOnChange, pRenderWidget}: any) => pNodes.length
    ? <input aria-label="title" value={pNodes[0].title} onChange={e => pOnChange([{...pNodes[0], title: e.target.value}])} />
    : pRenderWidget({type: 'recent', size: 4})}));

let latest: any[], setBoards: (value: any) => void;
const placeholder = {id: 'placeholder', type: 'new', name: 'New', path: '', code: '', savedCode: ''};
const source = {id: 'source', type: 'sql', name: 'source.sql', path: '/', code: 'FIRST STORED', savedCode: 'FIRST STORED'};
const keep = {id: 'keep', type: 'sql', name: 'SQL', path: '', code: 'KEEP DRAFT', savedCode: ''};
function App() {
    const boards = useTabBoards(); latest = boards; setBoards = useTabRuntimeCommands().updateBoards;
    return boards.some(board => board.id === placeholder.id && board.type === 'new')
        ? <NewBoard ownerTabId={placeholder.id} pExtentionList={[]} setIsOpenModal={jest.fn()} pGetInfo={jest.fn()} /> : <span>another editor</span>;
}

// The browser keeps one actual Recent-entry workflow. Placeholder ownership,
// late errors and closing/type-changing the tab are component state transitions.
for (const action of ['active', 'edited', 'closed']) {
    it.each(['success', 'missing', 'transport'])(`Recent ${action} ignores stale %s completion without losing other tabs`, async outcome => {
        let release!: (value: any) => void;
        jest.mocked(loadBoardFromFile).mockImplementation(() => new Promise(resolve => {release = resolve;}));
        render(<TabsTestRoot initialBoards={[source, placeholder, keep] as any} initialSelectedTab={placeholder.id}><App /></TabsTestRoot>);
        fireEvent.click(screen.getByTestId('recent-%2Frecent.sql'));
        expect(loadBoardFromFile).toHaveBeenCalledWith({name: 'recent.sql', path: '/', openedAt: 1}, placeholder.id);
        const edited = {...placeholder, type: 'sql', code: 'NEW EDITED CONTENT'};
        if (action !== 'active') act(() => setBoards((boards: any[]) => [
            ...boards.filter(board => board.id !== placeholder.id), ...(action === 'edited' ? [edited] : []), {...keep, id: 'later-draft'},
        ]));
        const before = latest;
        const board = {...source, id: placeholder.id, name: 'recent.sql', code: 'CURRENT FILE', savedCode: 'CURRENT FILE'};
        await act(async () => release(outcome === 'success' ? {board, observation: captureFileObservation()} : {error: 'read failed', transport: outcome === 'transport'}));
        expect(latest.find(board => board.id === source.id)).toEqual(source);
        expect(latest.find(board => board.id === keep.id)).toEqual(keep);
        if (action === 'active' && outcome === 'success') expect(latest.find(item => item.id === placeholder.id)).toEqual(withConfirmedBaseline(board));
        else expect(latest).toEqual(before);
    });
}

it('keeps the Customize draft and Done after a late Recent response', async () => {
    let release!: (value: any) => void;
    jest.mocked(loadBoardFromFile).mockImplementation(() => new Promise(resolve => {release = resolve;}));
    render(<TabsTestRoot initialBoards={[placeholder, keep] as any}><App /></TabsTestRoot>);
    fireEvent.click(screen.getByTestId('recent-%2Frecent.sql'));
    fireEvent.click(screen.getByTestId('new-board-customize'));
    fireEvent.change(await screen.findByLabelText('title'), {target: {value: 'Keep this draft'}});
    await act(async () => release({board: {...source, id: placeholder.id, name: 'recent.sql'}}));
    expect(screen.getByTestId('new-board-done')).toBeVisible();
    expect(screen.getByLabelText('title')).toHaveValue('Keep this draft');
    expect(latest).toEqual([placeholder, keep]);
});

it('최근 파일 읽기 중 언어를 바꿔도 손상된 파일은 목록과 탭에 그대로 둔다', async () => {
    jest.mocked(removeRecentFile).mockClear();
    jest.mocked(useRecentFiles).mockReturnValueOnce([{ name: 'recent.DSH', path: '/', openedAt: 1 }]);
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    let finish!: () => void;
    jest.mocked(loadBoardFromFile).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ error: 'unexpected token', invalid: true });
    }));
    try {
        render(<TabsTestRoot initialBoards={[placeholder, keep] as any} initialSelectedTab={placeholder.id}><App /></TabsTestRoot>);
        fireEvent.click(screen.getByTestId('recent-%2Frecent.DSH'));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { finish(); });
        expect(error).toHaveBeenCalledWith('/recent.DSH 파일이 손상되어 열 수 없습니다: unexpected token', expect.objectContaining({ testId: 'new-board-open-file-error-toast' }));
        expect(removeRecentFile).not.toHaveBeenCalled();
        expect(latest).toEqual([placeholder, keep]);
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
