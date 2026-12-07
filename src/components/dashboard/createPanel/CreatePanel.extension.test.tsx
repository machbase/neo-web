import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useTabRuntimeCommands, useReadTabsTransaction } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import CreatePanel from './CreatePanel';
import { getTableList } from '@/api/repository/api';
import { requestRegistry } from '@/extensions/registryQuery';
import { notifyRegistryChange } from '@/extensions/registryChanges';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { loadExtensionModule } from '@/extensions/moduleLoader';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';
import { getBoardSaveData } from '@/utils/boardSaveResult';
import { usePanel, usePanelTime } from '@machbase/neo-web';
import { BoardTimeGroups } from '../extensions/BoardTimeGroups';
import type { ExtensionEditorProps, ExtensionPanelProps } from '@/extensions/types';

const mockSave = jest.fn();
jest.mock('@/hooks/useBoardFileSave', () => ({ useBoardFileSave: () => mockSave }));
jest.mock('@/api/repository/api', () => ({ getTableList: jest.fn(), getFileList: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn() }));
jest.mock('@/extensions/moduleLoader', () => ({ loadExtensionModule: jest.fn() }));
jest.mock('../panels/chart/LineChart', () => () => null);

const modulePath = './note.mjs';
const url = `/public/.neo-extensions-assets/notes/note.${'b'.repeat(64)}.mjs`;
const settings = { text: 'saved text', nested: [{ id: 'bytes_SI', outFormat: 'package format' }] };
const withdrawn = { id: 'absent', type: 'Extension', extension: { installName: 'withdrawn', typeId: 'note', settings } };
const note = { id: 'note', type: 'Extension', title: 'Note', extension: { installName: 'notes', typeId: 'note', settings } };
const groups = [{ id: 'g', name: 'First', panelIds: ['note', 'chart'] }];
const raw = JSON.stringify({ id: 'board', name: 'Board.DSH', path: '/test/', type: 'dsh', dashboard: {
    panels: [withdrawn, note, { id: 'chart', type: 'Tql chart', tqlInfo: { path: 'before.tql', params: [] } }], syncGroups: groups,
} });

function Editor({ settings, onChange, errors }: ExtensionEditorProps) {
    const context = usePanel();
    expect(usePanelTime()).toBeNull();
    expect(context.panel.id).toBeTruthy();
    expect(context.board.id).toBe('board');
    return <label>Editor {context.surface}<input aria-label="Note text" value={String(settings.text ?? '')}
        onChange={event => onChange({ ...settings, text: event.target.value })} /><span>{errors.text}</span></label>;
}
function Options({ settings, onChange, errors }: ExtensionEditorProps) {
    expect(usePanelTime()).toBeNull();
    const context = usePanel();
    expect(context.surface).toBe('main');
    expect(context.panel.id).toBeTruthy();
    expect(context.board.id).toBe('board');
    return <button onClick={() => onChange({ ...settings, flag: true })}>Flag {errors.text}</button>;
}
function catalog(asset: string) {
    const record = { apiVersion: 1, published: true, previousAssets: [], assets: { [modulePath]: asset },
        features: { dashboard: { panels: [{ panelType: 'note', module: modulePath, label: 'Published note' }] } } };
    return { success: true, data: { rows: [JSON.stringify({
        marker: REGISTRY_COMPLETION, ok: true, entries: [{ installName: 'notes', record }], diagnostics: [],
    })] } };
}
beforeEach(() => {
    mockSave.mockReset();
    jest.mocked(requestRegistry).mockReset();
    jest.mocked(loadExtensionModule).mockReset();
    jest.mocked(getTableList).mockRejectedValue(Error('Table catalog unavailable'));
    jest.mocked(requestRegistry).mockResolvedValue(catalog(url));
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        defaults: { text: 'initial' }, Editor, Options,
        validateSettings: { text: (value: unknown) => value ? undefined : 'Text required' },
        View: ({ settings }: ExtensionPanelProps) => <p>{usePanel().surface}/{usePanelTime() === null ? 'no group' : 'group'}/{String(settings.text)}</p>,
    } });
});
function editor(id?: string) {
    const board = CheckDataCompatibility(raw, 'dsh');
    const edited = jest.fn();
    const props: any = { pBoardInfo: board, pPanelId: id, pType: id ? 'edit' : 'create', pModifyState: { state: false },
        pSetModifyState: jest.fn(), pSetBoardTimeMinMax: jest.fn(), pSetType: jest.fn(), pSetCreateModal: jest.fn(), onPanelEdited: edited };
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let read!: ReturnType<typeof useReadTabsTransaction>;
    function Draft() {
        commands = useTabRuntimeCommands();
        read = useReadTabsTransaction();
        return <BoardTimeGroups groups={groups}><CreatePanel {...props} /></BoardTimeGroups>;
    }
    const view = render(<TabsTestRoot initialBoards={[board]}><Draft /></TabsTestRoot>);
    return { ...view, edited, commands, read };
}
function savedBoard() {
    expect(mockSave).toHaveBeenCalledTimes(1);
    const reopened = CheckDataCompatibility(JSON.stringify(getBoardSaveData(mockSave.mock.calls[0][0])), 'dsh');
    expect(reopened.dashboard.panels[0]).toEqual(withdrawn);
    expect(reopened.dashboard.syncGroups).toEqual(groups);
    return reopened.dashboard;
}

