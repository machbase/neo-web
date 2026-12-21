import { act, fireEvent, render, screen, within } from '@testing-library/react';
import * as runtime from '@/features/tabs/runtime/useTabOwner';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTabBoards, type GBoardListType } from '@/features/tabs/runtime';
import { getTqlChart } from '@/api/repository/machiot';
import { postSplitter } from '@/api/repository/api';
import type { MonacoEditorProps } from '@/components/monaco/MonacoEditor';
import * as monaco from '@/components/monaco/MonacoEditor';
import { decodeWrk, toWorksheetDocument } from '@/features/tabs/codecs/wrkCodec';
import { storeExperiment } from '@/hooks/useExperiment';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { getBoardSaveData } from '@/utils/boardSaveResult';
import i18n from '@/i18n';
import { WorkSheet } from './WorkSheet';

jest.mock('react-tooltip', () => ({ Tooltip: () => null }));
jest.mock('@/components/database/targetDatabase/useTabTargetDatabase', () => ({ useTabTargetDatabase: () => ({ databases: [], targetDatabase: null }) }));
jest.mock('../modal/TimeZoneModal', () => ({ TimeZoneModal: () => null }));
jest.mock('../tql/ShowVisualization', () => ({ ShowVisualization: () => null }));
jest.mock('./Markdown', () => ({ Markdown: ({ pContents, ownerTabId, pBasePath, isActiveTab }: any) => (
    <div data-owner={ownerTabId} data-path={pBasePath} data-active={isActiveTab}>{pContents}</div>
) }));
jest.mock('@/api/repository/api', () => ({ postSplitter: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/lsp/monacoProviders', () => ({}));
jest.mock('@/lsp/languages', () => ({}));

// Exercise the real MonacoEditor wrapper with independent cursor, focus and blur events.
const mockGetPosition = jest.fn(() => ({ lineNumber: 1, column: 3 }));
const mockGetSelection = jest.fn(() => ({ startLineNumber: 1, endLineNumber: 1, startColumn: 3, endColumn: 3 }));
jest.mock('@monaco-editor/react', () => ({
    __esModule: true,
    useMonaco: () => null,
    default: ({ onMount, value }: any) => {
        const { useEffect, useRef } = jest.requireActual('react');
        const events = useRef({});
        useEffect(() => {
            const subscribe = (name: string) => (listener: () => void) => {
                events.current[name] = listener;
                return { dispose: () => { delete events.current[name]; } };
            };
            onMount({
                focus: () => {},
                getPosition: mockGetPosition,
                getSelection: mockGetSelection,
                onDidChangeCursorSelection: subscribe('cursor'),
                onDidFocusEditorText: subscribe('focus'),
                onDidBlurEditorText: subscribe('blur'),
            });
        }, []);
        return <textarea readOnly value={value} onSelect={() => events.current.cursor()}
            onFocus={() => events.current.focus?.()} onBlur={() => events.current.blur()} />;
    },
}));

// Monaco reports the measured line height separately from a user's text change.
let mockLineHeight = 23;
type TestEditorProps = Pick<MonacoEditorProps, 'pText' | 'pLang' | 'setLineHeight'> & { onChange: (text: string) => void };
jest.mock('@/components/monaco/MonacoEditor', () => ({
    __esModule: true,
    MonacoEditor: ({ pText, pLang, onChange, setLineHeight }: TestEditorProps) => {
        const { useEffect } = jest.requireActual('react');
        useEffect(() => setLineHeight?.(mockLineHeight), [pText, setLineHeight]);
        return <textarea aria-label={pLang} value={pText} onChange={(event) => onChange(event.target.value)} />;
    },
}));

function openSheet(data: unknown[], experimentEnabled = false, active = true) {
    storeExperiment(experimentEnabled);
    const sheet = toWorksheetDocument(decodeWrk(JSON.stringify({ data }), { experimentEnabled }));
    let board: GBoardListType = {
        id: 'owner', type: 'wrk', name: 'test.wrk', path: '/', sheet, savedCode: JSON.stringify(sheet),
        code: '', panels: [], range_bgn: '', range_end: '',
    };
    // Count calls at the tab boundary, including writes React would batch into one render.
    const writes = jest.fn();
    const useOwner = runtime.useTabOwner;
    const spy = jest.spyOn(runtime, 'useTabOwner').mockImplementation((id) => {
        const owner = useOwner(id);
        return { ...owner, update: (...args) => { writes(); return owner.update(...args); } };
    });
    function Tab({ selected }: { selected: boolean }) {
        board = useTabBoards()[0];
        return <WorkSheet pIsActiveTab={selected} pId={board.id} pSheet={board.sheet} pHandleSaveModalOpen={jest.fn()} setIsSaveModal={jest.fn()} />;
    }
    const tree = (selected: boolean) => (
        <TabsTestRoot initialBoards={[board]}>
            <Tab selected={selected} />
        </TabsTestRoot>
    );
    const view = render(tree(active));
    return {
        writes,
        board: () => board,
        unmount: () => {
            view.unmount();
            spy.mockRestore();
        },
        select: (selected: boolean) => view.rerender(tree(selected)),
    };
}

beforeAll(() => {
    HTMLElement.prototype.scrollTo = jest.fn();
});

afterEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
    jest.clearAllMocks();
    mockLineHeight = 23;
});

it.each(['focus', 'click'] as const)('runs just the first SQL statement after %s at the same cursor position', async event => {
    jest.spyOn(monaco, 'MonacoEditor').mockImplementation(jest.requireActual('@/components/monaco/MonacoEditor').MonacoEditor);
    const statements = ['SELECT 1', 'SELECT 2'].map((text, i) => ({ text, beginLine: i + 1, endLine: i + 1, isComment: false, env: {} }));
    (postSplitter as jest.Mock).mockResolvedValue({ success: true, data: { statements } });
    (getTqlChart as jest.Mock).mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' }, data: '<table></table>' });
    const contents = 'SELECT 1;\nSELECT 2;';
    const tab = openSheet([{ type: 'sql', contents }]);
    const editor = within(screen.getByTestId('monaco-editor')).getByRole('textbox');
    fireEvent.select(editor);
    fireEvent.blur(editor);
    mockGetPosition.mockClear();
    mockGetSelection.mockClear();
    fireEvent[event](editor);
    const run = within(screen.getByTestId('cell-0')).getByRole('button', { name: 'Run code' });
    fireEvent.mouseDown(run);
    fireEvent.blur(editor);
    await act(async () => { fireEvent.click(run); });
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    expect(jest.mocked(getTqlChart).mock.calls[0][0]).toContain('SELECT 1');
    expect(mockGetPosition).toHaveBeenCalledTimes(1);
    expect(mockGetSelection).toHaveBeenCalledTimes(1);
    expect(tab.writes).not.toHaveBeenCalled();
});

it.each([true, false])('shows an editable empty worksheet without writing to the tab (experimentEnabled=%s)', (experimentEnabled) => {
    const tab = openSheet([], experimentEnabled);
    const editor = screen.getByRole('textbox', { name: 'markdown' });
    expect(tab.writes).not.toHaveBeenCalled();
    expect(tab.board().sheet).toEqual([]);
    expect(isBoardSaved(tab.board())).toBe(true);
    fireEvent.change(editor, { target: { value: 'first edit' } });
    expect(tab.writes).toHaveBeenCalledTimes(1);
    expect(tab.board().sheet).toEqual([{ type: 'mrk', contents: 'first edit' }]);
    expect(isBoardSaved(tab.board())).toBe(false);
});

it('shows chat as markdown and edits only the chosen ID-less sibling', () => {
    const chat = { type: 'chat', contents: 'hello', history: [{ from: 'user' }], extra: 12 };
    const sql = { type: 'sql', contents: 'select 1', height: 160, lineHeight: 20, custom: true };
    const tab = openSheet([chat, sql]);
    const original = tab.board().sheet?.[0];
    expect(screen.getByRole('textbox', { name: 'markdown' })).toHaveValue('hello');
    const editor = screen.getByRole('textbox', { name: 'sql' });
    expect(tab.writes).not.toHaveBeenCalled();
    mockLineHeight = 25;
    fireEvent.change(editor, { target: { value: 'select 2' } });
    expect(tab.writes).toHaveBeenCalledTimes(1);
    expect(tab.board().sheet).toEqual([chat, { ...sql, contents: 'select 2' }]);
    expect(tab.board().sheet?.[0]).toBe(original);
    expect(getBoardSaveData(tab.board())).toEqual({ data: tab.board().sheet });
    fireEvent.change(screen.getByDisplayValue('hello'), { target: { value: 'updated' } });
    expect(tab.board().sheet?.[0]).toEqual({ ...chat, contents: 'updated' });
});

it('translates the selected SQL result mode without changing the cell or running SQL', async () => {
    const sql = { type: 'sql', contents: 'select 1', extra: { keep: true } };
    const tab = openSheet([sql]);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(tab.writes).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '간단히' }));
        fireEvent.click(screen.getByText('결과 전체 보기'));
        expect(screen.getByRole('button', { name: '전체' })).toBeInTheDocument();
        expect(tab.board().sheet).toEqual([{ ...sql, brief: false }]);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByRole('button', { name: 'all' })).toBeInTheDocument();
        expect(tab.writes).toHaveBeenCalledTimes(1);
        expect(postSplitter).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('changes language, result mode and collapse separately without adding editor defaults', () => {
    const note = { type: 'mrk', contents: 'select 1', extra: { keep: true } };
    const tab = openSheet([note]);
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    fireEvent.click(screen.getByRole('button', { name: 'SQL' }));
    const sql = { ...note, type: 'sql' };
    expect(tab.board().sheet).toEqual([sql]);
    fireEvent.click(screen.getByRole('button', { name: 'brief' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show result all' }));
    expect(tab.board().sheet).toEqual([{ ...sql, brief: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(tab.board().sheet).toEqual([{ ...sql, brief: false, minimal: true }]);
    expect(tab.writes).toHaveBeenCalledTimes(3);
    expect(postSplitter).not.toHaveBeenCalled();
});

it('deletes only the ID-less valid cell, keeping its damaged neighbor and error card', () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { contents: { bad: true }, extra: 'keep' };
    const tab = openSheet([{ type: 'mrk', contents: 'remove' }, broken]);
    const original = tab.board().sheet?.[1];
    const card = screen.getByText("Can't load this cell.");
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(tab.board().sheet).toEqual([broken]);
    expect(tab.board().sheet?.[0]).toBe(original);
    expect(screen.getByText("Can't load this cell.")).toBe(card);
    expect(report.mock.calls.filter(([label]) => label === '[WorksheetLoad]')).toHaveLength(1);
});

const shell = { type: 'shell', contents: 'echo test', minimal: true };
const response = { status: 200, data: { success: true, data: { rows: ['echo test', 'test', ''] } } };

it('inserts and moves a cell above a collapsed ID-less Shell without remounting or running Shell again', async () => {
    (getTqlChart as jest.Mock).mockResolvedValue(response);
    const first = { type: 'mrk', contents: 'first' };
    const tab = openSheet([first, shell]);
    const output = await screen.findByText('echo test', { selector: 'pre' });
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    const firstCell = screen.getByDisplayValue('first').closest('.worksheet-editor-wrapper') as HTMLElement;
    fireEvent.click(within(firstCell).getByRole('button', { name: 'Add to down' }));
    expect(tab.board().sheet).toEqual([first, expect.objectContaining({ type: 'mrk' }), shell]);
    expect(screen.getByText('echo test', { selector: 'pre' })).toBe(output);
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    fireEvent.click(within(firstCell).getByRole('button', { name: 'Move to down' }));
    fireEvent.click(within(firstCell).getByRole('button', { name: 'Move to down' }));
    expect(tab.board().sheet).toEqual([expect.objectContaining({ type: 'mrk' }), shell, first]);
    expect(screen.getByText('echo test', { selector: 'pre' })).toBe(output);
    expect(getTqlChart).toHaveBeenCalledTimes(1);
});

it('tracks Run all by cell when the queued Shell moves ahead of the one still running', async () => {
    let finish!: (result: typeof response) => void;
    const pending = new Promise<typeof response>((resolve) => { finish = resolve; });
    (getTqlChart as jest.Mock).mockReturnValueOnce(pending).mockResolvedValue(response);
    const first = { type: 'shell', contents: 'echo first' };
    const second = { type: 'shell', contents: 'echo second' };
    const tab = openSheet([first, second]);
    fireEvent.click(screen.getByTestId('run-all'));
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('stop-all')).toBeInTheDocument();
    const cell = screen.getByDisplayValue('echo second').closest('.worksheet-editor-wrapper') as HTMLElement;
    fireEvent.click(within(cell).getByRole('button', { name: 'Move to upper' }));
    expect(tab.board().sheet).toEqual([second, first]);
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    await act(async () => finish(response));
    expect(jest.mocked(getTqlChart).mock.calls.map(([query]) => query)).toEqual([
        expect.stringContaining(first.contents), expect.stringContaining(second.contents),
    ]);
    expect(screen.getByTestId('run-all')).toBeInTheDocument();
    expect(tab.writes).toHaveBeenCalledTimes(1);
});

it('skips only a deleted queued cell during Run all without re-running the head cell or passing an unreadable slot', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    let finishA!: (result: typeof response) => void;
    (getTqlChart as jest.Mock)
        .mockReturnValueOnce(new Promise<typeof response>((resolve) => { finishA = resolve; }))
        .mockResolvedValue(response);
    const a = { id: 'a', type: 'shell', contents: 'echo A' };
    const b = { id: 'b', type: 'shell', contents: 'echo B' };
    const c = { id: 'c', type: 'shell', contents: 'echo C' };
    const tab = openSheet([a, b, c]);

    fireEvent.click(screen.getByTestId('run-all'));
    expect(getTqlChart).toHaveBeenCalledTimes(1);

    // Delete queued cell B while A is still in flight; A must NOT re-run and C must run next.
    const cellB = screen.getByDisplayValue('echo B').closest('.worksheet-editor-wrapper') as HTMLElement;
    fireEvent.click(within(cellB).getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(tab.board().sheet).toEqual([a, c]);
    expect(getTqlChart).toHaveBeenCalledTimes(1);

    await act(async () => finishA(response));
    expect(jest.mocked(getTqlChart).mock.calls.map(([query]) => query)).toEqual([
        expect.stringContaining('echo A'), expect.stringContaining('echo C'),
    ]);
    expect(screen.getByTestId('run-all')).toBeInTheDocument();
    tab.unmount();

    // Deleting a queued cell before an unreadable slot still stops at the unreadable slot.
    jest.mocked(getTqlChart).mockReset();
    let finishA2!: (result: typeof response) => void;
    (getTqlChart as jest.Mock)
        .mockReturnValueOnce(new Promise<typeof response>((resolve) => { finishA2 = resolve; }))
        .mockResolvedValue(response);
    const tab2 = openSheet([a, b, null, c]);
    fireEvent.click(screen.getByTestId('run-all'));
    const cellB2 = screen.getByDisplayValue('echo B').closest('.worksheet-editor-wrapper') as HTMLElement;
    fireEvent.click(within(cellB2).getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByTestId('confirm'));
    await act(async () => finishA2(response));
    expect(jest.mocked(getTqlChart).mock.calls.map(([query]) => query)).toEqual([
        expect.stringContaining('echo A'),
    ]);
    expect(screen.getByTestId('run-all')).toBeInTheDocument();
    tab2.unmount();
});

it('only persists height and the current measured line height on an actual drag, then reopens at that size', () => {
    const cell = { type: 'mrk', contents: 'note', height: 180, lineHeight: 20 };
    const tab = openSheet([cell]);
    const editor = screen.getByDisplayValue('note');
    const wrapper = editor.closest('.editor') as HTMLElement;
    const handle = document.querySelector('.drag-handle') as HTMLElement;
    expect(tab.writes).not.toHaveBeenCalled();
    mockLineHeight = 24;
    fireEvent.change(editor, { target: { value: 'new note' } });
    const edited = { ...cell, contents: 'new note' };
    expect(tab.board().sheet).toEqual([edited]);
    expect(tab.writes).toHaveBeenCalledTimes(1);
    expect(wrapper.style.height).toBe('216px');
    fireEvent.mouseDown(handle, { clientY: 100 });
    fireEvent.mouseUp(document, { clientY: 100 });
    fireEvent.mouseDown(handle, { clientY: 100 });
    fireEvent.mouseMove(document, { clientY: 137 });
    expect(tab.writes).toHaveBeenCalledTimes(1);
    fireEvent.mouseUp(document, { clientY: 137 });
    expect(tab.writes).toHaveBeenCalledTimes(2);
    expect(tab.board().sheet).toEqual([{ ...edited, height: 253, lineHeight: 24 }]);
    const saved = getBoardSaveData(tab.board());
    tab.unmount();
    const reopened = openSheet(saved.data);
    expect(screen.getByDisplayValue('new note').closest('.editor')).toHaveStyle({ height: '253px' });
    expect(reopened.writes).not.toHaveBeenCalled();
    expect(isBoardSaved(reopened.board())).toBe(true);
});

it('measures the visible line on drag when a collapsed editor had no line to measure at mount', () => {
    mockLineHeight = 0;
    const tab = openSheet([{ type: 'mrk', contents: 'note', minimal: true }]);
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const line = document.createElement('div');
    line.className = 'view-line';
    line.style.height = '22px';
    screen.getByDisplayValue('note').closest('.editor')!.appendChild(line);
    fireEvent.mouseDown(document.querySelector('.drag-handle')!, { clientY: 100 });
    fireEvent.mouseMove(document, { clientY: 115 });
    fireEvent.mouseUp(document, { clientY: 115 });
    expect(tab.board().sheet).toEqual([{ type: 'mrk', contents: 'note', minimal: false, height: 215, lineHeight: 22 }]);
});

it('stops Run all at an unreadable slot and can delete that slot alone', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const a = { id: 'same', type: 'mrk', contents: 'first' };
    const b = { ...a, contents: 'last' };
    const tab = openSheet([a, null, b]);
    fireEvent.click(screen.getByTestId('run-all'));
    expect(screen.getByTestId('result')).toHaveTextContent('first');
    expect(screen.getByTestId('run-all')).toBeInTheDocument();
    expect(tab.writes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('delete-cell'));
    fireEvent.click(screen.getByTestId('cancel'));
    expect(tab.board().sheet).toEqual([a, null, b]);
    fireEvent.click(screen.getByTestId('delete-cell'));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(tab.board().sheet).toEqual([a, b]);
});

it.each([
    ['sql', 'select 1'],
    ['tql', 'FAKE(once(1))\nJSON()'],
    ['shell', shell.contents],
])('defers collapsed %s until the first activation and only runs it once', async (type, contents) => {
    (postSplitter as jest.Mock).mockResolvedValue({
        success: true,
        data: { statements: [{ beginLine: 1, endLine: 1, isComment: false, env: {}, text: contents }] },
    });
    (getTqlChart as jest.Mock).mockResolvedValue(type === 'sql'
        ? { status: 200, headers: { 'content-type': 'text/html' }, data: '<table><tbody><tr><td>1</td></tr></tbody></table>' }
        : { ...response, headers: { 'content-type': 'application/json' } });
    const tab = openSheet([{ type, minimal: true, contents }], false, false);
    expect(postSplitter).not.toHaveBeenCalled();
    expect(getTqlChart).not.toHaveBeenCalled();
    await act(async () => tab.select(true));
    tab.select(false);
    tab.select(true);
    expect(postSplitter).toHaveBeenCalledTimes(type === 'sql' ? 1 : 0);
    expect(getTqlChart).toHaveBeenCalledTimes(1);
    expect(tab.writes).not.toHaveBeenCalled();
});

it('forwards the worksheet path, owner and activation to its markdown cells', () => {
    const tab = openSheet([{ type: 'mrk', contents: 'owner text', minimal: true }], false, false);
    const preview = () => screen.getByText('owner text', { selector: 'div[data-owner]' });
    expect(preview()).toHaveAttribute('data-owner', 'owner');
    expect(preview()).toHaveAttribute('data-path', '/test.wrk');
    expect(preview()).toHaveAttribute('data-active', 'false');
    tab.select(true);
    expect(preview()).toHaveAttribute('data-active', 'true');
    expect(tab.writes).not.toHaveBeenCalled();
});

it.each(['old', ''])('preserves an immediate undo before re-render without corrupting saved data or neighbor cells (initial=%j)', (initial) => {
    const chatCell = { type: 'chat', contents: 'keep', history: [{ from: 'user' }] };
    let emitChange!: (value: string | undefined) => void;
    jest.spyOn(monaco, 'MonacoEditor').mockImplementation(({ pText, pLang, onChange }: any) => {
        if (pLang === 'sql') emitChange = onChange;
        return <textarea aria-label={pLang} readOnly value={pText} />;
    });
    const tab = openSheet([{ type: 'sql', contents: initial }, chatCell]);
    act(() => {
        emitChange('changed');
        emitChange(initial);
    });
    expect(screen.getByLabelText('sql')).toHaveValue(initial);
    expect(getBoardSaveData(tab.board())).toEqual({ data: [{ type: 'sql', contents: initial }, chatCell] });
    expect(isBoardSaved(tab.board())).toBe(true);
});
