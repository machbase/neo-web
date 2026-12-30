import { act, render, screen } from '@testing-library/react';
import { beginBoardSave, queueFileWrite } from '@/api/repository/fileWriteQueue';
import MainContent from '@/components/mainContent/MainContent';
import { FileExplorer } from '@/components/side/FileExplorer';
import { useBoardSave } from '@/components/tagAnalyzer/board/useBoardSave';
import type { BoardInfo } from '@/components/tagAnalyzer/board/boardModel';
import { createTazBoardSnapshot } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import { applyFileSaveResult } from '@/utils/boardSaveResult';
import { useTabRuntimeCommands, type GBoardListType } from '..';
import { TabsTestRoot } from '../testUtils';

const mockRenders = new Map<string, number>();
function mockCount(key: string) {
    mockRenders.set(key, (mockRenders.get(key) ?? 0) + 1);
}

// 실제 목록과 패널을 거친다. Profiler는 부모가 그대로여도 자식 구독으로 인한 갱신을 센다.
jest.mock('@/design-system/components/Tabs/Tab', () => {
    const Tab = jest.requireActual('@/design-system/components/Tabs/Tab').default;
    const { Profiler } = jest.requireActual('react');
    return (props: any) => (
        <Profiler id={'tab-' + (props.tabId ?? props.pBoard.id)} onRender={mockCount}><Tab {...props} /></Profiler>
    );
});
jest.mock('@/components/side/FileExplorer/OpenFile', () => {
    const OpenFile = jest.requireActual('@/components/side/FileExplorer/OpenFile').default;
    const { Profiler } = jest.requireActual('react');
    return (props: any) => (
        <Profiler id={'row-' + (props.tabId ?? props.pBoard.id)} onRender={mockCount}><OpenFile {...props} /></Profiler>
    );
});
// MainContent always calls useMoveTab. Authentication now lives above the lazy routes.
jest.mock('@/hooks/useMoveTab', () => {
    const useMoveTab = jest.requireActual('@/hooks/useMoveTab').default;
    return (callback: (index: number) => void) => {
        mockCount('main');
        return useMoveTab(callback);
    };
});
jest.mock('@/components/database/targetDatabase/useTargetDatabases', () => ({ useTargetDatabases: () => ({ databases: [] }) }));
jest.mock('@/api/repository/fileTree', () => ({
    getFiles: async () => ({ success: true, data: { name: '/', isDir: true, children: [] } }),
}));

// 29개 모두 이미 열어 본 편집기처럼 숨은 상태에서도 실제 저장 훅을 마운트한다.
function MockEditor({ board }: { board: BoardInfo }) {
    mockCount('editor-' + board.id);
    useBoardSave({ board, isActive: false, applySaveResult: () => {}, onSavedBoard: () => {}, onFileSaved: async () => {} });
    return null;
}
jest.mock('@/components/mainContent/TabContentRendererMap', () => ({
    tabContentKind: (board: GBoardListType) => board.type,
    TabContentRendererMap: {
        sql: ({ board }: { board: GBoardListType }) => {
            mockCount('panel-sql');
            return <output>{board.code}</output>;
        },
        taz: ({ board }: { board: BoardInfo }) => {
            mockCount('panel-' + board.id);
            return <MockEditor board={board} />;
        },
    },
}));

test('SQL 탭에 20회 입력하고 저장해도 숨은 TAZ 탭 29개의 두 목록과 편집기는 갱신되지 않는다', async () => {
    const sql = { id: 'sql', type: 'sql', path: '/', name: 'query.sql', code: '', savedCode: '', panels: [], range_bgn: '', range_end: '' };
    const hidden = Array.from({ length: 29 }, (_, index) => ({
        ...sql, ...createTazBoardSnapshot({
            id: 'taz-' + index, type: 'taz', path: '/', name: index + '.taz', code: '', panels: [], savedCode: false,
            boardTimeRange: { start: 'now-1h', end: 'now' }, boardNumericRange: { start: '', end: '' },
        }),
    }));
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    function Workspace() {
        commands = useTabRuntimeCommands();
        return <><MainContent /><FileExplorer pDisplay pGetInfo={() => {}} /></>;
    }
    await act(async () => {
        render(<TabsTestRoot initialBoards={[sql, ...hidden]} initialSelectedTab="sql"><Workspace /></TabsTestRoot>);
    });
    const watched = ['main', ...hidden.flatMap(({ id }) => ['tab-', 'row-', 'panel-', 'editor-'].map(prefix => prefix + id))];
    for (const key of watched) expect(mockRenders.get(key)).toBeGreaterThan(0);
    const extra = () => Object.fromEntries(watched.filter(key => mockRenders.has(key)).map(key => [key, mockRenders.get(key)]));

    mockRenders.clear();
    for (let i = 0; i < 20; i++) {
        act(() => { commands.updateBoards(boards => boards.map(b => b.id === sql.id ? { ...b, code: b.code + 'x' } : b)); });
    }
    expect(screen.getByRole('status')).toHaveTextContent('x'.repeat(20));
    expect(mockRenders.get('panel-sql')).toBe(20);
    expect(screen.getByTestId('main-tab-sql')).toHaveAttribute('data-file-state', 'unsaved');
    const typing = extra();

    mockRenders.clear();
    let action!: ReturnType<typeof beginBoardSave>;
    act(() => { action = beginBoardSave(sql.id); });
    await act(async () => {
        await queueFileWrite('/query.sql', async () => ({ success: true }), {
            onResult: () => { commands.updateBoards(boards => applyFileSaveResult(boards, sql, 'sql', 'x'.repeat(20))); },
        });
    });
    act(() => action.finish());
    expect(screen.getByTestId('main-tab-sql')).toHaveAttribute('data-file-state', 'saved');
    expect(mockRenders.get('tab-sql')).toBeGreaterThan(0);
    expect(mockRenders.get('row-sql')).toBeGreaterThan(0);
    expect({ typing, saving: extra() }).toEqual({ typing: {}, saving: {} });

    // 숨은 편집기의 구독도 살아 있다. 자기 파일이 저장될 때만 반응한다.
    mockRenders.clear();
    act(() => { action = beginBoardSave(hidden[0].id); });
    expect(screen.getByTestId('main-tab-taz-0')).toHaveAttribute('data-file-state', 'unsaved');
    act(() => action.finish());
    expect(screen.getByTestId('main-tab-taz-0')).toHaveAttribute('data-file-state', 'saved');
    expect(Object.keys(extra()).sort()).toEqual(['editor-taz-0', 'row-taz-0', 'tab-taz-0']);
});