test('the published picker creates a fresh ID, copies defaults, validates both extension editors and previews the draft', async () => {
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    const input = await screen.findByRole('textbox', { name: 'Note text' });
    expect(input).toHaveValue('initial');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Text required/)).toHaveLength(2);
    fireEvent.change(input, { target: { value: 'created' } });
    fireEvent.click(screen.getByRole('button', { name: /Flag/ }));
    fireEvent.click(screen.getByTestId('apply'));
    expect(await screen.findByText('preview/no group/created')).toBeVisible();
    fireEvent.click(screen.getByTestId('save'));
    const panels = savedBoard().panels;
    expect(panels).toHaveLength(4);
    expect(new Set(panels.map((panel: any) => panel.id)).size).toBe(4);
    expect(panels[3].extension.settings).toEqual({ text: 'created', flag: true });
});

test('editing a grouped extension starts with saved settings even with no table catalog and preserves its ID', async () => {
    const { edited } = editor('note');
    const input = await screen.findByRole('textbox', { name: 'Note text' });
    expect(input).toHaveValue(settings.text);
    fireEvent.change(input, { target: { value: 'revised' } });
    fireEvent.click(screen.getByTestId('apply'));
    expect(await screen.findByText('preview/no group/revised')).toBeVisible();
    fireEvent.click(screen.getByTestId('save'));
    expect(edited).toHaveBeenCalledWith('note');
    expect(savedBoard().panels[1]).toEqual({ ...note, extension: { ...note.extension, settings: { ...settings, text: 'revised' } } });
});

test('editing a grouped built-in keeps its ID, bumps its view revision once and preserves raw neighbors through save and reopen', async () => {
    const { edited } = editor('chart');
    const path = await screen.findByTestId('tql-path');
    fireEvent.change(path, { target: { value: 'after.tql' } });
    expect(edited).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('save'));
    await waitFor(() => expect(edited).toHaveBeenCalledTimes(1));
    expect(edited).toHaveBeenCalledWith('chart');
    expect(savedBoard().panels[2]).toMatchObject({ id: 'chart', type: 'Tql chart', tqlInfo: { path: 'after.tql' } });
});

test('an editor can retry a failed import and save its draft settings and options', async () => {
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    const input = await screen.findByRole('textbox', { name: 'Note text' });
    fireEvent.change(input, { target: { value: 'unsaved' } });
    fireEvent.click(screen.getByRole('button', { name: /Flag/ }));
    const newUrl = url.replace('b'.repeat(64), 'c'.repeat(64));
    jest.mocked(requestRegistry).mockResolvedValueOnce(catalog(newUrl));
    jest.mocked(loadExtensionModule).mockResolvedValueOnce({ status: 'error', url: newUrl, message: 'Import failed' });
    await act(async () => { notifyRegistryChange('publish'); });
    await screen.findByText('Import failed');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('textbox', { name: 'Note text' })).toHaveValue('unsaved');
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[3].extension.settings).toEqual({ text: 'unsaved', flag: true });
});

test('retrying the panel type catalog preserves the edited panel and restores the extension choice', async () => {
    jest.mocked(requestRegistry).mockRejectedValueOnce(Error('Catalog offline'));
    editor('chart');
    const path = await screen.findByTestId('tql-path');
    fireEvent.change(path, { target: { value: 'draft.tql' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('Catalog offline')).toBeNull());
    fireEvent.click(screen.getByTestId('chart-type'));
    expect(await screen.findByText('Published note (notes/note)')).toBeVisible();
    expect(path).toHaveValue('draft.tql');
});

test('a newly selected extension retries the first failed import before Apply', async () => {
    jest.mocked(loadExtensionModule).mockResolvedValueOnce({ status: 'error', url, message: 'Temporary module error' });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    await screen.findByText('Temporary module error');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('textbox', { name: 'Note text' })).toHaveValue('initial');
    expect(mockSave).not.toHaveBeenCalled();
});

test.each(['delete', 'switch'])('a stale edit cannot write after %s even with a matching panel ID in another tab', async action => {
    const { commands, read, edited } = editor('note');
    const input = await screen.findByRole('textbox', { name: 'Note text' });
    fireEvent.change(input, { target: { value: 'stale' } });
    act(() => {
        if (action === 'switch') {
            commands.appendAndSelectTab({ ...read.getBoards()[0], id: commands.allocateTabId(), name: 'other.dsh' });
        } else {
            commands.updateBoards(boards => boards.map(board => ({
                ...board, dashboard: { ...board.dashboard, panels: board.dashboard.panels.filter((p: any) => p.id !== 'note') },
            })));
        }
    });
    const before = read.getBoards();
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(edited).not.toHaveBeenCalled();
    expect(read.getBoards()).toBe(before);
});
