import { act, fireEvent, render, screen } from '@testing-library/react';
import { getTqlChart } from '@/api/repository/machiot';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { createNewBoardTab } from '../mainContent/tabCloseUtils';
import Tql from '../tql';
import { TextExtension } from './TextExtension';

// Keep the actual Monaco wrapper and its lifetime checks. Only the browser
// editor itself (workers and canvas) is replaced with a captured event.
let mockEdit: (value: string) => void;
jest.mock('@monaco-editor/react', () => ({
    __esModule: true,
    useMonaco: () => null,
    default: ({ onChange }: any) => { mockEdit = onChange; return null; },
}));
jest.mock('@/lsp/languages', () => ({}));
jest.mock('@/lsp/monacoProviders', () => ({}));
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => true }));
jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('../tql/ShowVisualization', () => ({ ShowVisualization: () => null }));
jest.mock('../worksheet/Markdown', () => ({ Markdown: ({ pBasePath, isActiveTab }: any) => <span>{pBasePath}|{String(isActiveTab)}</span> }));

beforeEach(() => {
    jest.clearAllMocks();
    global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

function setup(kind: 'html' | 'tql' | 'md', autoRun = false) {
    const editor = { ...createNewBoardTab('owner'), name: 'a b.' + kind, path: '/one/', type: kind, code: 'original', autoRun };
    const draft = { ...createNewBoardTab('other'), name: 'SQL', type: 'sql', code: 'draft', autoRun: true };
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let reader!: ReturnType<typeof useReadTabsTransaction>;
    function Workspace() {
        commands = useTabRuntimeCommands();
        reader = useReadTabsTransaction();
        const props = { ownerTabId: editor.id, pCode: editor.code, pIsActiveTab: false, pHandleSaveModalOpen: jest.fn() };
        return kind === 'tql'
            ? <Tql {...props} pIsSave setIsSaveModal={jest.fn()} pSetDragStat={jest.fn()} />
            : <TextExtension {...props} pLang={kind === 'md' ? 'markdown' : 'html'} setIsOpenModal={jest.fn()} />;
    }
    const view = render(<TabsTestRoot initialBoards={[editor, draft]} initialSelectedTab={draft.id}><Workspace /></TabsTestRoot>);
    return { editor, draft, reader, commands, view };
}

it.each(['html', 'tql'] as const)('routes hidden %s typing and delayed paste to its owner and rejects an obsolete revision', async kind => {
    const { commands, reader, editor, draft } = setup(kind);
    act(() => mockEdit('typed'));
    expect(reader.getBoards().map(b => b.code)).toEqual(['typed', 'draft']);
    const paste = mockEdit;
    act(() => commands.selectTab('owner'));
    act(() => commands.selectTab('other'));
    await act(async () => { await Promise.resolve(); paste('pasted'); });
    expect(reader.getBoards()[0].code).toBe('pasted');
    expect(reader.getBoards()[1]).toEqual(draft);
    act(() => {
        commands.replaceTabById('owner', { ...editor, type: 'sql' });
        commands.replaceTabById('owner', { ...editor, code: 'replacement' });
        paste('obsolete');
    });
    expect(reader.getBoards().map(b => b.code)).toEqual(['replacement', 'draft']);
    expect(reader.getSelectedTabId()).toBe('other');
});

it.each(['html', 'tql'] as const)('uses the current owner path for %s links, never the selected SQL draft', kind => {
    const { commands, editor } = setup(kind);
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    try {
        act(() => { commands.replaceTabById('owner', { ...editor, path: '/moved/' }); });
        const url = window.location.origin + '/db/tql/moved/a%20b.' + kind;
        fireEvent.click(screen.getByTestId(kind + '-copy-link'));
        expect(ClipboardCopy).toHaveBeenCalledWith(url);
        if (kind === 'html') {
            fireEvent.click(screen.getByTestId('html-run'));
            expect(open).toHaveBeenCalledWith(url, url);
        }
        act(() => commands.closeTab('owner'));
        fireEvent.click(screen.getByTestId(kind + '-copy-link'));
        expect(ClipboardCopy).toHaveBeenCalledTimes(1);
    } finally { open.mockRestore(); }
});

it('runs the TQL owner once and leaves the selected tab flag and text alone', async () => {
    (getTqlChart as jest.Mock).mockResolvedValue({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'ok' });
    const { reader, draft } = setup('tql', true);
    await act(async () => {});
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    expect(jest.mocked(getTqlChart).mock.calls[0][0]).toBe('original');
    expect(reader.getBoards()[0].autoRun).toBe(false);
    expect(reader.getBoards()[1]).toEqual(draft);
});

it('passes the markdown owner path and activity explicitly, including moves and local drafts', () => {
    const { editor, commands } = setup('md');
    expect(screen.getByText('/one/a b.md|false')).toBeInTheDocument();
    act(() => { commands.replaceTabById(editor.id, { ...editor, path: '' }); });
    expect(screen.getByText('|false')).toBeInTheDocument();
});
