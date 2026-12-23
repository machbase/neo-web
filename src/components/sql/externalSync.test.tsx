import { act, fireEvent, render, screen } from '@testing-library/react';
import { useTabPanels, useTabBoards } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTqlChart } from '@/api/repository/machiot';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import Sql from './index';

jest.mock('@/components/chart', () => () => null);
jest.mock('./result', () => () => null);
jest.mock('@/components/database/targetDatabase', () => ({
    useTabTargetDatabase: () => ({ databases: [], targetDatabase: null }),
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/api/repository/api', () => ({
    postSplitter: async (text: string) => ({
        success: true, data: { statements: text.split('\n').map((line, i) => ({
            text: line, beginLine: i+1, endLine: i+1, isComment: false, env: {},
        })) },
    }),
}));
let mockEditor: any;
let mockProps: any;
jest.mock('@/components/monaco/MonacoEditor', () => ({
    MonacoEditor: (props: any) => {
        mockProps = props;
        if (props.editorRef) props.editorRef.current = mockEditor;
        return <pre data-testid="editor">{props.pText}</pre>;
    },
}));

const location = (line: number) => ({
    position: {lineNumber: line, column: 1},
    selection: { startLineNumber: line, endLineNumber: line, startColumn: 1, endColumn: 1 },
});
it.each([true, false])('Run and shortcut execute the same current statement after a 3-to-1 line overwrite, editor ready=%s', async ready => {
    const initial = { id:'s', name:'q.sql', type:'sql', path:'/', code:'SELECT 1\nSELECT 2\nSELECT 3' };
    const fetch = getTqlChart as jest.Mock;
    fetch.mockReset().mockResolvedValue({data:{success:false,reason:'done'}});
    let line = 3;
    mockEditor = ready ? {
        getValue: () => mockProps.pText, getPosition: () => location(line).position, getSelection: () => location(line).selection,
    } : null;
    let overwrite!: (code: string) => void;
    function Workspace() {
        const [{board, tabMeta}] = useTabPanels(useTabBoards());
        const capture = useExternalOverwrite();
        overwrite = code => capture('/', 'q.sql', true)(code);
        return <Sql pInfo={board} externalSyncRevision={tabMeta.externalSyncRevision} pIsActiveTab
            pHandleSaveModalOpen={jest.fn()} setIsSaveModal={jest.fn()} pSetDragStat={jest.fn()} />;
    }
    render(<TabsTestRoot initialBoards={[initial] as any} initialSelectedTab="s"><Workspace /></TabsTestRoot>);
    act(() => { mockProps.onSelectLine(location(3)); });
    if (ready) {
        line = 2;
        act(() => overwrite('SELECT 4\nSELECT 5\nSELECT 6'));
        await act(async () => { fireEvent.click(screen.getByTestId('sql-run')); });
        expect(fetch.mock.calls[0][0]).toContain('SELECT 5');
        fetch.mockClear();
    }
    line = 1;
    act(() => overwrite('SELECT 99'));
    expect(screen.getByTestId('editor')).toHaveTextContent('SELECT 99');
    await act(async () => { fireEvent.click(screen.getByTestId('sql-run')); });
    await act(async () => { await mockProps.onRunCode(mockProps.pText, location(1)); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toContain('SELECT 99');
    expect(fetch.mock.calls[0][0]).toEqual(fetch.mock.calls[1][0]);
});
