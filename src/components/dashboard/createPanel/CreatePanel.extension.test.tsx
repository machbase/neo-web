import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { hasDirtyPanel } from '@/features/tabs/runtime/panelDialog';
import { useTabsRuntimeStore, useTabRuntimeCommands, useReadTabsTransaction, useTabById, useTabDialog } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { StrictMode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { removeDashboardPanel } from '@/utils/dashboardSyncGroups';
import { parseDashboardSeries } from '@/utils/DashboardQueryParser';
import { dataScript, exportSeries } from '@/utils/dashboardExport';
import { GetFilterWhere } from '@/utils/dashboardConditions';
import { enterFullTyping, usesGeneratedQuery } from '@/utils/fullTypingDateBin';
import toast, { useToasterStore } from 'react-hot-toast';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { BoardSyncContext } from '@/dashboardRuntime/boardContext';
import CreatePanel from './CreatePanel';
import * as panelOptions from './CreatePanelRight';
import { commitPanel, useEditorDraftSession } from './editorSession';
import { getPanelEditorIssue } from './validation';
import { DefaultTagTableOption } from '@/utils/eChartHelper';
import { useExtensionPanelDraft } from '../extensions/useExtensionPanelDraft';
import * as machiot from '@/api/repository/machiot';
import { TqlChartParser } from '@/utils/DashboardTqlChartParser';
import * as fileTree from '@/api/repository/fileTree';
import { getFileList, getTableList, getTableInfo, getVirtualTableInfo } from '@/api/repository/api';
import { requestRegistry } from '@/extensions/registryQuery';
import { notifyRegistryChange } from '@/extensions/registryChanges';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { loadExtensionModule } from '@/extensions/moduleLoader';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';
import { getBoardSaveData } from '@/utils/boardSaveResult';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { loadBoardFromFile } from '@/components/side/FileExplorer/loadBoardFromFile';
import { publishLoadedBoard } from '@/api/repository/fileWriteQueue';
import { compareVersions } from '@/components/screens/library/compareVersions';
import { linkToDoc } from '@/components/screens/library/docTab';
import { tabContent } from '@/components/screens/library/documentKinds';
import { settingChanges } from '@/components/screens/library/settingChanges';
import { Dialog, openBoard, useBoardTime, usePanel, usePanelMenu, usePanelSync, usePanelTime, type ExtensionPanelSync } from '@machbase/neo-web';
import { BoardTimeGroups } from '../extensions/BoardTimeGroups';
import type { ExtensionEditorProps, ExtensionPanelProps } from '@/extensions/types';

const mockSave = jest.fn();
jest.mock('@/hooks/useBoardFileSave', () => ({ useBoardFileSave: () => mockSave }));
jest.mock('@/api/repository/api', () => ({
    getTableInfo: jest.fn(), getVirtualTableInfo: jest.fn(), getTableList: jest.fn(), getFileList: jest.fn(async () => ({ data: { children: [] } })),
}));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn() }));
jest.mock('@/extensions/moduleLoader', () => ({ loadExtensionModule: jest.fn() }));
const mockPreview = jest.fn();
jest.mock('@/components/dashboard/panelTypes/chartPipeline/PanelQueryController', () => (props: any) => { mockPreview(props.pPanelInfo); return null; });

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
    expect(useBoardTime()).toEqual({ start: 150, end: 350 });
    expect(usePanelTime()).toBeNull();
    expect(context.panel.id).toBeTruthy();
    expect(context.board.id).toBe('board');
    return <label>Editor {context.surface}<input aria-label="Note text" value={String(settings.text ?? '')}
        onChange={event => onChange({ ...settings, text: event.target.value })} /><span>{errors.text}</span></label>;
}
function Options({ settings, onChange, errors }: ExtensionEditorProps) {
    expect(useBoardTime()).toEqual({ start: 150, end: 350 });
    expect(usePanelTime()).toBeNull();
    const context = usePanel();
    expect(context.surface).toBe('main');
    expect(context.panel.id).toBeTruthy();
    expect(context.board.id).toBe('board');
    return <button onClick={() => onChange({ ...settings, flag: true })}>Flag {errors.text}</button>;
}
function catalog(asset: string, secondType = false) {
    const record = { apiVersion: 1, published: true, previousAssets: [], assets: { [modulePath]: asset },
        features: { dashboard: { panels: [{ panelType: 'note', module: modulePath, label: 'Published note' },
            ...(secondType ? [{ panelType: 'alt', module: modulePath, label: 'Alternate' }] : [])] } } };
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
    jest.mocked(loadExtensionModule).mockImplementation(async url => ({ status: 'loaded', url, definition: {
        defaults: { text: 'initial' }, Editor, Options,
        validateSettings: { text: (value: unknown) => value ? undefined : 'Text required' },
        View: ({ settings }: ExtensionPanelProps) => <p>{usePanel().surface}/{usePanelTime() === null ? 'no group' : 'group'}/{String(settings.text)}</p>,
    } }));
});
function editor(id?: string, chart?: object, childBoard?: string, range?: { start: string; end: string }, dashboard?: object) {
    const source = JSON.parse(raw);
    Object.assign(source.dashboard, dashboard);
    if (range) source.dashboard.timeRange = { ...range, refresh: 'Off' };
    if (chart) source.dashboard.panels[2] = chart;
    if (childBoard !== undefined) source.dashboard.panels[1].childBoard = childBoard;
    return renderEditor(id, CheckDataCompatibility(JSON.stringify(source), 'dsh'));
}
function renderEditor(id: string | undefined, board: any, strict = false) {
    const edited = jest.fn();
    const saveDocument = jest.fn(() => tabContent(read.getBoards()[0]));
    const props: any = { pBoardInfo: board, pBoardTimeMinMax: { min: 150, max: 350 }, pPanelId: id, pType: id ? 'edit' : 'create', pModifyState: { state: false },
        pSetModifyState: jest.fn(), pOnTimeSourceChange: jest.fn(), pSetType: jest.fn(), pSetCreateModal: jest.fn(), onPanelEdited: edited, pHandleSave: saveDocument };
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let read!: ReturnType<typeof useReadTabsTransaction>;
    let store!: ReturnType<typeof useTabsRuntimeStore>;
    function Draft() {
        store = useTabsRuntimeStore();
        const live = useTabById(board.id);
        commands = useTabRuntimeCommands();
        read = useReadTabsTransaction();
        const [shifted, setShifted] = useState(false);
        const timeRange = { start: 250, end: 450, refresh: 'Off' };
        return <BoardTimeGroups groups={groups}><CreatePanel {...props} pMoveTimeRange={() => setShifted(true)}
            pBoardInfo={shifted ? { ...board, dashboard: { ...board.dashboard, timeRange } } : live}
            pBoardTimeMinMax={shifted ? { min: timeRange.start, max: timeRange.end } : props.pBoardTimeMinMax} /></BoardTimeGroups>;
    }
    const view = render(<TabsTestRoot initialBoards={[board]}>{strict ? <StrictMode><Draft /></StrictMode> : <Draft />}</TabsTestRoot>);
    return { ...view, edited, commands, read, store, saveDocument };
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

test.each([true, false])('moving time updates the extension preview without applying settings (tables available: %s)', async available => {
    if (available) mockTagTable();
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        Editor: ({ settings, onChange }: ExtensionEditorProps) => <input aria-label="Draft" value={String(settings.text)}
            onChange={event => onChange({ ...settings, text: event.target.value })} />,
        View: ({ settings }: ExtensionPanelProps) => <p>{useBoardTime()?.start}/{String(settings.text)}</p>,
    } });
    editor('note');
    const input = await screen.findByLabelText('Draft');
    fireEvent.change(input, { target: { value: 'draft' } });
    expect(await screen.findByText('150/saved text')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'TIME next' }));
    expect(screen.getByText('250/saved text')).toBeVisible();
    expect(input).toHaveValue('draft');
    expect(mockSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('apply'));
    expect(await screen.findByText('250/draft')).toBeVisible();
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

test('host option edits survive save and reopen with the same panel identity and extension settings', async () => {
    jest.mocked(requestRegistry).mockResolvedValue(catalog(url, true));
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        Editor, Options,
        View() {
            const { panel } = usePanel();
            return <output>{[panel.id, panel.title, panel.theme, panel.childBoard].join('/')}</output>;
        },
    } });
    editor('note');
    await screen.findByRole('textbox', { name: 'Note text' });
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'New title' } });
    fireEvent.click(screen.getByTestId('theme'));
    fireEvent.click(await screen.findByText('chalk'));
    const listing = jest.mocked(getFileList);
    listing.mockImplementation(async (_sort, dir) => ({ data: { children: dir === 'group.DSH'
        ? [{ name: '003.DSH', type: '.dsh' }, { name: 'unused.sql', type: '.sql' }]
        : [{ name: 'group.DSH', type: 'dir', isDir: true }] } }) as any);
    try {
        fireEvent.click(screen.getByRole('button', { name: 'Select file' }));
        fireEvent.click(await screen.findByText('group.DSH'), { detail: 2 });
        fireEvent.click(await screen.findByText('003.DSH'), { detail: 1 });
        expect(screen.queryByText('unused.sql')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        expect(screen.getByTestId('child-board-path')).toHaveValue('group.DSH/003.DSH');
    } finally {
        listing.mockImplementation(async () => ({ data: { children: [] } }) as any);
    }
    fireEvent.change(screen.getByTestId('child-board-path'), { target: { value: 'dir/Child.DSH' } });
    for (const label of ['Alternate (notes/alt)', 'Published note (notes/note)']) {
        fireEvent.click(screen.getByTestId('chart-type'));
        fireEvent.click(await screen.findByText(label));
        expect(await screen.findByTestId('title')).toHaveValue('New title');
        expect(screen.getByTestId('child-board-path')).toHaveValue('dir/Child.DSH');
    }
    fireEvent.click(screen.getByTestId('apply'));
    const preview = await screen.findByText('note/New title/chalk/dir/Child.DSH');
    expect(preview.closest('.panel-wrap')).toHaveClass('neo-dark-island');
    expect(preview.closest('.panel-wrap')).toHaveStyle({ backgroundColor: '#293441', color: '#ffffff' });
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[1]).toEqual({ ...note, title: 'New title', theme: 'chalk', childBoard: 'dir/Child.DSH' });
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

test('validateSettings normalizes blank or non-string returns and replaces stale errors when a validator throws', async () => {
    let mode: 'blank' | 'object' | 'throw' = 'blank';
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        defaults: { text: 'initial', extra: 'x' },
        Editor({ settings, errors }: ExtensionEditorProps) {
            return <div><span>text:{errors.text ?? ''}</span><span>extra:{errors.extra ?? ''}</span><span>val:{String(settings.text)}</span></div>;
        },
        Options({ errors }: ExtensionEditorProps) {
            return <div><span>opt:{errors.text ?? ''}</span></div>;
        },
        validateSettings: {
            text: () => {
                if (mode === 'blank') return '' as any;
                if (mode === 'object') return { detail: 'bad' } as any;
                throw new Error('boom');
            },
            extra: () => mode === 'blank' ? 'Old extra error' : undefined,
        },
        View: () => <div>View</div>,
    } });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    await screen.findByText('val:initial');

    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByText('text:Invalid validation result for "text".')).toBeVisible();
    expect(screen.getByText('extra:Old extra error')).toBeVisible();

    mode = 'object';
    fireEvent.click(screen.getByTestId('save'));
    expect(screen.getByText('text:Invalid validation result for "text".')).toBeVisible();
    expect(screen.getByText('extra:')).toBeVisible();

    mode = 'throw';
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByText('text:text: boom')).toBeVisible();
    expect(screen.getByText('opt:text: boom')).toBeVisible();
    expect(screen.getByText('extra:')).toBeVisible();
});

test('validateSettings rejects Map/getter throws/null-proto throws, isolates validator copies, keeps null-proto errors, and isolates Editor/Options copies', async () => {
    let validatorMode: 'map' | 'nullProtoThrow' | 'mutate' = 'map';
    const secondValidatorSeen: number[] = [];
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        defaults: { nested: { x: 1 }, other: 'ok' },
        Editor({ settings, errors }: ExtensionEditorProps) {
            expect(errors['__proto__']).toBeUndefined();
            expect(errors.toString).toBeUndefined();
            return <div>
                <button onClick={() => { (settings.nested as any).x = 99; }}>Mutate Editor</button>
                <span>err:{errors.other ?? ''}</span>
            </div>;
        },
        Options({ settings }: ExtensionEditorProps) {
            return <span>opt-x:{String((settings.nested as any)?.x)}</span>;
        },
        get validateSettings() {
            if (validatorMode === 'map') return new Map([['other', () => 'Must fail']]) as any;
            if (validatorMode === 'nullProtoThrow') {
                return {
                    other: () => { throw Object.create(null); },
                };
            }
            return {
                nested: (_value: unknown, all: Record<string, any>) => {
                    all.nested.x = 2;
                    return undefined;
                },
                other: (_value: unknown, all: Record<string, any>) => {
                    secondValidatorSeen.push(all.nested.x);
                    return all.nested.x === 1 ? undefined : 'Mutated copy leaked';
                },
            };
        },
        View: () => <div>View</div>,
    } });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    await screen.findByText('opt-x:1');

    // Mutating Editor's settings copy must not leak into Options.
    fireEvent.click(screen.getByRole('button', { name: 'Mutate Editor' }));
    expect(screen.getByText('opt-x:1')).toBeVisible();

    // JS Map validateSettings must be rejected (not silently skipped).
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();

    // Throwing a null-prototype object must not rethrow during String(error).
    validatorMode = 'nullProtoThrow';
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByText('err:other: Validation failed.')).toBeVisible();

    // Validator #1 mutating its copy must not affect validator #2 or saved draft.
    validatorMode = 'mutate';
    fireEvent.click(screen.getByTestId('save'));
    expect(secondValidatorSeen).toEqual([1]);
    expect(savedBoard().panels[3].extension.settings).toEqual({ nested: { x: 1 }, other: 'ok' });
});

test('late async onChange from a superseded module cannot overwrite edits made in the republished version', async () => {
    let staleOnChange: ((next: Record<string, unknown>) => void) | undefined;
    jest.mocked(loadExtensionModule).mockResolvedValueOnce({ status: 'loaded', url, definition: {
        defaults: { text: 'v1 note', count: 1 },
        Editor({ settings, onChange }: ExtensionEditorProps) {
            staleOnChange = onChange;
            return <input aria-label="V1 note" value={String(settings.text ?? '')} onChange={e => onChange({ ...settings, text: e.target.value })} />;
        },
        View: ({ settings }: ExtensionPanelProps) => <div>{String(settings.text)}</div>,
    } });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    await screen.findByRole('textbox', { name: 'V1 note' });

    const newUrl = url.replace('b'.repeat(64), 'd'.repeat(64));
    jest.mocked(requestRegistry).mockResolvedValueOnce(catalog(newUrl));
    jest.mocked(loadExtensionModule).mockResolvedValueOnce({ status: 'loaded', url: newUrl, definition: {
        defaults: { text: 'v2 default' },
        Editor({ settings, onChange }: ExtensionEditorProps) {
            return <input aria-label="V2 note" value={String(settings.text ?? '')} onChange={e => onChange({ ...settings, text: e.target.value, count: 72, extra: true })} />;
        },
        View: ({ settings }: ExtensionPanelProps) => <div>{String(settings.text)}</div>,
    } });
    await act(async () => { notifyRegistryChange('publish'); });
    const v2Input = await screen.findByRole('textbox', { name: 'V2 note' });
    fireEvent.change(v2Input, { target: { value: 'v2 typed' } });

    // Simulate a late async callback from the unmounted v1 Editor.
    act(() => { staleOnChange?.({ text: 'v1 note', count: 1 }); });
    expect(v2Input).toHaveValue('v2 typed');

    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[3].extension.settings).toEqual({ text: 'v2 typed', count: 72, extra: true });
});

test('non-enumerable validators, throwing field getters, and throwing definition slots remain isolated', async () => {
    const validators: Record<string, unknown> = {};
    Object.defineProperty(validators, 'text', {
        enumerable: false,
        value: (value: unknown) => (typeof value === 'string' && value.trim() ? undefined : 'Hidden validator failed'),
    });
    Object.defineProperty(validators, 'broken', {
        enumerable: true,
        get() { throw ''; },
    });
    jest.mocked(loadExtensionModule).mockResolvedValueOnce({ status: 'loaded', url, definition: {
        defaults: { text: '' },
        validateSettings: validators as any,
        Editor({ errors }: ExtensionEditorProps) {
            return <div><span>t:{errors.text ?? ''}</span><span>b:{errors.broken ?? ''}</span></div>;
        },
        get Options() { throw new Error('Options getter exploded'); },
        View: () => <div>View</div>,
    } });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    await screen.findByText('Options getter exploded');
    expect(screen.getByTestId('save')).toBeVisible();

    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByText('t:Hidden validator failed')).toBeVisible();
    expect(screen.getByText('b:broken: Validation failed.')).toBeVisible();
});

test('late async onChange from an earlier mount of the same cached definition cannot overwrite edits after republish', async () => {
    const callbacks: Array<(next: Record<string, unknown>) => void> = [];
    const cachedV1 = {
        defaults: { text: 'v1 note', count: 1 },
        Editor({ settings, onChange }: ExtensionEditorProps) {
            callbacks.push(onChange);
            return <input aria-label="Cached note" value={String(settings.text ?? '')} onChange={e => onChange({ ...settings, text: e.target.value, count: 72, latest: true })} />;
        },
        View: ({ settings }: ExtensionPanelProps) => <div>{String(settings.text)}</div>,
    };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: cachedV1 });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    await screen.findByRole('textbox', { name: 'Cached note' });
    const firstMountOnChange = callbacks[0];

    // Unpublish v1, then republish the exact same URL returning the same cached definition object.
    jest.mocked(requestRegistry).mockResolvedValueOnce({ success: true, data: { rows: [JSON.stringify({
        marker: REGISTRY_COMPLETION, ok: true, entries: [], diagnostics: [],
    })] } });
    await act(async () => { notifyRegistryChange('unpublish'); });
    expect(await screen.findAllByText('This extension panel is not published.')).not.toHaveLength(0);

    jest.mocked(requestRegistry).mockResolvedValueOnce(catalog(url));
    await act(async () => { notifyRegistryChange('publish'); });
    const remountedInput = await screen.findByRole('textbox', { name: 'Cached note' });
    fireEvent.change(remountedInput, { target: { value: 'newest' } });

    // Stale async callback from the first mount must be permanently invalidated.
    act(() => { firstMountOnChange({ text: 'old', count: 1 }); });
    expect(remountedInput).toHaveValue('newest');
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[3].extension.settings).toEqual({ text: 'newest', count: 72, latest: true });
});

test('converting a saved extension to Line keeps the title shown inside the chart', async () => {
    editor('note');
    await screen.findByLabelText('Note text');
    await chooseType('Line');
    expect(screen.getByTestId('title')).toHaveValue('Note');
    fireEvent.click(screen.getByTestId('save'));
    const panel = savedBoard().panels[1];
    expect(panel).toMatchObject({ id: 'note', type: 'Line', title: 'Note', commonOptions: { title: 'Note', isInsideTitle: true } });
    expect(panel).not.toHaveProperty('extension');
});

test('switching from an extension panel to Tql chart keeps the editor and Save usable', async () => {
    editor('note');
    await screen.findByRole('textbox', { name: 'Note text' });
    fireEvent.click(screen.getByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Tql chart'));
    const path = await screen.findByTestId('tql-path');
    fireEvent.change(path, { target: { value: 'converted.tql' } });
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[1]).toMatchObject({ id: 'note', type: 'Tql chart', tqlInfo: { path: 'converted.tql' } });
});

describe('linked board edits', () => {
    const first = 'dir/First.dsh';
    const published = 'Published note (notes/note)';
    const layout = { x: 2, y: 4, w: 7, h: 8 };

    function linkedNoteBoard() {
        const source = JSON.parse(raw);
        source.dashboard.panels[1] = { ...note, ...layout, theme: 'chalk', childBoard: first };
        return CheckDataCompatibility(JSON.stringify(source), 'dsh');
    }

    async function reopen(content: string) {
        const get = jest.spyOn(fileTree, 'getFiles').mockResolvedValue(content as any);
        try {
            const loaded = await loadBoardFromFile({ name: 'Board.DSH', path: '/test/' }, 'reopened');
            expect(get).toHaveBeenCalledWith('/test/Board.DSH', { rawText: true });
            if (loaded.error !== undefined) throw Error(loaded.error);
            const board = publishLoadedBoard(loaded);
            expect(isBoardSaved(board)).toBe(true);
            return board;
        } finally { get.mockRestore(); }
    }

    function changes(before: string, after: string) {
        return compareVersions('dsh', before, after)?.parts?.flatMap(({ was, part }) =>
            was ? settingChanges(was, part, i18n.t.bind(i18n)) : []);
    }

    function changeLink(value: string) {
        const input = screen.getByTestId('child-board-path');
        expect(input).toHaveValue(first);
        fireEvent.change(input, { target: { value } });
        fireEvent.blur(input);
        expect(input).toHaveValue(value);
    }

    async function clearOptions(clear: string) {
        await screen.findByLabelText('Note text');
        if (clear === 'all' || clear === 'childBoard') changeLink('');
        if (clear === 'all' || clear === 'title') fireEvent.change(screen.getByTestId('title'), { target: { value: '' } });
        if (clear === 'all' || clear === 'theme') {
            fireEvent.click(screen.getByTestId('theme'));
            fireEvent.click(await screen.findByText('Default'));
        }
    }

    describe.each(['Line', 'Tql chart'])('saving an extension as %s', type => {
        test.each([
            { clear: 'none', title: 'Note', theme: 'chalk', link: first },
            { clear: 'childBoard', title: 'Note', theme: 'chalk', link: '' },
            { clear: 'title', title: 'New chart', theme: 'chalk', link: first },
            { clear: 'theme', title: 'Note', theme: 'dark', link: first },
            { clear: 'all', title: 'New chart', theme: 'dark', link: '' },
        ])('reopens as saved after clearing $clear', async ({ clear, title, theme, link }) => {
            const { read } = renderEditor('note', linkedNoteBoard());
            const original = read.getBoards()[0];
            const before = tabContent(original);
            await clearOptions(clear);
            await chooseType(type);
            if (type === 'Tql chart') fireEvent.change(await screen.findByTestId('tql-path'), { target: { value: 'ready.tql' } });
            fireEvent.click(screen.getByTestId('save'));

            const live = read.getBoards()[0];
            expect(mockSave).toHaveBeenCalledTimes(1);
            const content = JSON.stringify(getBoardSaveData(mockSave.mock.calls[0][0]));
            expect(content).toBe(tabContent(live));
            expect(tabContent(original)).toBe(before);
            const reopened = await reopen(content);
            for (const panel of [live.dashboard.panels[1], JSON.parse(content).dashboard.panels[1], reopened.dashboard.panels[1]]) {
                expect(panel).toMatchObject({ id: 'note', ...layout, type, title, theme, commonOptions: { title } });
                if (link) expect(panel.childBoard).toBe(link);
                else expect(panel).not.toHaveProperty('childBoard');
            }
            expect(changes(before, content)).toEqual([
                ...(title === 'Note' ? [] : [{ name: 'Title', from: 'Note', to: title }]),
                { name: 'Chart type', from: 'Extension', to: type },
                ...(theme === 'chalk' ? [] : [{ name: 'Theme', from: 'chalk', to: theme }]),
                ...(link ? [] : [{ name: 'Linked board', from: first, to: '' }]),
                ...(type === 'Tql chart' ? [{ name: 'Tql path', from: '', to: 'ready.tql' }] : []),
            ]);
        });

        test.each([['clear', ''], ['replace', 'dir/Second.dsh'], ['keep', first]])('%s the link before switching', async (_, path) => {
            const { read } = editor('note', undefined, first);
            const original = read.getBoards()[0];
            const before = tabContent(original);
            await screen.findByLabelText('Note text');
            if (path !== first) changeLink(path);
            await chooseType(type);
            if (type === 'Tql chart') fireEvent.change(await screen.findByTestId('tql-path'), { target: { value: 'converted.tql' } });
            fireEvent.click(screen.getByTestId('save'));

            const live = read.getBoards()[0];
            const after = tabContent(live);
            for (const panel of [live.dashboard.panels[1], savedBoard().panels[1], JSON.parse(after).dashboard.panels[1]]) {
                expect(panel).toMatchObject({ id: 'note', type });
                if (path) expect(panel.childBoard).toBe(path);
                else expect(panel).not.toHaveProperty('childBoard');
            }
            expect(tabContent(original)).toBe(before);
            expect(changes(before, after)).toEqual([
                { name: 'Chart type', from: 'Extension', to: type },
                ...(path === first ? [] : [{ name: 'Linked board', from: first, to: path }]),
                ...(type === 'Tql chart' ? [{ name: 'Tql path', from: '', to: 'converted.tql' }] : []),
            ]);
        });
    });

    test.each([
        { from: 'Line', to: 'Line', viaExtension: false },
        { from: 'Line', to: 'Tql chart', viaExtension: false },
        { from: 'Tql chart', to: 'Tql chart', viaExtension: false },
        { from: 'Line', to: 'Line', viaExtension: true },
    ])('a cleared $from draft stays unlinked as $to (via extension: $viaExtension)', async ({ from, to, viaExtension }) => {
        // Only extensions show the link input. Exercise the built-in editor's draft setter directly.
        const options = jest.spyOn(panelOptions, 'default');
        try {
            const { read } = editor('chart', { id: 'chart', type: from, childBoard: first });
            await screen.findByTestId(from === 'Line' ? 'title' : 'tql-path');
            const { pSetPanelOption } = options.mock.calls.at(-1)![0];
            act(() => pSetPanelOption((panel: any) => ({ ...panel, childBoard: undefined })));
            if (viaExtension) {
                await chooseType(published);
                expect(await screen.findByTestId('child-board-path')).toHaveValue('');
            }
            if (from !== to || viaExtension) await chooseType(to);
            if (to === 'Tql chart') fireEvent.change(await screen.findByTestId('tql-path'), { target: { value: 'converted.tql' } });
            fireEvent.click(screen.getByTestId('save'));
            const panel = savedBoard().panels[2];
            expect(panel).toMatchObject({ id: 'chart', type: to });
            expect(panel).not.toHaveProperty('childBoard');
            expect(read.getBoards()[0].dashboard.panels[2]).not.toHaveProperty('childBoard');
        } finally { options.mockRestore(); }
    });

    test('clearing a saved Line link in the extension editor survives returning to Line', async () => {
        const { read } = editor('chart', { id: 'chart', type: 'Line', childBoard: first });
        await chooseType(published);
        await screen.findByLabelText('Note text');
        changeLink('');
        await chooseType('Line');
        fireEvent.click(screen.getByTestId('save'));
        expect(savedBoard().panels[2]).not.toHaveProperty('childBoard');
        expect(read.getBoards()[0].dashboard.panels[2]).not.toHaveProperty('childBoard');
    });

    test('creating a Tql chart after clearing extension options also saves the required defaults', async () => {
        editor();
        await chooseType(published);
        await screen.findByLabelText('Note text');
        fireEvent.change(screen.getByTestId('child-board-path'), { target: { value: first } });
        await clearOptions('all');
        await chooseType('Tql chart');
        fireEvent.change(await screen.findByTestId('tql-path'), { target: { value: 'ready.tql' } });
        fireEvent.click(screen.getByTestId('save'));
        expect(mockSave).toHaveBeenCalledTimes(1);
        const submitted = getBoardSaveData(mockSave.mock.calls[0][0]);
        const panel = submitted.dashboard.panels[3];
        expect(panel).toMatchObject({ type: 'Tql chart', title: 'New chart', theme: 'dark', commonOptions: { title: 'New chart' } });
        expect(panel).not.toHaveProperty('childBoard');
        const reopened = await reopen(JSON.stringify(submitted));
        expect(reopened.dashboard.panels[3]).toEqual(panel);
    });

    test.each(['Line', 'Extension'])('a workspace document keeps cleared host options when saved as %s', async type => {
        const board = linkToDoc(linkedNoteBoard(), { id: 'doc', name: 'Notes', version: 2 });
        const before = tabContent(board);
        const { read, saveDocument } = renderEditor('note', board);
        await clearOptions('all');
        await chooseType('Line');
        if (type === 'Extension') {
            await chooseType('Tql chart');
            await chooseType(published);
            await screen.findByLabelText('Note text');
            expect(screen.getByTestId('child-board-path')).toHaveValue('');
        }
        fireEvent.click(screen.getByTestId('save'));
        const live = read.getBoards()[0];
        expect(saveDocument).toHaveBeenCalledTimes(1);
        const content = saveDocument.mock.results[0].value;
        expect(content).toBe(tabContent(live));
        const reopened = await reopen(content);
        for (const panel of [live.dashboard.panels[1], JSON.parse(content).dashboard.panels[1], reopened.dashboard.panels[1]]) {
            expect(panel).toMatchObject({ id: 'note', ...layout, type });
            expect(panel).not.toHaveProperty('childBoard');
            if (type === 'Extension') {
                expect(panel).not.toHaveProperty('title');
                expect(panel).not.toHaveProperty('theme');
                expect(panel.extension).toEqual(note.extension);
            } else expect(panel).toMatchObject({ title: 'New chart', theme: 'dark', commonOptions: { title: 'New chart' } });
        }
        if (type === 'Extension') expect(changes(before, content)).toEqual([
            { name: 'Title', from: 'Note', to: '' },
            { name: 'Theme', from: 'chalk', to: '' },
            { name: 'Linked board', from: first, to: '' },
        ]);
        expect(mockSave).not.toHaveBeenCalled();
    });
});

test('throwing an empty string during Editor render stays confined inside the slot ErrorBoundary', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
            Editor() { throw ''; },
            View: () => <div>View</div>,
        } });
        editor('note');
        expect(await screen.findByText('Unexpected render error.')).toBeVisible();
        expect(screen.getByTestId('save')).toBeVisible();
        expect(screen.getByTestId('chart-type')).toBeVisible();
    } finally { log.mockRestore(); }
});

test('late async onChange from a pre-error Editor or Options mount cannot overwrite edits made after ErrorBoundary Retry', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const editorCallbacks: Array<(next: Record<string, unknown>) => void> = [];
        const optionsCallbacks: Array<(next: Record<string, unknown>) => void> = [];
        let crashEditor = false;
        let crashOptions = false;
        const definition = {
            defaults: { text: 'initial', count: 1 },
            Editor({ settings, onChange }: ExtensionEditorProps) {
                if (crashEditor) throw new Error('Transient editor crash');
                editorCallbacks.push(onChange);
                return <>
                    <input aria-label="Retry editor" value={String(settings.text ?? '')} onChange={e => onChange({ ...settings, text: e.target.value, count: 72, newField: true })} />
                    <button onClick={() => { crashEditor = true; onChange({ ...settings, trigger: Date.now() }); }}>Crash editor</button>
                </>;
            },
            Options({ settings, onChange }: ExtensionEditorProps) {
                if (crashOptions) throw new Error('Transient options crash');
                optionsCallbacks.push(onChange);
                return <>
                    <button onClick={() => onChange({ ...settings, opt: 'after-retry' })}>Set option</button>
                    <button onClick={() => { crashOptions = true; onChange({ ...settings, optTrigger: Date.now() }); }}>Crash options</button>
                </>;
            },
            View: () => <div>View</div>,
        };
        jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
        editor('note');
        await screen.findByRole('textbox', { name: 'Retry editor' });
        const staleEditorOnChange = editorCallbacks[0];
        const staleOptionsOnChange = optionsCallbacks[0];

        fireEvent.click(screen.getByRole('button', { name: 'Crash editor' }));
        expect(await screen.findByText('Transient editor crash')).toBeVisible();
        crashEditor = false;
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        const recoveredEditor = await screen.findByRole('textbox', { name: 'Retry editor' });
        fireEvent.change(recoveredEditor, { target: { value: 'new after Retry' } });

        // Late async callback from crashed Editor must be ignored.
        act(() => { staleEditorOnChange({ text: 'old after Retry', count: 1 }); });
        expect(recoveredEditor).toHaveValue('new after Retry');

        // Same isolation for Options slot after Retry.
        fireEvent.click(screen.getByRole('button', { name: 'Crash options' }));
        expect(await screen.findByText('Transient options crash')).toBeVisible();
        crashOptions = false;
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Set option' }));
        act(() => { staleOptionsOnChange({ text: 'old from options', count: 1 }); });
        expect(screen.getByRole('textbox', { name: 'Retry editor' })).toHaveValue('new after Retry');

        fireEvent.click(screen.getByTestId('save'));
        expect(savedBoard().panels[1].extension.settings).toMatchObject({
            text: 'new after Retry',
            count: 72,
            newField: true,
            opt: 'after-retry',
        });
    } finally { log.mockRestore(); }
});

test('selecting a new extension shows initial defaults in preview immediately and updates host title/theme/childBoard live', async () => {
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        defaults: { text: 'auto-preview-default' },
        View({ settings }: ExtensionPanelProps) {
            const { panel } = usePanel();
            return <div data-testid="live-preview">{String(settings.text)}|{panel.title ?? ''}|{panel.theme ?? ''}|{panel.childBoard ?? ''}</div>;
        },
    } });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    // Preview renders defaults and initial host title/theme before any Apply click.
    expect(await screen.findByTestId('live-preview')).toHaveTextContent('auto-preview-default|New chart|dark|');

    // Editing host title and childBoard updates preview live without needing Apply.
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'Live Cam' } });
    fireEvent.change(screen.getByTestId('child-board-path'), { target: { value: '/ops/Detail.dsh' } });
    expect(screen.getByTestId('live-preview')).toHaveTextContent('auto-preview-default|Live Cam|dark|/ops/Detail.dsh');
});

test('selecting a new extension with invalid defaults waits for valid settings before previewing View', async () => {
    const viewCalls = jest.fn();
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        defaults: { text: '' },
        validateSettings: { text: (value: unknown) => (typeof value === 'string' && value.trim() ? undefined : 'Required') },
        Editor({ settings, onChange }: ExtensionEditorProps) {
            return <input aria-label="Req text" value={String(settings.text ?? '')} onChange={e => onChange({ ...settings, text: e.target.value })} />;
        },
        View({ settings }: ExtensionPanelProps) {
            viewCalls(settings.text);
            return <div data-testid="validated-preview">{String(settings.text)}</div>;
        },
    } });
    editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    const input = await screen.findByRole('textbox', { name: 'Req text' });
    expect(viewCalls).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'valid now' } });
    fireEvent.click(screen.getByTestId('apply'));
    expect(await screen.findByTestId('validated-preview')).toHaveTextContent('valid now');
});

test('Editor, Options and preview can open dialogs with their own panel and board without saving the draft', async () => {
    function Info({ name }: { name: string }) {
        const { panel, surface } = usePanel();
        return <span>{[name, panel.id, surface, useBoardTime()?.start, usePanelTime() === null, usePanelSync()?.canEdit].join('/')}</span>;
    }
    function Slot({ name }: { name: string }) {
        const [open, setOpen] = useState(false);
        usePanelMenu([{ id: name, label: name + ' action', onSelect: jest.fn() }]);
        return <><button onClick={() => setOpen(true)}>Open {name}</button>
            <Dialog open={open} onClose={() => setOpen(false)} title={name} footer={<Info name="footer" />}><Info name="body" /></Dialog></>;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        syncController: true, View: () => <Slot name="preview" />, Editor: () => <Slot name="Editor" />, Options: () => <Slot name="Options" />,
    } });
    editor('note');
    for (const name of ['Editor', 'Options', 'preview']) {
        fireEvent.click(await screen.findByRole('button', { name: 'Open ' + name }));
        const surface = name === 'preview' ? 'preview' : 'main';
        expect(screen.getByText('body/note/' + surface + '/150/true/' + (name !== 'preview'))).toBeVisible();
        expect(screen.getByText('footer/note/' + surface + '/150/true/' + (name !== 'preview'))).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
        expect(screen.queryByTestId('extension-dialog')).toBeNull();
    }
    expect(mockSave).not.toHaveBeenCalled();
});

async function chooseType(label: string) {
    fireEvent.click(await screen.findByTestId('chart-type'));
    const option = await screen.findByText(label);
    await act(async () => { fireEvent.click(option); });
}

const videoA = { ...note, id: 'A', title: 'Video A', extension: { ...note.extension, syncController: true } };
const videoB = { ...videoA, id: 'B', title: 'Video B' };
const chart1 = { id: 'C', type: 'Line', title: 'Chart 1' };
const linked = { id: 'ac', name: 'Existing', panelIds: ['A', 'C'], extra: 42 };

function syncEditor(id?: string, syncGroups: unknown[] = [], peers: unknown[] = [], first: object = videoA, controller = true) {
    const api = {} as Record<'Editor' | 'Options' | 'preview', ExtensionPanelSync>;
    function Slot({ name }: { name: keyof typeof api }) {
        const sync = usePanelSync()!;
        api[name] = sync;
        const groups = useContext(BoardSyncContext)?.groups;
        return <output data-testid={name + '-sync'} data-groups={JSON.stringify(groups)}>{[usePanel().panel.id, sync.canEdit, sync.linkedPanelIds.join(','), sync.color].join('/')}</output>;
    }
    const slots = { Editor: () => <Slot name="Editor" />, Options: () => <Slot name="Options" />, View: () => <Slot name="preview" /> };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { ...slots, syncController: controller } });
    const view = editor(id, undefined, undefined, undefined, { panels: [first, videoB, chart1, ...peers], syncGroups });
    const previewGroups = () => JSON.parse(screen.getByTestId('preview-sync').getAttribute('data-groups')!);
    return { ...view, api, slots, previewGroups, dashboard: () => view.read.getBoards()[0].dashboard };
}

test('Editor and Options share a draft with read-only preview, and Discard leaves the board untouched', async () => {
    const { api, store, dashboard } = syncEditor('B', [], [{ ...note, id: 'dup' }, { ...note, id: 'dup' }, { ...note, id: 7 }]);
    await screen.findByTestId('preview-sync');
    expect(api.Editor.panels.map(panel => panel.id)).toEqual(['A', 'C']);
    expect(api.Options.canEdit).toBe(true);
    expect(api.preview.canEdit).toBe(false);
    const before = dashboard();
    act(() => { api.preview.link('A'); api.Editor.link('dup'); api.Options.leave(); api.Editor.unlink('C'); });
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    act(() => api.Options.setColor(' blue '));
    expect(hasDirtyPanel(store, 'board')).toBe(true);
    expect(api.preview.color).toBe('blue');
    act(() => { api.Editor.link('C'); api.Options.link('A'); api.preview.leave(); });
    expect(screen.getByTestId('preview-sync')).toHaveTextContent('B/false/A,C/blue');
    act(() => api.Options.unlink('A'));
    expect(screen.getByTestId('Editor-sync')).toHaveTextContent('B/true/C/blue');
    expect(dashboard()).toBe(before);
    fireEvent.click(screen.getByTestId('discard'));
    act(() => api.Options.leave());
    expect(dashboard()).toBe(before);
    expect(dashboard().syncGroups).toEqual([]);
    expect(mockSave).not.toHaveBeenCalled();
});

test('Save publishes Video B and its link to Chart 1 in one board change with Video A still linked', async () => {
    const { api, store, dashboard } = syncEditor('B', [linked]);
    await screen.findByTestId('Editor-sync');
    const before = dashboard();
    act(() => { api.Options.setColor('red'); api.Editor.link('C'); });
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'Edited B' } });
    expect(api.preview.linkedPanelIds).toEqual(['A', 'C']);
    expect(dashboard()).toBe(before);
    const changes: any[] = [];
    const unsubscribe = store.subscribe(() => changes.push(dashboard()));
    fireEvent.click(screen.getByTestId('save'));
    unsubscribe();
    expect(changes).toHaveLength(1);
    expect(changes[0].panels[1]).toMatchObject({ id: 'B', title: 'Edited B' });
    expect(changes[0].syncGroups).toEqual([{ ...linked, panelIds: ['A', 'C', 'B'], color: 'red' }]);
    expect(before.syncGroups).toEqual([linked]);
    expect(mockSave).toHaveBeenCalledTimes(1);
    const reopened = CheckDataCompatibility(JSON.stringify(getBoardSaveData(mockSave.mock.calls[0][0])), 'dsh').dashboard;
    expect(reopened.syncGroups).toEqual(changes[0].syncGroups);
    expect(reopened.panels[1]).toEqual(changes[0].panels[1]);
});

test('selecting an extension while the table catalog is loading assigns an ID even on an empty draft', async () => {
    const board = JSON.parse(raw);
    const { result } = renderHook(() => {
        const dialog = useTabDialog(board.id, false, true);
        const session = useEditorDraftSession(dialog, { status: 'loading', tables: [] });
        return useExtensionPanelDraft(session.rows.panel, board, undefined, session);
    }, { wrapper: ({ children }) => <TabsTestRoot initialBoards={[board]}>{children}</TabsTestRoot> });
    expect(result.current.panel.id).toBeUndefined();
    await act(async () => { result.current.select('notes', 'note'); });
    const id = result.current.panel.id;
    expect(id).toBeTruthy();
    await act(async () => { result.current.select('notes', 'note'); });
    expect(result.current.panel.id).toBe(id);
});

test('new extensions save a stable panel ID with the first link and pending color', async () => {
    const { api, dashboard } = syncEditor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    const choice = await screen.findByText('Published note (notes/note)');
    await act(async () => { fireEvent.click(choice); });
    await screen.findByTestId('preview-sync');
    act(() => { api.Editor.setColor('green'); api.Options.link('C'); });
    fireEvent.click(screen.getByTestId('save'));
    const { panels, syncGroups } = dashboard();
    expect(panels[3].id).toBeTruthy();
    expect(panels[3].extension.syncController).toBe(true);
    expect(syncGroups).toEqual([{ id: expect.any(String), name: '', panelIds: [panels[3].id, 'C'], color: 'green' }]);
});

test('two groups merge into the editor group, inheriting the target color and name', async () => {
    const own = { id: 'bd', name: '', panelIds: ['B', 'D'], extra: 7 };
    const { api, dashboard } = syncEditor('B', [{ ...linked, color: 'blue' }, own], [{ ...chart1, id: 'D' }]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.link('C'));
    expect(api.preview.color).toBe('blue');
    expect(api.Options.linkedPanelIds).toEqual(['A', 'C', 'D']);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([{ ...own, name: linked.name, color: 'blue', panelIds: ['B', 'D', 'A', 'C'] }]);
});

const hidden = { id: 'G', name: 'Hidden', panelIds: ['C', 'D'], color: '#abc', extra: 42 };

test.each([true, false])('cancelling a temporary link keeps the hidden group intact (C promoted before Save: %s)', async promote => {
    const { api, dashboard, previewGroups, commands } = syncEditor('B', [hidden], [chartD]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.link('C'));
    expect(previewGroups()).toEqual([{ id: expect.any(String), name: '', panelIds: ['B', 'C'] }]);
    act(() => api.Options.unlink('C'));
    expect(previewGroups()).toEqual([]);
    if (promote) act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, panels: board.dashboard.panels.map((panel: any) =>
            panel.id === 'C' ? { ...videoA, id: 'C' } : panel) },
    }))));
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'Edited B' } });
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(dashboard().panels[2].type).toBe(promote ? 'Extension' : 'Line');
    expect(dashboard().syncGroups).toEqual([hidden]);
    expect(mockSave.mock.calls[0][0].dashboard.syncGroups).toEqual([hidden]);
});

test('linking one peer from a hidden passive group uses the pending color and leaves unrelated records alone', async () => {
    const other = { id: 'other', name: '', panelIds: ['X', 'Y'], extra: 7 };
    const { api, dashboard, previewGroups, commands } = syncEditor('B', [hidden, other], [chartD]);
    await screen.findByTestId('Editor-sync');
    expect(previewGroups()).toEqual([]);
    act(() => { api.Editor.setColor('#321'); api.Options.link('C'); });
    const group = { id: expect.any(String), name: '', panelIds: ['B', 'C'], color: '#321' };
    expect(previewGroups()).toEqual([group]);
    expect(dashboard().syncGroups).toEqual([hidden, other]);
    act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, syncGroups: [null, hidden, other] },
    }))));
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([null, other, group]);
});

test.each(['leave', 'unlink'] as const)('%s prunes the group even when a missing member is still in the file', async action => {
    const { api, dashboard } = syncEditor('A', [{ ...linked, panelIds: ['A', 'C', 'gone'] }]);
    await screen.findByTestId('Editor-sync');
    act(() => action === 'leave' ? api.Editor.leave() : api.Options.unlink('C'));
    expect(api.preview.linkedPanelIds).toEqual([]);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([]);
});

test('undoing a new link and choosing only a pending color keep a missing syncGroups field absent', async () => {
    const { api, commands, dashboard } = syncEditor('B');
    await screen.findByTestId('Editor-sync');
    act(() => commands.updateBoards(boards => boards.map(board => {
        const current = { ...board.dashboard };
        delete current.syncGroups;
        return { ...board, dashboard: current };
    })));
    act(() => { api.Editor.link('C'); api.Options.unlink('C'); api.Options.setColor('red'); });
    expect(api.preview.color).toBe('red');
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard()).not.toHaveProperty('syncGroups');
});

const ab = { ...linked, id: 'ab', panelIds: ['A', 'B'], color: 'blue' };
const chartD = { ...chart1, id: 'D' };

test.each(['duplicate', 'restored', 'reverted'])('a color edit keeps C in the draft and saved group (%s)', async mode => {
    const group = { ...ab, panelIds: ['A', 'B', 'C'] };
    const { api, commands, dashboard, previewGroups } = syncEditor('B', [group], [chart1]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Options.setColor('red'));
    expect(previewGroups()).toEqual([{ ...ab, color: 'red' }]);
    if (mode === 'restored') {
        act(() => commands.updateBoards(boards => boards.map(board => ({
            ...board, dashboard: { ...board.dashboard, panels: board.dashboard.panels.slice(0, -1) },
        }))));
        expect(previewGroups()).toEqual([{ ...group, color: 'red' }]);
    }
    expect(dashboard().syncGroups).toEqual([group]);
    const future = { version: 3, items: [group] };
    if (mode === 'reverted') {
        act(() => api.Editor.setColor('blue'));
        act(() => commands.updateBoards(boards => boards.map(board => ({
            ...board, dashboard: { ...board.dashboard, syncGroups: future },
        }))));
    }
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(dashboard().syncGroups).toEqual(mode === 'reverted' ? future : [{ ...group, color: 'red' }]);
    expect(mockSave.mock.calls[0][0].dashboard.syncGroups).toEqual(dashboard().syncGroups);
});

async function renderSyncDraft(group: typeof linked, peer: object, readController = () => true, linkOnRole?: boolean) {
    const board = JSON.parse(raw);
    board.dashboard = { ...board.dashboard, syncGroups: [group], panels: [videoA, videoB, peer, chartD] };
    let dialog!: ReturnType<typeof useTabDialog>;
    let draft!: ReturnType<typeof useExtensionPanelDraft>;
    let sync!: ExtensionPanelSync;
    function Slot() {
        const command = usePanelSync()!;
        sync = command;
        useLayoutEffect(() => {
            if (linkOnRole === undefined) return;
            const current = dialog.current()?.dashboard.panels.find((panel: any) => panel.id === 'C');
            if (!!current?.extension?.syncController === linkOnRole) command.link('C');
        }, [command]);
        return <span>Sync editor</span>;
    }
    const definition = { Editor: Slot, View: () => null, get syncController() { return readController(); } };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
    function Host() {
        dialog = useTabDialog(board.id, false, true);
        const live = useTabById(board.id);
        const session = useEditorDraftSession(dialog, { status: 'loading', tables: [] });
        draft = useExtensionPanelDraft(videoB, live, videoB, session);
        return draft.render('Editor');
    }
    render(<TabsTestRoot initialBoards={[board]}>{linkOnRole === undefined ? <Host /> : <StrictMode><Host /></StrictMode>}</TabsTestRoot>);
    await screen.findByText('Sync editor');
    return { dialog, get sync() { return sync; }, get draft() { return draft; } };
}

test('an unlinked controller keeps only a pending color until it links', async () => {
    const host = await renderSyncDraft(linked, chart1);
    act(() => host.sync.setColor('#f00'));
    expect(host.draft.previewSync).toMatchObject({ groups: [linked], pendingColor: '#f00' });
    act(() => { expect(commitPanel(host.dialog, host.draft.panel, 'B', host.draft.commitSyncGroups).status).toBe('committed'); });
    expect(host.dialog.current()?.dashboard.syncGroups).toEqual([linked]);
});

test.each([true, false])('a saved link command uses the latest role of C (promoted %s)', async promote => {
    const controller = { ...videoA, id: 'C' };
    const host = await renderSyncDraft(hidden, promote ? chart1 : controller);
    const issued = host.sync;
    const { dialog } = host;
    expect(host.draft.previewSync.groups).toEqual(promote ? [] : [hidden]);
    act(() => {
        if (promote) expect(commitPanel(dialog, controller, 'C').status).toBe('committed');
        else dialog.update(board => ({ ...board, dashboard: { ...board.dashboard, panels:
            board.dashboard.panels.map((p: any) => p.id === 'C' ? chart1 : p) } }));
    });
    expect(host.draft.previewSync.groups).toEqual(promote ? [hidden] : []);
    act(() => issued.link('C'));
    const expected = promote ? { ...hidden, panelIds: ['C', 'D', 'B'] } : { id: expect.any(String), name: '', panelIds: ['B', 'C'] };
    expect(host.draft.previewSync.groups).toEqual([expected]);
    act(() => { expect(commitPanel(dialog, host.draft.panel, 'B', host.draft.commitSyncGroups).status).toBe('committed'); });
    expect(dialog.current()?.dashboard.syncGroups).toEqual([expected]);
    expect(hidden).toEqual({ id: 'G', name: 'Hidden', panelIds: ['C', 'D'], color: '#abc', extra: 42 });
});

test.each([
    { start: linked, after: ['C', 'B'] },
    { start: ab, after: ['B', 'C'] },
])('joining C and unlinking A preserves the identity and metadata of $start.id', async ({ start, after }) => {
    const { api, dashboard, previewGroups } = syncEditor('B', [start]);
    await screen.findByTestId('Editor-sync');
    act(() => { api.Editor.link('C'); api.Options.unlink('A'); });
    const expected = [{ ...start, panelIds: after }];
    expect(previewGroups()).toEqual(expected);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual(expected);
});

test.each([true, false])('joining C then leaving AB retains AC only if A controls it (%s)', async controls => {
    const { api, dashboard, previewGroups } = syncEditor('B', [ab], [], controls ? videoA : { ...chart1, id: 'A' });
    await screen.findByTestId('Editor-sync');
    act(() => { api.Editor.link('C'); api.Options.leave(); });
    const expected = controls ? [{ ...ab, panelIds: ['A', 'C'] }] : [];
    expect(previewGroups()).toEqual(expected);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual(expected);
});

test('leaving ACD removes both passive peers from the draft before Save', async () => {
    const { api, dashboard, previewGroups } = syncEditor('A', [{ ...linked, panelIds: ['A', 'C', 'D'] }], [chartD]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.leave());
    expect(previewGroups()).toEqual([]);
    expect(dashboard().syncGroups).toHaveLength(1);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([]);
});

test('returning from Line before Save restores the same extension link draft', async () => {
    const { api, dashboard, previewGroups } = syncEditor('B');
    await screen.findByTestId('Editor-sync');
    act(() => { api.Editor.link('C'); api.Options.setColor('blue'); });
    const draft = previewGroups();
    expect(draft).toEqual([{ id: expect.any(String), name: '', panelIds: ['B', 'C'], color: 'blue' }]);
    await chooseType('Line');
    await screen.findByTestId('tab-series');
    await chooseType('Published note (notes/note)');
    await screen.findByTestId('Editor-sync');
    expect(previewGroups()).toEqual(draft);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual(draft);
});

test.each([true, false])('switching to Line ignores abandoned links and rechecks the live group (second controller %s)', async second => {
    const { api, dashboard, commands } = syncEditor('A', [linked], [chartD]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.leave());
    expect(api.preview.linkedPanelIds).toEqual([]);
    const live = { ...linked, panelIds: ['A', 'C', second ? 'B' : 'D'], extra: 99 };
    const other = { id: 'xy', name: '', panelIds: ['X', 'Y'] };
    act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, syncGroups: [null, live, other] },
    }))));
    await chooseType('Line');
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().panels[0]).toMatchObject({ id: 'A', type: 'Line' });
    expect(dashboard().panels[0]).not.toHaveProperty('extension');
    expect(dashboard().syncGroups).toEqual(second ? [null, live, other] : [null, other]);
    expect(mockSave).toHaveBeenCalledTimes(1);
});

test.each([{ name: 'Someone else' }, { color: 'red' }, { panelIds: ['A', 'C', 'D'] }])('a concurrent change to %p holds the panel and draft for retry', async patch => {
    const { api, dashboard, commands, edited } = syncEditor('B', [linked], [chartD]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.link('C'));
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'Keep draft' } });
    const live = { ...linked, ...patch };
    const replace = (group: object) => act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, syncGroups: [group] },
    }))));
    replace(live);
    const warn = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    try {
        fireEvent.click(screen.getByTestId('save'));
        expect(warn).toHaveBeenCalledWith(i18n.t('panel-editor-ui.sync-conflict.error'), { content: expect.anything(), testId: 'dashboard-panel-editor-toast' });
    } finally { warn.mockRestore(); }
    expect(mockSave).not.toHaveBeenCalled();
    expect(edited).not.toHaveBeenCalled();
    expect(dashboard().syncGroups).toEqual([live]);
    expect(dashboard().panels[1].title).toBe(videoB.title);
    expect(screen.getByTestId('title')).toHaveValue('Keep draft');
    expect(api.preview.linkedPanelIds).toEqual(['A', 'C']);
    replace(linked);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().panels[1].title).toBe('Keep draft');
    expect(dashboard().syncGroups).toEqual([{ ...linked, panelIds: ['A', 'C', 'B'] }]);
});

test('a peer claimed by another group prevents Save without losing the link draft', async () => {
    const { api, dashboard, commands } = syncEditor('B', [], [chartD]);
    await screen.findByTestId('Editor-sync');
    act(() => api.Options.link('A'));
    const live = { ...linked, panelIds: ['A', 'D'] };
    act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, syncGroups: [live] },
    }))));
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(dashboard().syncGroups).toEqual([live]);
    expect(api.preview.linkedPanelIds).toEqual(['A']);
});

test('non-controller Editor and Options reject every link command with a toast', async () => {
    const { api, dashboard, store } = syncEditor('B', [ab], [], videoA, false);
    await screen.findByTestId('Editor-sync');
    const toasts = renderHook(() => useToasterStore());
    for (const slot of [api.Editor, api.Options]) {
        expect(slot.canEdit).toBe(false);
        expect(slot.linkedPanelIds).toEqual(['A']);
        act(() => { toast.remove(); slot.link('C'); slot.unlink('A'); slot.setColor('red'); slot.leave(); });
        expect(toasts.result.current.toasts.map(item => item.message)).toEqual(Array(4).fill('Sync groups can only be edited in the panel editor.'));
    }
    act(() => toast.remove());
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([ab]);
    expect(dashboard().panels[1].extension).not.toHaveProperty('syncController');
});

test.each([{ original: settings }, { original: ['opaque'] }])('losing controller rights discards link edits while retaining settings $original', async ({ original }) => {
    const first = { ...videoA, extension: { ...videoA.extension, settings: original } };
    const { api, slots, dashboard, previewGroups } = syncEditor('A', [{ ...linked, panelIds: ['A', 'C', 'D'] }], [chartD], first);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.link('B'));
    expect(api.preview.linkedPanelIds).toEqual(['B', 'C', 'D']);
    const newUrl = url.replace('b'.repeat(64), 'd'.repeat(64));
    jest.mocked(requestRegistry).mockResolvedValueOnce(catalog(newUrl));
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url: newUrl, definition: slots });
    await act(async () => { notifyRegistryChange('publish'); });
    await waitFor(() => expect(api.Options.canEdit).toBe(false));
    expect(api.Editor.canEdit).toBe(false);
    expect(previewGroups()).toEqual([]);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().panels[0].extension).toEqual({ ...note.extension, settings: original });
    expect(dashboard().syncGroups).toEqual([]);
});

test('a failed registry refresh cannot let a cached controller edit or save its pending links', async () => {
    const { api, dashboard } = syncEditor('A', [linked]);
    await screen.findByTestId('Editor-sync');
    const before = dashboard();
    act(() => api.Editor.link('B'));
    const cached = api.Editor;
    jest.mocked(requestRegistry).mockRejectedValueOnce(Error('offline'));
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(api.Editor.canEdit).toBe(false);
    expect(api.Options.canEdit).toBe(false);
    act(() => { api.Options.leave(); cached.leave(); });
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(dashboard()).toBe(before);
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(api.Editor.canEdit).toBe(true);
    expect(api.preview.linkedPanelIds).toEqual(['B', 'C']);
});

test('catalog recovery cannot re-enable the previous Editor while the replacement URL is loading', async () => {
    const rights: boolean[] = [];
    let sync!: ExtensionPanelSync;
    function Previous() {
        sync = usePanelSync()!;
        const { canEdit } = sync;
        useEffect(() => {
            rights.push(canEdit);
            if (canEdit) sync.link('D');
        }, [canEdit]);
        return <div>Previous editor</div>;
    }
    const definition = { Editor: Previous, View: () => null, syncController: true };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
    const { read } = editor('B', undefined, undefined, undefined, { panels: [videoB, chartD], syncGroups: [] });
    await screen.findByText('Previous editor');
    expect(sync.linkedPanelIds).toEqual(['D']);
    act(() => sync.unlink('D'));
    jest.mocked(requestRegistry).mockRejectedValueOnce(Error('offline'));
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(sync.canEdit).toBe(false);
    const next = url.replace('b'.repeat(64), 'd'.repeat(64));
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    jest.mocked(requestRegistry).mockResolvedValueOnce(catalog(next));
    jest.mocked(loadExtensionModule).mockImplementation(async url => {
        await pending;
        return { status: 'loaded', url, definition: { ...definition, Editor: () => <div>New editor</div> } };
    });
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(screen.queryByText('Previous editor')).toBeNull();
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    await screen.findByText('New editor');
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(read.getBoards()[0].dashboard.syncGroups).toEqual([]);
    expect(rights).toEqual([true, false]);
});

describe.each(['throws', 'false'])('a controller getter changes before another render (%s)', failure => {
    let enabled: boolean;
    const readController = () => {
        if (!enabled && failure === 'throws') throw new Error('cannot read role');
        return enabled;
    };
    beforeEach(() => { enabled = true; });

    test.each(['link', 'unlink', 'leave', 'setColor'] as const)('rejects an async %s and revokes the issued commands', async command => {
        const host = await renderSyncDraft(ab, chart1, readController);
        act(() => host.sync.link('C'));
        const issued = host.sync;
        const before = host.dialog.current();
        const toasts = renderHook(() => useToasterStore());
        const invoke = { link: () => issued.link('D'), unlink: () => issued.unlink('C'), leave: issued.leave, setColor: () => issued.setColor('red') };
        await act(async () => {
            toast.remove();
            enabled = false;
            await Promise.resolve();
            invoke[command]();
            enabled = true;
            issued.leave();
        });
        expect(toasts.result.current.toasts.map(t => t.message)).toEqual(Array(2).fill('Sync groups can only be edited in the panel editor.'));
        act(() => toast.remove());
        expect(host.dialog.current()).toBe(before);
        expect(host.draft.previewSync.groups).toEqual([{ ...ab, panelIds: ['A', 'B', 'C'] }]);
        act(() => {
            expect(host.draft.validate()).toBe(true);
            expect(commitPanel(host.dialog, host.draft.panel, 'B', host.draft.commitSyncGroups).status).toBe('committed');
        });
        expect(host.dialog.current()?.dashboard.syncGroups).toEqual([{ ...ab, panelIds: ['A', 'B', 'C'] }]);
    });

    test('checks the save-time role again for the panel and when committing the draft', async () => {
        const host = await renderSyncDraft(ab, chart1, readController);
        act(() => host.sync.link('C'));
        const { draft, dialog } = host;
        const before = dialog.current();
        act(() => { expect(draft.validate()).toBe(true); });
        const prepared = draft.panel;
        enabled = false;
        const revoked = draft.panel;
        expect(revoked.extension).not.toHaveProperty('syncController');
        expect(commitPanel(dialog, prepared, 'B', draft.commitSyncGroups).status).toBe('sync-conflict');
        expect(commitPanel(dialog, revoked, 'B', draft.commitSyncGroups).status).toBe('sync-conflict');
        enabled = true;
        expect(commitPanel(dialog, revoked, 'B', draft.commitSyncGroups).status).toBe('sync-conflict');
        expect(dialog.current()).toBe(before);
    });

    test('refuses immediate Save, then saves the original links and settings after recovery', async () => {
        let sync!: ExtensionPanelSync;
        function Settings(props: ExtensionEditorProps) {
            sync = usePanelSync()!;
            return <Editor {...props} />;
        }
        const definition = { Editor: Settings, View: () => null, get syncController() { return readController(); } };
        jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
        const { read } = editor('B', undefined, undefined, undefined, { panels: [videoA, videoB, chart1], syncGroups: [ab] });
        const input = await screen.findByLabelText('Note text');
        act(() => sync.link('C'));
        const before = read.getBoards()[0].dashboard;
        const toasts = renderHook(() => useToasterStore());
        act(() => toast.remove());
        enabled = false;
        fireEvent.click(screen.getByTestId('save'));
        expect(mockSave).not.toHaveBeenCalled();
        expect(toasts.result.current.toasts).toHaveLength(1);
        expect(read.getBoards()[0].dashboard).toBe(before);
        fireEvent.change(input, { target: { value: 'keep me' } });
        enabled = true;
        fireEvent.change(screen.getByTestId('title'), { target: { value: 'back' } });
        fireEvent.click(screen.getByTestId('save'));
        expect(mockSave).toHaveBeenCalledTimes(1);
        const saved = read.getBoards()[0].dashboard;
        expect(saved.syncGroups).toEqual([{ ...ab, panelIds: ['A', 'B', 'C'] }]);
        expect(saved.panels[1].extension.settings.text).toBe('keep me');
        expect(before.syncGroups).toEqual([ab]);
        act(() => toast.remove());
    });
});

test.each(['throws', 'false'])('old sync actions expire when the same definition loses its role (%s)', async failure => {
    let enabled = true;
    let sync!: ExtensionPanelSync;
    function Settings({ settings, onChange }: ExtensionEditorProps) {
        sync = usePanelSync()!;
        return <input aria-label="Draft" value={String(settings.text)} onChange={event => onChange({ text: event.target.value })} />;
    }
    const definition = {
        Editor: Settings, View: () => null,
        get syncController() {
            if (!enabled && failure === 'throws') throw new Error('cannot read role');
            return enabled;
        },
    };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
    const { read } = editor('B', undefined, undefined, undefined, { panels: [videoA, videoB, chart1, chartD], syncGroups: [ab] });
    const input = await screen.findByLabelText('Draft');
    act(() => sync.link('C'));
    const issued = sync;
    expect(issued.linkedPanelIds).toEqual(['A', 'C']);
    const toasts = renderHook(() => useToasterStore());
    enabled = false;
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'offline' } });
    expect(sync.canEdit).toBe(false);
    fireEvent.change(input, { target: { value: 'settings still editable' } });
    await act(async () => {
        toast.remove();
        await Promise.resolve();
        issued.link('D');
        issued.unlink('C');
        issued.leave();
        issued.setColor('red');
    });
    const errors = toasts.result.current.toasts.map(item => item.message);
    expect(read.getBoards()[0].dashboard.syncGroups).toEqual([ab]);
    enabled = true;
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'restored' } });
    expect(sync.canEdit).toBe(true);
    act(() => issued.link('D'));
    fireEvent.click(screen.getByTestId('save'));
    const saved = read.getBoards()[0].dashboard;
    expect(saved.syncGroups).toEqual([{ ...ab, panelIds: ['A', 'B', 'C'] }]);
    expect(saved.panels[1].extension.settings).toEqual({ text: 'settings still editable' });
    expect(errors).toEqual(Array(4).fill('Sync groups can only be edited in the panel editor.'));
    act(() => toast.remove());
});

test('a throwing controller getter blocks Save without losing settings, links or the saved group', async () => {
    let sync!: ExtensionPanelSync;
    function Settings({ settings, onChange }: ExtensionEditorProps) {
        sync = usePanelSync()!;
        return <input aria-label="Draft" value={String(settings.text)} onChange={event => onChange({ text: event.target.value })} />;
    }
    const definition = { Editor: Settings, View: () => null, syncController: true };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
    const { read, store } = editor('B', undefined, undefined, undefined, { panels: [videoA, videoB, chart1], syncGroups: [ab] });
    fireEvent.change(await screen.findByLabelText('Draft'), { target: { value: 'unsaved' } });
    act(() => sync.link('C'));
    const before = read.getBoards()[0].dashboard;
    const broken = url.replace('b'.repeat(64), 'c'.repeat(64));
    jest.mocked(requestRegistry).mockResolvedValueOnce(catalog(broken));
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url: broken, definition: {
        ...definition, get syncController() { throw new Error('failed to read role'); },
    } });
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(sync.canEdit).toBe(false);
    expect(screen.getByLabelText('Draft')).toHaveValue('unsaved');
    expect(hasDirtyPanel(store, 'board')).toBe(true);
    const toasts = renderHook(() => useToasterStore());
    fireEvent.click(screen.getByTestId('save'));
    expect(toasts.result.current.toasts[0].message).toEqual(expect.stringContaining('failed to read role'));
    act(() => toast.remove());
    expect(mockSave).not.toHaveBeenCalled();
    expect(read.getBoards()[0].dashboard).toBe(before);
    expect(before.syncGroups).toEqual([ab]);
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(sync.linkedPanelIds).toEqual(['A', 'C']);
    fireEvent.click(screen.getByTestId('save'));
    expect(read.getBoards()[0].dashboard).toMatchObject({
        panels: [videoA, { extension: { settings: { text: 'unsaved' }, syncController: true } }, chart1],
        syncGroups: [{ ...ab, panelIds: ['A', 'B', 'C'] }],
    });
});

test('a member rejoining an existing group keeps the final draft order on Save', async () => {
    const { api, dashboard, previewGroups } = syncEditor('B', [{ ...ab, panelIds: ['A', 'B', 'C'] }]);
    await screen.findByTestId('Editor-sync');
    act(() => { api.Editor.unlink('A'); api.Options.link('A'); });
    const expected = [{ ...ab, panelIds: ['B', 'C', 'A'] }];
    expect(previewGroups()).toEqual(expected);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual(expected);
});

test('a controller upgrade writes the role and preserves opaque settings', async () => {
    const first = { ...videoA, extension: { ...note.extension, settings: ['opaque'] } };
    const { api, dashboard } = syncEditor('A', [], [], first);
    await screen.findByTestId('Editor-sync');
    act(() => api.Editor.link('C'));
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().panels[0].extension).toEqual({ ...first.extension, syncController: true });
    expect(dashboard().syncGroups[0].panelIds).toEqual(['A', 'C']);
});

test('Save keeps live records, ignores a deleted peer and prunes invalid leftovers', async () => {
    const { api, commands, dashboard } = syncEditor('B', [linked]);
    await screen.findByTestId('Options-sync');
    act(() => { api.Editor.link('A'); api.Options.setColor('green'); });
    const legacy = { id: 'future', panelIds: { unknown: 1 } };
    const extra = { id: 'new', name: 'New', panelIds: ['X', 'Y'], extra: 17 };
    act(() => commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: { ...board.dashboard,
        panels: [...board.dashboard.panels.filter((p: any) => p.id !== 'C'), { ...videoB, id: 'X' }, { ...videoB, id: 'Y' }],
        syncGroups: [null, legacy, { ...linked, extra: 99 }, extra],
    } }))));
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([null, legacy, { ...linked, panelIds: ['A', 'B'], color: 'green', extra: 99 }, extra]);
});

test('a vanished first target cannot create a singleton or restore a deleted panel', async () => {
    const { api, commands, dashboard } = syncEditor('B');
    await screen.findByTestId('Options-sync');
    act(() => api.Editor.link('C'));
    act(() => commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: { ...board.dashboard,
        panels: board.dashboard.panels.filter((p: any) => p.id !== 'C'),
    } }))));
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([]);
    expect(dashboard().panels.map((p: any) => p.id)).toEqual(['A', 'B']);
});

test('suspended and republished slots cannot mutate the draft through old sync actions', async () => {
    const { api, store, dashboard } = syncEditor('A', [linked]);
    await screen.findByTestId('Editor-sync');
    const stale = api.Options;
    const edit = () => { stale.link('B'); stale.unlink('C'); stale.setColor('red'); stale.leave(); };
    jest.mocked(requestRegistry).mockRejectedValueOnce(Error('offline'));
    await act(async () => { notifyRegistryChange('unpublish', 'notes'); edit(); });
    expect(screen.queryByTestId('Editor-sync')).toBeNull();
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    await screen.findByTestId('Options-sync');
    act(edit);
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    expect(api.Options.linkedPanelIds).toEqual(['C']);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([linked]);
});

test('a canceled link does not disturb a concurrent group formed on the live board', async () => {
    const { api, commands, dashboard } = syncEditor('B', [], [{ ...chart1, id: 'D' }]);
    await screen.findByTestId('Editor-sync');
    act(() => { api.Editor.link('C'); api.Editor.unlink('C'); api.Editor.link('A'); });
    expect(api.preview.linkedPanelIds).toEqual(['A']);
    const cd = { id: 'cd', name: 'CD', panelIds: ['C', 'D'] };
    act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, syncGroups: [cd] },
    }))));
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([cd, expect.objectContaining({ panelIds: ['B', 'A'] })]);
});

test('chosen color survives both a deleted sibling and a stale missing member before linking', async () => {
    const { api, commands, dashboard } = syncEditor('B');
    await screen.findByTestId('Options-sync');
    act(() => { api.Editor.setColor('#22c55e'); api.Editor.link('C'); api.Editor.link('A'); });
    act(() => commands.updateBoards(boards => boards.map(board => ({
        ...board, dashboard: { ...board.dashboard, panels: board.dashboard.panels.filter((p: any) => p.id !== 'C') },
    }))));
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([expect.objectContaining({ panelIds: ['B', 'A'], color: '#22c55e' })]);

    const second = syncEditor('A', [{ id: 'stale', name: 'Stale', panelIds: ['A', 'gone'] }]);
    await screen.findAllByTestId('Editor-sync');
    act(() => { second.api.Editor.setColor('#22c55e'); second.api.Editor.link('B'); });
    expect(second.api.preview.color).toBe('#22c55e');
    expect(second.api.preview.linkedPanelIds).toEqual(['B']);
    fireEvent.click(screen.getAllByTestId('save').at(-1)!);
    expect(second.dashboard().syncGroups).toEqual([expect.objectContaining({ panelIds: ['A', 'B'], color: '#22c55e' })]);
});

test('non-array legacy syncGroups disable sync editing and stay intact on Save', async () => {
    const legacyObject = { version: 2, links: [['A', 'C']] };
    const api = {} as Record<'Editor' | 'Options' | 'preview', ExtensionPanelSync>;
    function Slot({ name }: { name: keyof typeof api }) {
        api[name] = usePanelSync()!;
        return <output data-testid={name + '-sync'} />;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        syncController: true, Editor: () => <Slot name="Editor" />, Options: () => <Slot name="Options" />, View: () => <Slot name="preview" />,
    } });
    const base = CheckDataCompatibility(raw, 'dsh');
    const board = { ...base, dashboard: { ...base.dashboard, panels: [videoA, videoB, chart1], syncGroups: legacyObject } };
    let read!: ReturnType<typeof useReadTabsTransaction>;
    function Host() {
        read = useReadTabsTransaction();
        return <CreatePanel pBoardInfo={board} pBoardTimeMinMax={{ min: 150, max: 350 }} pPanelId="B" pType="edit"
            pLoopMode={false} pChartVariableId="v" pModifyState={{ id: '', state: false }} pSetModifyState={jest.fn()}
            pOnSaveTimeRange={jest.fn()} pMoveTimeRange={jest.fn()} pMoveDistanceRange={jest.fn()} pSetIsSaveModal={jest.fn()}
            pSetType={jest.fn()} pSetCreateModal={jest.fn()} pOnTimeSourceChange={jest.fn()} onPanelEdited={jest.fn()} />;
    }
    render(<TabsTestRoot initialBoards={[board]}><Host /></TabsTestRoot>);
    await screen.findByTestId('Editor-sync');
    expect(api.Editor.canEdit).toBe(false);
    act(() => { api.Editor.link('C'); api.Editor.setColor('#22c55e'); });
    fireEvent.click(screen.getByTestId('save'));
    expect(read.getBoards()[0].dashboard.syncGroups).toEqual(legacyObject);
});

test('a newly selected extension can call usePanelSync in its initial mount effect', async () => {
    let previewSync!: ExtensionPanelSync;
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        syncController: true, defaults: { text: 'ok' },
        Editor() {
            const sync = usePanelSync()!;
            useEffect(() => {
                if (sync.canEdit) { sync.setColor('#22c55e'); sync.link('chart'); }
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, []);
            return <div data-testid="auto-link-editor" />;
        },
        View() {
            previewSync = usePanelSync()!;
            return <div data-testid="auto-link-preview" />;
        },
    } });
    const { read } = editor(undefined, undefined, undefined, undefined, { panels: [
        withdrawn, { ...note, extension: videoA.extension }, { ...chart1, id: 'chart' },
    ] });
    await chooseType('Published note (notes/note)');
    await screen.findByTestId('auto-link-editor');
    await waitFor(() => expect(previewSync?.linkedPanelIds).toEqual(['note', 'chart']));
    expect(previewSync.color).toBe('#22c55e');
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).toHaveBeenCalledTimes(1);
    const next = read.getBoards()[0].dashboard;
    const created = next.panels.at(-1);
    expect(next.syncGroups).toEqual([expect.objectContaining({ panelIds: ['note', 'chart', created.id], color: '#22c55e' })]);
});

test('an extension detour keeps the edited Line series, transforms and stable editor ID', async () => {
    const ids = new Set<string>();
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        View() { ids.add(usePanel().panel.id); return <span>Note preview</span>; },
        Editor() { ids.add(usePanel().panel.id); return <span>Note editor</span>; },
    } });
    editor('chart', { type: 'Line', id: 'chart', title: 'Line A',
        blockList: [{ id: 'source', type: 'tag', table: 'T', tag: 'a', time: 'TIME', value: 'VALUE' }],
        transformBlockList: [{ id: 'transformed', alias: 'sum' }] });
    fireEvent.change(await screen.findByTestId('title'), { target: { value: 'Edited' } });
    await chooseType('Published note (notes/note)');
    await screen.findByText('Note editor');
    await screen.findByText('Note preview');
    await chooseType('Line');
    fireEvent.click(screen.getByTestId('save'));
    const saved = savedBoard().panels[2];
    expect(saved).toMatchObject({ id: 'chart', type: 'Line', title: 'Edited',
        blockList: [{ id: 'source', tag: 'a' }], transformBlockList: [{ id: 'transformed', alias: 'sum' }] });
    expect(saved).not.toHaveProperty('extension');
    expect(ids).toEqual(new Set(['chart']));
});

test('unsaved extension and TQL settings survive switching only inside this dialog', async () => {
    const view = editor('chart');
    fireEvent.change(await screen.findByTestId('tql-path'), { target: { value: 'working.tql' } });
    await chooseType('Published note (notes/note)');
    fireEvent.change(await screen.findByLabelText('Note text'), { target: { value: 'working text' } });
    fireEvent.change(screen.getByTestId('child-board-path'), { target: { value: 'dir/board.DSH' } });
    fireEvent.click(screen.getByTestId('theme'));
    fireEvent.click(await screen.findByText('chalk'));
    await chooseType('Tql chart');
    expect(await screen.findByTestId('tql-path')).toHaveValue('working.tql');
    await chooseType('Published note (notes/note)');
    expect(await screen.findByLabelText('Note text')).toHaveValue('working text');
    fireEvent.click(screen.getByTestId('save'));
    const saved = savedBoard().panels[2];
    expect(saved.extension.settings.text).toBe('working text');
    expect(saved).toMatchObject({ theme: 'chalk', childBoard: 'dir/board.DSH' });
    expect(saved).not.toHaveProperty('tqlInfo');
    view.unmount();
    editor('chart');
    await chooseType('Published note (notes/note)');
    expect(await screen.findByLabelText('Note text')).toHaveValue('initial');
});

test('the board picker keeps the first space of a root filename through Save and openBoard', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const listing = jest.mocked(getFileList);
    listing.mockResolvedValue({ data: { children: [{ name: ' 002.DSH', type: '.dsh' }, { name: '002.DSH', type: '.dsh' }] } } as any);
    try {
        editor('note');
        fireEvent.click(await screen.findByRole('button', { name: 'Select file' }));
        fireEvent.click(await screen.findByText(' 002.DSH', { trim: false }), { detail: 1 });
        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        fireEvent.click(screen.getByTestId('save'));
        openBoard(savedBoard().panels[1].childBoard);
        expect(open.mock.calls[0][0]).toEqual(expect.stringMatching(/\/%20002\.DSH$/));
    } finally {
        open.mockRestore();
        listing.mockResolvedValue({ data: { children: [] } } as any);
    }
});

test('a late column response cannot replace the active extension draft', async () => {
    let finish!: () => void;
    jest.mocked(getTableInfo).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ data: { rows: [['TIME', 6, 0, 1, 16777216], ['VALUE', 20, 0, 2, 0]] } } as any);
    }));
    openTagChart();
    await waitFor(() => expect(finish).toBeDefined());
    await chooseType('Published note (notes/note)');
    fireEvent.change(await screen.findByLabelText('Note text'), { target: { value: 'current draft' } });
    await act(async () => finish());
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[2].extension.settings.text).toBe('current draft');
});

test.each([
    [' 002.DSH', '/ 002.DSH'],
    ['  002.DSH  ', '/002.DSH'],
])('the editor resolves an existing child link %j with a trimmed sibling on disk', async (path, expected) => {
    const files = new Map(['/000.dsh', '/ 002.DSH', '/002.DSH', '/002.txt', '/003.DSH/keep'].map(name => [name, JSON.stringify({ name, dashboard: { panels: [] } })]));
    const read = jest.spyOn(fileTree, 'getFiles').mockImplementation(async name => files.get(name) as any);
    try {
        editor('note', undefined, path);
        expect(await screen.findByTestId('child-board-path')).toHaveValue(path);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open file' })); });
        expect(read).toHaveBeenCalledWith(expected, { rawText: true });
        expect(read).toHaveBeenCalledTimes(1);
    } finally { read.mockRestore(); }
});

test.each([
    [' 002.DSH', undefined, ' 002.DSH'],
    ['old.dsh', '  002.DSH ', '002.DSH'],
    ['old.dsh', '/ 002.DSH', '/ 002.DSH'],
])('an existing link %j and a newly typed link %j keep their own spelling on save', async (saved, typed, expected) => {
    editor('note', undefined, saved);
    const input = await screen.findByTestId('child-board-path');
    if (typed !== undefined) fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[1]).toEqual({ ...note, childBoard: expected });
});

test.each([[' 002.DSH', '/002.DSH'], ['/ 002.DSH', '/ 002.DSH']])('a typed board link %j opens the same file as openBoard', async (input, path) => {
    const read = jest.spyOn(fileTree, 'getFiles').mockResolvedValue('{"dashboard":{"panels":[]}}' as any);
    try {
        editor('note');
        fireEvent.change(await screen.findByTestId('child-board-path'), { target: { value: input } });
        fireEvent.click(screen.getByRole('button', { name: 'Open file' }));
        await waitFor(() => expect(read).toHaveBeenCalledWith(path, { rawText: true }));
    } finally { read.mockRestore(); }
});

function mockTagTable() {
    jest.mocked(getTableList).mockResolvedValueOnce({ success: true, data: {
        columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TYPE', 'FLAG', 'DB_ID'],
        rows: [['MACHBASEDB', 'SYS', 1, 'TAG', 6, 0, -1]],
    } } as any);
}

function openTagChart() {
    mockTagTable();
    editor('chart', { type: 'Line', id: 'chart', title: 'Line A',
        blockList: [{ id: 'source', type: 'tag', table: 'MACHBASEDB.SYS.TAG', userName: 'SYS', time: 'TIME', value: 'VALUE' }] });
}

test.each([true, false])('switching to an extension ignores late formula validation (success %s)', async success => {
    const pending: Array<() => void> = [];
    const probe = jest.spyOn(machiot, 'getTqlChart').mockImplementation(() => new Promise(resolve => {
        pending.push(() => resolve({ data: { success, data: { rows: [[1]] } } } as any));
    }));
    jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: [['TIME', 6, 0, 1, 16777216], ['VALUE', 20, 0, 2, 0]] } } as any);
    try {
        openTagChart();
        fireEvent.click(await screen.findByTestId('formula-toggle'));
        const input = await screen.findByTestId('formula-input');
        fireEvent.change(input, { target: { value: 'value * 2' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(pending.length).toBeGreaterThan(0);
        await chooseType('Published note (notes/note)');
        fireEvent.change(await screen.findByLabelText('Note text'), { target: { value: 'current draft' } });
        await act(async () => { pending.forEach(finish => finish()); });
        fireEvent.click(screen.getByTestId('save'));
        expect(savedBoard().panels[2].extension.settings.text).toBe('current draft');
    } finally { probe.mockRestore(); }
});

test.each([
    [1789992001163, 1789992001839],
    [1789992001163.5, 1789992001839.75],
])('a custom TQL range keeps %s to %s milliseconds from preview through save', async (start, end) => {
    const timeRange = { start, end, refresh: 'Off' };
    const tqlInfo = { path: 'info.tql', params: [{ name: '$from_ms', value: 'start' }, { name: '$to_ms', value: 'end' }] };
    editor('chart', { type: 'Tql chart', id: 'chart', title: 'ms', useCustomTime: true, timeRange, tqlInfo });
    fireEvent.click(await screen.findByTestId('apply'));
    const preview = mockPreview.mock.calls.at(-1)[0];
    fireEvent.click(screen.getByTestId('save'));
    const url = (panel: any) => TqlChartParser(panel.tqlInfo, panel.timeRange, { IntervalType: 'sec', IntervalValue: 1 }, []);
    expect(url(preview)).toEqual(url(savedBoard().panels[2]));
    expect(preview.timeRange).toMatchObject({ start: timeRange.start, end: timeRange.end });
});

test('a rejected async validator cannot escape preview or save an invalid draft', async () => {
    const validate = jest.fn(async () => { throw Error('rejected preview'); });
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        Editor, View: () => <div>Bad preview</div>, validateSettings: { text: validate as any },
    } });
    const { read } = editor();
    fireEvent.click(await screen.findByTestId('chart-type'));
    fireEvent.click(await screen.findByText('Published note (notes/note)'));
    const input = await screen.findByRole('textbox', { name: 'Note text' });
    const before = read.getBoards();
    await act(async () => { fireEvent.change(input, { target: { value: 'change' } }); });
    expect(validate).toHaveBeenCalled();
    expect(screen.queryByText('Bad preview')).toBeNull();
    fireEvent.click(screen.getByTestId('save'));
    expect(await screen.findByText(/Invalid validation result for "text"/)).toBeVisible();
    expect(mockSave).not.toHaveBeenCalled();
    expect(read.getBoards()).toBe(before);
});

test.each(['last', 'now'])('a LOG preview reads the time column only for data-relative ranges (%s)', async end => {
    const bounds = jest.spyOn(machiot, 'fetchBlockTimeMinMax').mockResolvedValue([[0, 3600000000000]]);
    try {
        const block = { id: 'b', type: 'log', table: 'SYS.EVENTS', time: '_ARRIVAL_TIME', useCustom: true,
            timeType: 6, filter: [], values: [{ value: 'VALUE', aggregator: 'avg' }] };
        editor('chart', { type: 'Line', id: 'chart', title: 'events', blockList: [block], useCustomTime: false, chartOptions: {} }, undefined, { start: end + '-1h', end });
        fireEvent.click(await screen.findByTestId('apply'));
        if (end === 'now') {
            await act(async () => {});
            expect(bounds).not.toHaveBeenCalled();
        } else await waitFor(() => expect(bounds).toHaveBeenCalledWith(expect.objectContaining({ type: 'log', table: 'SYS.EVENTS' }), undefined));
    } finally { bounds.mockRestore(); }
});

test('a targeted withdrawal fences synchronous editor callbacks and preserves the draft across a failed read', async () => {
    const callbacks: ExtensionEditorProps['onChange'][] = [];
    const validate = jest.fn(() => undefined);
    const definition = {
        Editor(props: ExtensionEditorProps) {
            callbacks.push(props.onChange);
            return <Editor {...props} />;
        },
        View: () => <div>Live note</div>,
        validateSettings: { text: validate },
    };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition });
    editor('note');
    const input = await screen.findByLabelText('Note text');
    fireEvent.change(input, { target: { value: 'my draft' } });
    const stale = callbacks[callbacks.length - 1];
    validate.mockClear();
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(validate).toHaveBeenCalled();
    jest.mocked(requestRegistry).mockRejectedValueOnce(Error('offline'));
    await act(async () => {
        notifyRegistryChange('unpublish', 'notes');
        stale({ text: 'old callback' });
        fireEvent.click(screen.getByTestId('save'));
    });
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Note text')).toBeNull();
    await act(async () => { notifyRegistryChange('publish', 'notes'); });
    expect(await screen.findByLabelText('Note text')).toHaveValue('my draft');
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[1].extension.settings.text).toBe('my draft');
});

jest.mock('mermaid', () => ({ initialize: jest.fn(), run: jest.fn() }));

describe.each(['Extension', 'Tql chart'])('legacy %s editor fields', type => {
    test.each([{}, { length: 3 }])('saving and switching to Line leave the source %p untouched', async blockList => {
        const chart = type === 'Extension' ? { ...note, id: 'chart' } : { id: 'chart', type, tqlInfo: { path: 'keep.tql', params: [] } };
        const source = { ...chart, blockList, transformBlockList: {} };
        const snapshot = structuredClone(source);
        const open = async () => {
            const view = editor('chart', source);
            if (type === 'Extension') await screen.findByLabelText('Note text');
            else expect(await screen.findByTestId('tql-path')).toHaveValue('keep.tql');
            return view;
        };
        const view = await open();
        const before = view.read.getBoards()[0].dashboard.panels[2];
        fireEvent.click(screen.getByTestId('save'));
        // The compatibility loader repairs TQL transforms to [] before the editor receives them.
        expect(savedBoard().panels[2]).toMatchObject({ blockList, transformBlockList: before.transformBlockList });
        expect(before.blockList).toEqual(blockList);
        expect(source).toEqual(snapshot);
        view.unmount();
        mockSave.mockClear();
        await open();
        await chooseType('Line');
        expect(await screen.findByTestId('tab-series')).toBeVisible();
        fireEvent.click(screen.getByTestId('save'));
        expect(savedBoard().panels[2]).toMatchObject({ type: 'Line', blockList: [], transformBlockList: [] });
        expect(source).toEqual(snapshot);
    });
});

test('a TQL editor ignores inactive transforms with empty aliases', async () => {
    editor('chart', { type: 'Tql chart', id: 'chart', tqlInfo: { path: 'keep.tql', params: [] }, transformBlockList: [{ alias: '' }] });
    await screen.findByTestId('tql-path');
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[2].transformBlockList).toEqual([{ alias: '' }]);
});

test.each([
    { code: 'tag-required', block: { type: 'tag', tag: '' } },
    { code: 'missing-time', block: { time: '', tableInfo: [['VALUE', 20]] } },
    { code: 'missing-value', block: { time: 'TIME', tableInfo: [['TIME', 6]] } },
])('only registered block panels enforce $code on a row without an ID or with ID zero', async ({ code, block }) => {
    const chart = { id: 'chart', type: 'Future', blockList: [block], transformBlockList: [] };
    const original = structuredClone(chart);
    const picker = jest.spyOn(panelOptions, 'default').mockReturnValue(<></>);
    try {
        for (const id of [undefined, 0]) {
            const row = { ...DefaultTagTableOption, tag: 'TAG1', ...block, id };
            const line = { ...chart, type: 'Line', blockList: [row] };
            expect(getPanelEditorIssue(line)).toEqual({ code, params: { blockId: 0 } });
            const board = CheckDataCompatibility(raw, 'dsh');
            board.dashboard.panels[2] = line;
            const view = renderEditor('chart', board);
            await screen.findByTestId('tab-series');
            fireEvent.click(screen.getByTestId('save'));
            expect(mockSave).not.toHaveBeenCalled();
            view.unmount();
        }
        const board = CheckDataCompatibility(raw, 'dsh');
        board.dashboard.panels[2] = chart;
        renderEditor('chart', board);
        await screen.findByTestId('time-edit');
        fireEvent.click(screen.getByTestId('save'));
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(mockSave.mock.calls[0][0].dashboard.panels[2].blockList).toEqual(original.blockList);
        expect(chart).toEqual(original);
    } finally { picker.mockRestore(); }
});

test('an unregistered panel ignores inactive range and transform fields in the editor', async () => {
    const chart = { id: 'chart', type: 'Future', blockList: [{ time: 'OD', timeBaseTime: true, timeType: 20 }], transformBlockList: [{ alias: '' }] };
    // Normal file loading and the type picker only admit registered types.
    const picker = jest.spyOn(panelOptions, 'default').mockReturnValue(<></>);
    try {
        const board = CheckDataCompatibility(raw, 'dsh');
        board.dashboard.panels[2] = chart;
        const { read } = renderEditor('chart', board);
        expect(await screen.findByTestId('time-edit')).toBeVisible();
        expect(screen.queryByTestId('distance-edit')).toBeNull();
        expect(screen.queryByTestId('tab-series')).toBeNull();
        fireEvent.click(screen.getByTestId('save'));
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(read.getBoards()[0].dashboard.panels[2]).toMatchObject(chart);
    } finally { picker.mockRestore(); }
});

test('host-only edits keep unreadable array settings and the newest grid row', async () => {
    const legacy = { ...note, id: 'chart', y: 0, extension: { ...note.extension, settings: [{ text: 'keep', rowKey: 'custom' }] } };
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { Editor, View: () => null } });
    const { commands } = editor('chart', legacy);
    expect(await screen.findByLabelText('Note text')).toHaveValue('');
    fireEvent.change(screen.getByTestId('title'), { target: { value: 'updated' } });
    act(() => { commands.updateBoards(boards => boards.map(b => ({ ...b, dashboard: { ...b.dashboard,
        panels: b.dashboard.panels.map((item: any) => item.id === 'chart' ? { ...item, y: 7 } : item) } }))); });
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[2]).toEqual({ ...legacy, y: 7, title: 'updated' });
});

test('cancel keeps the complete Line draft, confirm removes transforms and their secondary axis references', async () => {
    const panel = { id: 'chart', type: 'Line', title: 'Line A', yAxisOptions: [{}, { useBlockList: [0, 100, 101] }],
        blockList: [{ id: 'source', type: 'tag', table: 'T', tag: 'a', time: 'TIME', value: 'VALUE' }],
        transformBlockList: [{ id: 't', alias: 'sum', value: 'A', selectedBlockIdxList: [0] }] };
    const view = editor('chart', panel);
    await chooseType('Geomap');
    fireEvent.click(await screen.findByTestId('cancel'));
    expect(screen.getByTestId('chart-type')).toHaveTextContent('Line');
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave.mock.calls[0][0].dashboard.panels[2]).toMatchObject(panel);
    view.unmount();
    mockSave.mockClear();
    editor('chart', panel);
    await chooseType('Geomap');
    fireEvent.click(await screen.findByTestId('confirm'));
    fireEvent.click(screen.getByTestId('save'));
    const saved = mockSave.mock.calls[0][0].dashboard.panels[2];
    expect(saved.type).toBe('Geomap');
    expect(saved.transformBlockList).toEqual([]);
    expect(saved.yAxisOptions[1].useBlockList).toEqual([0]);
});

test.each(['network', '500'])('Apply and Save stay blocked from a V$ switch through a failed catalog request (%s)', async failure => {
    let fail!: () => void;
    jest.mocked(getTableList).mockImplementationOnce(() => new Promise((resolve, reject) => {
        fail = () => failure === 'network' ? reject(Error('offline')) : resolve({ status: 500, data: { success: false } } as any);
    }));
    const { edited } = editor('chart', { type: 'Pie', id: 'chart', title: 'Pie A',
        blockList: [{ id: 'tag', type: 'tag', table: 'F.SYS.V$X_STATION_STAT', userName: 'SYS', name: 'NAME', tag: 'TAG1' }] });
    await chooseType('Line');
    const before = mockPreview.mock.calls.length;
    const attempt = () => {
        fireEvent.click(screen.getByTestId('apply'));
        fireEvent.click(screen.getByTestId('save'));
        expect(edited).not.toHaveBeenCalled();
        expect(mockSave).not.toHaveBeenCalled();
    };
    attempt();
    expect(mockPreview).toHaveBeenCalledTimes(before);
    await act(async () => fail());
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to fetch table names.');
    attempt();
    expect(screen.getByTestId('chart-type')).toHaveTextContent('Line');
    jest.mocked(getTableList).mockResolvedValueOnce({ success: true, data: {
        columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TYPE', 'FLAG', 'DB_ID'],
        rows: [['F', 'SYS', 18, 'X_STATION', 6, 0, 5]],
    } } as any);
    jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows: [
        ['DEVICE', 5, 80, 0, 134217728], ['TIME', 6, 8, 1, 16777216], ['VALUE', 20, 8, 2, 33554432],
    ] } } as any);
    await act(async () => { fireEvent.click(screen.getByTestId('retry-table-conversion')); });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[2].blockList[0]).toMatchObject({ table: 'F.SYS.X_STATION', name: 'DEVICE', tag: 'TAG1' });
});

test.each([false, true])('saving a converted V$ panel waits for the base DEVICE column and keeps TAG1, expanded=%s', async useCustom => {
    let reply!: () => void;
    const columns = jest.mocked(getTableInfo);
    columns.mockImplementationOnce(() => new Promise(resolve => {
        reply = () => resolve({ success: true, data: { rows: [
            ['DEVICE', 5, 80, 0, 134217728], ['TIME', 6, 8, 1, 16777216], ['VALUE', 20, 8, 2, 33554432],
        ] } } as any);
    }));
    mockTagTable();
    editor('chart', { type: 'Pie', id: 'chart', title: 'Pie A', blockList: [
        { id: 'tag', type: 'tag', table: 'MACHBASEDB.SYS.V$TAG_STAT', userName: 'SYS', name: 'NAME', tag: 'TAG1', useCustom,
            filter: [{ column: 'NAME', operator: 'in', value: 'TAG1', useFilter: true }] },
    ] });
    await chooseType('Line');
    await waitFor(() => expect(reply).toBeDefined());
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => reply());
    fireEvent.click(screen.getByTestId('save'));
    const block = savedBoard().panels[2].blockList[0];
    expect(block).toMatchObject({ table: 'MACHBASEDB.SYS.TAG', name: 'DEVICE', tag: 'TAG1', useCustom });
    expect(block.filter[0]).toMatchObject({ column: 'DEVICE', value: 'TAG1' });
});

test.each(['echo', 'edit', 'reset'])('an empty extension fallback keeps the saved array until edited (%s)', async action => {
    const original = [{ text: 'keep', rowKey: 'x' }];
    const legacy = { ...note, id: 'chart', extension: { ...note.extension, settings: original } };
    const received = jest.fn();
    function Echo({ settings, onChange }: ExtensionEditorProps) {
        useEffect(() => {
            received(settings);
            onChange(settings);
        }, [onChange, settings]);
        return <>
            <button onClick={() => onChange({ title: 'updated' })}>Change note</button>
            <button onClick={() => onChange({})}>Clear note</button>
        </>;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { Editor: Echo, View: () => null } });
    const { store } = editor('chart', legacy);
    const change = await screen.findByText('Change note');
    expect(received).toHaveBeenCalledWith({});
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    if (action !== 'echo') {
        fireEvent.click(change);
        expect(hasDirtyPanel(store, 'board')).toBe(true);
        if (action === 'reset') fireEvent.click(screen.getByText('Clear note'));
    }
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[2].extension.settings).toEqual(action === 'echo' ? original : action === 'edit' ? { title: 'updated' } : {});
    expect(legacy.extension.settings).toEqual([{ text: 'keep', rowKey: 'x' }]);
});

test('a pending typed stat view and the row added from it both retain TAG1 when saving Line', async () => {
    mockTagTable();
    const replies: Array<() => void> = [];
    const rows = [['DEVICE', 5, 80, 0, 134217728], ['TIME', 6, 8, 1, 16777216], ['VALUE', 20, 8, 2, 33554432]];
    jest.mocked(getTableInfo).mockImplementation(() => new Promise(resolve => {
        replies.push(() => resolve({ success: true, data: { rows } } as any));
    }));
    editor('chart', { type: 'Gauge', id: 'chart', title: 'Typed view', blockList: [
        { id: 'source', type: 'tag', table: '{{table}}', userName: 'SYS', name: 'NAME', tag: 'TAG1', useCustom: false,
            time: 'TIME', value: 'VALUE', aggregator: 'avg', alias: '', diff: 'none',
            filter: [{ column: 'NAME', operator: 'in', value: 'TAG1', useFilter: true }] },
    ] });
    fireEvent.change(await screen.findByTestId('table'), { target: { value: 'MACHBASEDB.SYS.V$TAG_STAT' } });
    await chooseType('Line');
    await waitFor(() => expect(replies).toHaveLength(1));
    fireEvent.click(screen.getByTestId('add-series'));
    await waitFor(() => expect(replies).toHaveLength(2));
    await act(async () => replies[0]());
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => replies[1]());
    fireEvent.click(screen.getByTestId('save'));
    const saved = savedBoard().panels[2].blockList;
    expect(saved).toHaveLength(2);
    for (const row of saved) {
        expect(row).toMatchObject({ table: 'MACHBASEDB.SYS.TAG', name: 'DEVICE', tag: 'TAG1' });
        expect(row.filter[0]).toMatchObject({ column: 'DEVICE', value: 'TAG1' });
    }
});

for (const useCustom of [true, false]) test.each(['blur', 'Enter', 'apply', 'save'])('typed V$ waits for %s before reading columns, expanded=' + useCustom, async action => {
    jest.mocked(getTableList).mockResolvedValueOnce({ success: true, data: {
        columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TYPE', 'FLAG', 'DB_ID'],
        rows: [['F', 'SYS', 17, 'X', 6, 0, 5], ['F', 'SYS', 18, 'X_STATION', 6, 0, 5]],
    } } as any);
    let reply!: () => void;
    const columns = jest.mocked(getTableInfo).mockReset().mockImplementation(() => new Promise(resolve => {
        reply = () => resolve({ data: { rows: [
            ['DEVICE', 5, 80, 0, 134217728], ['TIME', 6, 8, 1, 16777216], ['VALUE', 20, 8, 2, 33554432],
        ] } } as any);
    }));
    editor('chart', { type: 'Line', id: 'chart', title: 'A', blockList: [
        { id: 'tag', type: 'tag', table: 'CUSTOM', customTable: true, name: 'NAME', tag: 'TAG1', useCustom, time: 'TIME', value: 'VALUE' },
    ] });
    const input = await screen.findByTestId('table');
    fireEvent.focus(input);
    for (const table of ['F.SYS.V$X_STAT', 'F.SYS.V$X_STATION_STA', 'F.SYS.V$X_STATION_STAT']) {
        await act(async () => { fireEvent.change(input, { target: { value: table } }); });
        expect(input).toHaveValue(table);
        expect(columns).not.toHaveBeenCalled();
    }
    if (action === 'blur') fireEvent.blur(input);
    else if (action === 'Enter') fireEvent.keyDown(input, { key: action });
    else fireEvent.click(screen.getByTestId(action));
    await waitFor(() => expect(columns).toHaveBeenCalledWith(5, 18));
    expect(columns).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('save'));
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => reply());
    expect(mockSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('save'));
    expect(savedBoard().panels[2].blockList[0]).toMatchObject({ table: 'F.SYS.X_STATION', name: 'DEVICE', tag: 'TAG1', useCustom });
});

test.each([false, true])('the first child layout effect can color and link a new controller (strict %s)', async strict => {
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        syncController: true, View: () => null,
        Editor() {
            const { canEdit, setColor, link } = usePanelSync()!;
            useLayoutEffect(() => {
                if (canEdit) { setColor('#f00'); link('C'); }
                // Only the initial slot mount issues these commands.
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, []);
            return <span>Linked on mount</span>;
        },
    } });
    const source = JSON.parse(raw);
    source.dashboard = { panels: [chart1], syncGroups: [] };
    const { read } = renderEditor(undefined, CheckDataCompatibility(JSON.stringify(source), 'dsh'), strict);
    await chooseType('Published note (notes/note)');
    await screen.findByText('Linked on mount');
    fireEvent.click(screen.getByTestId('save'));
    const next = read.getBoards()[0].dashboard;
    expect(next.panels).toHaveLength(2);
    expect(next.syncGroups).toEqual([expect.objectContaining({ color: '#f00', panelIds: [next.panels[1].id, 'C'] })]);
});

for (const layout of [true, false]) test.each([true, false])('link before rerender or in a child layout effect uses the live controller role (promote %s, layout ' + layout + ')', async promote => {
    const controller = { ...videoA, id: 'C' };
    const host = await renderSyncDraft(hidden, promote ? chart1 : controller, undefined, layout ? promote : undefined);
    const issued = host.sync;
    const { dialog } = host;
    act(() => {
        dialog.update(board => ({ ...board, dashboard: { ...board.dashboard,
            panels: board.dashboard.panels.map((p: any) => p.id === 'C' ? (promote ? controller : chart1) : p) } }));
        if (!layout) issued.link('C');
    });
    const expected = promote ? { ...hidden, panelIds: ['C', 'D', 'B'] } : { id: expect.any(String), name: '', panelIds: ['B', 'C'] };
    expect(host.draft.previewSync.groups).toEqual([expected]);
    act(() => { expect(commitPanel(dialog, host.draft.panel, 'B', host.draft.commitSyncGroups).status).toBe('committed'); });
    expect(dialog.current()?.dashboard.syncGroups).toEqual([expected]);
});

test.each(['removed', 'duplicate'])('a stored link to a %s peer cannot dirty the draft or consume its color', async change => {
    const { api, commands, store, dashboard } = syncEditor('B');
    await screen.findByTestId('Editor-sync');
    const { link } = api.Editor;
    const toasts = renderHook(() => useToasterStore());
    act(() => {
        toast.remove();
        commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: change === 'removed'
            ? removeDashboardPanel(board.dashboard, 'C') : { ...board.dashboard, panels: [...board.dashboard.panels, chart1] } })));
        link('C');
    });
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    act(() => { api.Editor.setColor('#f00'); link('C'); });
    expect(toasts.result.current.toasts.map(item => item.message)).toEqual(Array(2).fill('Choose a valid panel to link.'));
    expect(api.Editor.color).toBe('#f00');
    act(() => { toast.remove(); link('A'); link('A'); });
    expect(toasts.result.current.toasts).toHaveLength(0);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([expect.objectContaining({ panelIds: ['B', 'A'], color: '#f00' })]);
});

test('a stored link can target a newly added panel absent from the original props', async () => {
    const { api, commands, dashboard } = syncEditor('B');
    await screen.findByTestId('Editor-sync');
    const { link } = api.Editor;
    act(() => {
        commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: { ...board.dashboard,
            panels: [...board.dashboard.panels, { ...chart1, id: 'Z' }] } })));
        link('Z');
    });
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([expect.objectContaining({ panelIds: ['B', 'Z'] })]);
});

test.each(['layout', 'later'])('a closed nested Dialog cannot edit links during %s effects', async when => {
    let closed!: ExtensionPanelSync;
    function Child() {
        closed = usePanelSync()!;
        return <div>Inner editor</div>;
    }
    function Parent() {
        const [open, setOpen] = useState(true);
        useLayoutEffect(() => { if (!open && when === 'layout') closed.link('C'); }, [open]);
        return <><button onClick={() => setOpen(false)}>Close editor</button>
            <Dialog open={open} onClose={() => setOpen(false)}><Child /></Dialog></>;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { syncController: true, Editor: Parent, View: () => null } });
    const { store, read } = editor('B', undefined, undefined, undefined, { panels: [videoA, videoB, chart1], syncGroups: [] });
    await screen.findByText('Inner editor');
    const toasts = renderHook(() => useToasterStore());
    act(() => toast.remove());
    fireEvent.click(screen.getByText('Close editor'));
    expect(screen.queryByText('Inner editor')).toBeNull();
    if (when === 'later') act(() => closed.link('C'));
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    fireEvent.click(screen.getByTestId('save'));
    expect(read.getBoards()[0].dashboard.syncGroups).toEqual([]);
    expect(toasts.result.current.toasts.map(item => item.message)).toEqual(['Sync groups can only be edited in the panel editor.']);
});

test.each([true, false])('layout commands on mount work without a read-only toast (StrictMode %p)', async strict => {
    const toasts = renderHook(() => useToasterStore());
    act(() => toast.remove());
    let calls = 0;
    function OnMount() {
        const initial = useRef(usePanelSync()!);
        useLayoutEffect(() => {
            if (!initial.current.canEdit) return;
            calls++;
            initial.current.setColor('#f00');
            initial.current.link('C');
        }, []);
        return <span>Mounted editor</span>;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { syncController: true, Editor: OnMount, View: () => null } });
    const source = JSON.parse(raw);
    source.dashboard = { panels: [chart1], syncGroups: [] };
    const { read } = renderEditor(undefined, CheckDataCompatibility(JSON.stringify(source), 'dsh'), strict);
    await chooseType('Published note (notes/note)');
    await screen.findByText('Mounted editor');
    fireEvent.click(screen.getByTestId('save'));
    const next = read.getBoards()[0].dashboard;
    expect(next.syncGroups).toEqual([expect.objectContaining({ color: '#f00', panelIds: [next.panels[1].id, 'C'] })]);
    expect(calls).toBe(strict ? 2 : 1);
    expect(toasts.result.current.toasts).toHaveLength(0);
});

for (const timing of ['same turn', 'next render']) test.each(['removed', 'duplicate', 'unsupported format'])(
    'live commands reject %s before editing the draft (' + timing + ')', async mode => {
        const { api, commands, dashboard, store } = syncEditor('B', [linked]);
        await screen.findByTestId('Editor-sync');
        const original = dashboard();
        const update = (value: any) => commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: value })));
        const invalid = mode === 'removed' ? removeDashboardPanel(original, 'B') : mode === 'duplicate'
            ? { ...original, panels: [...original.panels, videoB] } : { ...original, syncGroups: { version: 3 } };
        const toasts = renderHook(() => useToasterStore());
        const reject = (command: () => void) => {
            act(() => {
                toast.remove();
                update(invalid);
                if (timing === 'same turn') command();
            });
            if (timing === 'next render') act(command);
            expect(toasts.result.current.toasts.map(item => item.message)).toEqual([mode === 'unsupported format'
                ? 'Existing sync groups use an unsupported format.' : 'Sync groups can only be edited in the panel editor.']);
            act(() => update(original));
        };
        reject(() => api.Editor.setColor('blue'));
        expect(hasDirtyPanel(store, 'board')).toBe(false);
        act(() => api.Editor.setColor('#f00'));
        reject(() => api.Editor.link('C'));
        expect(api.Editor.color).toBe('#f00');
        fireEvent.click(screen.getByTestId('save'));
        expect(dashboard().syncGroups).toEqual([linked]);
    }
);

for (const invalidFormat of [false, true]) test.each(['link', 'unlink', 'leave', 'setColor'] as const)(
    'each %s uses one board snapshot and checks format before malformed panels (unsupported format ' + invalidFormat + ')', async action => {
        const host = await renderSyncDraft(ab, chart1);
        const live = host.dialog.current()!;
        const before = host.draft.previewSync;
        const read = jest.spyOn(host.dialog, 'current').mockReturnValueOnce({
            ...live, dashboard: { ...live.dashboard, panels: {}, ...(invalidFormat && { syncGroups: {} }) },
        } as any);
        const toasts = renderHook(() => useToasterStore());
        try {
            act(() => {
                toast.remove();
                const api = host.sync;
                if (action === 'leave') api.leave();
                else if (action === 'setColor') api.setColor('red');
                else if (action === 'link') api.link('C');
                else api.unlink('A');
            });
            expect(read).toHaveBeenCalledTimes(1);
            expect(host.draft.previewSync).toBe(before);
            expect(toasts.result.current.toasts.map(item => item.message)).toEqual([invalidFormat
                ? 'Existing sync groups use an unsupported format.' : 'Sync groups can only be edited in the panel editor.']);
        } finally {
            read.mockRestore();
        }
    }
);

test.each(['removed', 'duplicate'])('unlink rejects a %s peer without changing the original group', async mode => {
    const { api, store, dashboard, commands } = syncEditor('A', [linked]);
    await screen.findByTestId('Editor-sync');
    const original = dashboard();
    const update = (value: any) => commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: value })));
    const toasts = renderHook(() => useToasterStore());
    act(() => {
        toast.remove();
        update(mode === 'removed' ? removeDashboardPanel(original, 'C') : { ...original, panels: [...original.panels, chart1] });
        api.Options.unlink('C');
    });
    expect(hasDirtyPanel(store, 'board')).toBe(false);
    expect(toasts.result.current.toasts.map(item => item.message)).toEqual(['Choose a valid panel to unlink.']);
    act(() => update(original));
    expect(api.Options.linkedPanelIds).toEqual(['C']);
    fireEvent.click(screen.getByTestId('save'));
    expect(dashboard().syncGroups).toEqual([linked]);
});

test('a new controller cannot overwrite an ID taken while the editor was open', async () => {
    const { api, commands, dashboard, store } = syncEditor();
    await chooseType('Published note (notes/note)');
    const id = (await screen.findByTestId('Editor-sync')).textContent!.split('/')[0];
    const original = dashboard();
    const toasts = renderHook(() => useToasterStore());
    const dirty = hasDirtyPanel(store, 'board');
    act(() => {
        toast.remove();
        commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: { ...original, panels: [...original.panels, { ...chart1, id }] } })));
        api.Editor.link('C');
    });
    expect(hasDirtyPanel(store, 'board')).toBe(dirty);
    expect(api.Editor.linkedPanelIds).toEqual([]);
    expect(toasts.result.current.toasts.map(item => item.message)).toEqual(['Sync groups can only be edited in the panel editor.']);
});

test.each(['removed', 'duplicate', 'collision', 'non-array panels', 'non-array groups'])(
    'both sync slots lose permission when the panel is invalid (%s)', async mode => {
        const { api, commands, dashboard, store } = syncEditor(mode === 'collision' ? undefined : 'B');
        if (mode === 'collision') await chooseType('Published note (notes/note)');
        const id = (await screen.findByTestId('Editor-sync')).textContent!.split('/')[0];
        const original = dashboard();
        const dirty = hasDirtyPanel(store, 'board');
        expect([api.Editor.canEdit, api.Options.canEdit]).toEqual([true, true]);
        const next = mode === 'removed' ? removeDashboardPanel(original, id)
            : mode === 'non-array groups' ? { ...original, syncGroups: { version: 3 } }
            : { ...original, panels: mode === 'non-array panels' ? {} : [...original.panels, { ...videoB, id }] };
        act(() => {
            commands.updateBoards(boards => boards.map(board => ({ ...board, dashboard: next })));
            api.Editor.link('C');
        });
        expect([api.Editor.canEdit, api.Options.canEdit]).toEqual([false, false]);
        act(() => { api.Options.setColor('red'); api.Editor.link('A'); });
        expect(api.Options.color).toBeUndefined();
        expect(api.Editor.linkedPanelIds).toEqual([]);
        expect(hasDirtyPanel(store, 'board')).toBe(dirty);
        expect(dashboard()).toEqual(next);
    }
);

test.each(['link', 'unlink', 'leave', 'setColor', 'no edits', 'reverted'])(
    'a new sync group format preserves the live data and the %s draft', async mode => {
        const { api, commands, dashboard, edited } = syncEditor('B', [ab]);
        await screen.findByTestId('Editor-sync');
        const original = dashboard();
        const replace = (syncGroups: unknown) => act(() => commands.updateBoards(boards => boards.map(board =>
            ({ ...board, dashboard: { ...board.dashboard, syncGroups } }))));
        act(() => {
            if (mode === 'link') api.Editor.link('C');
            if (mode === 'unlink') api.Options.unlink('A');
            if (mode === 'leave') api.Editor.leave();
            if (mode === 'setColor' || mode === 'reverted') api.Options.setColor('red');
            if (mode === 'reverted') api.Editor.setColor('blue');
        });
        fireEvent.change(screen.getByTestId('title'), { target: { value: 'Keep draft' } });
        const peers = api.Editor.linkedPanelIds, color = api.Editor.color;
        const future = { version: 3, items: [ab] };
        replace(future);
        expect(api.Editor.canEdit).toBe(false);
        fireEvent.click(screen.getByTestId('save'));
        expect(dashboard().syncGroups).toEqual(future);
        if (mode !== 'no edits' && mode !== 'reverted') {
            expect(mockSave).not.toHaveBeenCalled();
            expect(edited).not.toHaveBeenCalled();
            expect(dashboard().panels).toEqual(original.panels);
            expect(screen.getByTestId('title')).toHaveValue('Keep draft');
            replace(original.syncGroups);
            expect(api.Editor.linkedPanelIds).toEqual(peers);
            expect(api.Options.color).toBe(color);
            fireEvent.click(screen.getByTestId('save'));
            expect(dashboard().syncGroups).toEqual(mode === 'link' ? [{ ...ab, panelIds: ['A', 'B', 'C'] }]
                : mode === 'setColor' ? [{ ...ab, color: 'red' }] : []);
        }
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(edited).toHaveBeenCalledTimes(1);
        expect(dashboard().panels[1].title).toBe('Keep draft');
    }
);

describe('series metadata in the editor', () => {
    const catalogRows = (id = 18, db = 5) => ({ success: true, data: {
        columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TYPE', 'FLAG', 'DB_ID'],
        rows: [['F', 'SYS', id, 'X', 6, 0, db], ['F', 'SYS', 77, 'OTHER', 6, 0, db]],
    } } as any);
    const columns = (value: string) => ({ success: true, data: { rows: [
        ['DEVICE', 5, 80, 0, 134217728], ['TIME', 6, 8, 1, 16777216], [value, 20, 8, 2, 33554432],
    ] } } as any);
    const series = { ...structuredClone(DefaultTagTableOption), id: 'tag', table: 'F.SYS.X', userName: 'SYS', name: 'DEVICE', tag: 'TAG1',
        time: 'TIME', value: 'OLD_VAL', tableInfo: columns('OLD_VAL').data.rows };
    const stat = { ...series, table: 'F.SYS.V$X_STAT', name: 'NAME', value: 'MAX_VALUE',
        tableInfo: [['NAME', 5, 80, 1, 0], ['MAX_VALUE', 20, 8, 2, 0], ['RECENT_ROW_TIME', 6, 8, 3, 0]] };
    const refresh = async (button = 'table-refresh') => { await act(async () => { fireEvent.click(screen.getByTestId(button)); }); };
    beforeEach(() => {
        jest.mocked(getVirtualTableInfo).mockReset().mockResolvedValue({ success: true, data: { rows: stat.tableInfo } } as any);
    });
    afterEach(() => { jest.mocked(getTableInfo).mockReset(); jest.mocked(getVirtualTableInfo).mockReset(); });

    for (const virtual of [false, true]) test.each(['hidden', 'whitespace', 'empty tag', 'expanded', 'inactive'])(
        'Pie to Geomap saves the visible condition (%s, stat ' + virtual + ')', async variant => {
            const block = virtual ? stat : series;
            const filter = { id: 'first', column: block.name, operator: 'in', value: 'OLD', useFilter: variant !== 'inactive',
                useTyping: variant === 'whitespace', typingValue: variant === 'whitespace' ? '  ' : '' };
            const useCustom = variant === 'expanded' || variant === 'inactive';
            const tag = variant === 'empty tag' ? '' : 'TAG1';
            const source = { ...block, filter: [filter], tag, useCustom };
            const before = structuredClone(source);
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            jest.mocked(getTableInfo).mockResolvedValue(columns('OLD_VAL'));
            editor('chart', { type: 'Pie', id: 'chart', blockList: [source] });
            if (virtual) await waitFor(() => expect(getVirtualTableInfo).toHaveBeenCalledWith(5, 'V$X_STAT', 'SYS'));
            await chooseType('Geomap');
            await waitFor(() => expect(screen.getByTestId('table')).toHaveValue('X'));
            expect(screen.getByTestId('add-filter')).toBeInTheDocument();
            fireEvent.click(screen.getByTestId('save'));
            const [saved] = savedBoard().panels[2].blockList;
            const expected = useCustom ? variant === 'expanded' ? 'OLD' : '' : tag;
            expect(GetFilterWhere(saved.filter, true, saved)).toBe(expected ? "DEVICE in ('" + expected + "')" : '');
            if (!useCustom && tag) expect(saved.filter[0].typingValue).toBe("DEVICE in ('TAG1')");
            expect(source).toEqual(before);
        }
    );

    const columnsApi = jest.mocked(getTableInfo);
    function saveMap() {
        fireEvent.click(screen.getByTestId('save'));
        const list = savedBoard().panels[2].blockList;
        expect(JSON.stringify(getBoardSaveData(mockSave.mock.calls[0][0]))).not.toMatch(/promotedTag|rowKey|tableRevision/);
        const { slots } = parseDashboardSeries('geomap', 'TIME_VALUE', list, [], [], [],
            { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } });
        return { list, sql: slots.map(slot => slot.query.sql) };
    }

    test.each(['empty', '500', 'pending', 'saved', 'typed', 'NAME empty', 'NAME 500'])(
        'saved Geomap keeps the full tag literal after reading columns (%s)', async mode => {
            const name = mode.startsWith('NAME') ? 'NAME' : 'DEVICE';
            const tag = name === 'NAME' ? 'T0' : "A'1";
            const source = { ...series, name, tag, useCustom: false, tableInfo: mode === 'saved' ? series.tableInfo : undefined,
                values: [{ id: 'v', value: 'OLD_VAL', aggregator: 'avg', alias: '' }],
                filter: [{ id: 'f', column: name, operator: 'in', value: 'OLD', useFilter: true, useTyping: true, typingValue: 'OLD' }] };
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            columnsApi.mockReset().mockImplementation(() => mode === 'pending' ? new Promise(() => {}) :
                Promise.resolve(mode.endsWith('empty') ? { success: true, data: { rows: [] } } : { status: 500, data: { reason: 'offline' } } as any));
            editor('chart', { type: 'Pie', id: 'chart', blockList: [source] });
            await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
            await chooseType('Geomap');
            if (mode === 'typed') fireEvent.click(screen.getByTestId('typing-toggle'));
            const { sql } = saveMap();
            expect(sql[0]).toContain(name === 'NAME' ? "NAME in ('T0')" : "DEVICE in ('A''1')");
        }
    );

    test.each(['duplicate', 'missing', 'missing split', 'via Tql', 'unique'])(
        'saved Geomap retargets each generated tag with %s series IDs', async mode => {
            const input = [0, 1].map(i => ({ ...series, id: mode.startsWith('missing') ? undefined : mode === 'unique' ? 'row' + i : 'same',
                name: 'NAME', tag: 'T' + i, useCustom: false, tableInfo: undefined, table: i && mode === 'missing split' ? 'F.SYS.OTHER' : series.table,
                filter: [{ id: 'f', column: 'DEVICE', operator: 'in', value: 'T' + i, useFilter: true, useTyping: false }] }));
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            columnsApi.mockReset().mockImplementation(() => new Promise(() => {}));
            editor('chart', { type: 'Pie', id: 'chart', blockList: input });
            await waitFor(() => expect(columnsApi).toHaveBeenCalledTimes(2));
            if (mode === 'via Tql') await chooseType('Tql chart');
            columnsApi.mockResolvedValue(columns('OLD_VAL'));
            await chooseType('Geomap');
            const { list, sql } = saveMap();
            const expected = ["DEVICE in ('T0')", "DEVICE in ('T1')"];
            expect(list.map((row: any) => GetFilterWhere(row.filter, true, row))).toEqual(expected);
            expect(sql.map(text => text.match(/(?:DEVICE|NAME) in \([^)]*\)/)?.[0])).toEqual(expected);
        }
    );

    test.each(['late', 'immediate', 'typing', 'late idless', 'manual SQL', 'manual numeric', 'stat conversion'])(
        'adding a Geomap series preserves only intentional SQL and pending conversions (%s)', async mode => {
            const converting = mode === 'stat conversion';
            const manual = mode.startsWith('manual');
            const source = { ...(converting ? stat : series), name: 'NAME', useCustom: manual, tableInfo: converting ? stat.tableInfo : undefined,
                id: mode === 'late idless' ? undefined : 'row', filter: [{ id: 'f', column: manual ? 'READING' : 'NAME',
                    operator: manual ? '>' : '=', value: manual ? '42' : '', useFilter: manual, useTyping: mode === 'manual SQL',
                    typingValue: manual ? 'READING > 42' : '' }] };
            const metadata = columns('OLD_VAL');
            metadata.data.rows.push(['READING', 20, 8, 3, 0]);
            const delayed = mode.startsWith('late') || converting;
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            columnsApi.mockReset().mockResolvedValue(metadata);
            const release: Array<() => void> = [];
            if (delayed) columnsApi.mockImplementation(() => new Promise(resolve => release.push(() => resolve(metadata))));
            editor('chart', { type: 'Pie', id: 'chart', blockList: [source] });
            await waitFor(() => expect(converting ? getVirtualTableInfo : columnsApi).toHaveBeenCalled());
            await chooseType('Geomap');
            if (mode === 'typing') fireEvent.click(screen.getByTestId('typing-toggle'));
            await act(async () => { fireEvent.click(screen.getByTestId('add-series')); });
            if (delayed) {
                expect(release.length).toBeGreaterThanOrEqual(2);
                columnsApi.mockResolvedValue(metadata);
                await act(async () => { release.forEach(resolve => resolve()); });
            }
            expect(screen.getAllByTestId('add-filter')).toHaveLength(2);
            const { list, sql } = saveMap();
            expect(list).toHaveLength(2);
            expect(list[0].id).not.toBe(list[1].id);
            expect(sql[0]).toContain(manual ? 'READING > 42' : "DEVICE in ('TAG1')");
            if (converting) {
                expect(list[1].tag).toBe('TAG1');
                expect(sql[1]).toContain("DEVICE in ('TAG1')");
            } else if (mode === 'manual SQL') {
                expect(list[1].filter[0]).toMatchObject({ value: '', useTyping: true, typingValue: 'READING > 42' });
                expect(sql[1]).toContain('READING > 42');
            } else {
                expect(list[1].filter[0]).toMatchObject({ value: '', useFilter: false, useTyping: false, typingValue: '' });
                expect(sql[1]).not.toMatch(/(DEVICE|NAME) in \(|READING >/);
            }
        }
    );

    test.each(['empty', 'reload', 'two empty reads', '500', 'normal'])(
        'a focused Geomap JSON key survives %s before blur and save', async mode => {
            const samples = jest.spyOn(machiot, 'fetchDashboardJsonColumnSamples').mockResolvedValue({ data: { rows: [] } } as any);
            const rollup = jest.spyOn(machiot, 'getRollupTableList').mockResolvedValue([] as any);
            try {
                const start = columns('OLD_VAL');
                start.data.rows.push(['DOC', 61, 0, 3, 0]);
                const source = { ...series, useCustom: true, value: 'DOC', jsonKey: '[one]',
                    values: [{ id: 'v', value: 'DOC', jsonKey: '[one]', alias: '', aggregator: 'value' }] };
                jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
                const empty = { success: true, data: { rows: [] } } as any;
                let finish!: () => void;
                columnsApi.mockReset().mockResolvedValue(start).mockResolvedValueOnce(start).mockImplementationOnce(() => new Promise(resolve => {
                    finish = () => resolve(mode === 'normal' ? start : mode === '500' ? { status: 500, data: { success: false } } : empty);
                }));
                editor('chart', { type: 'Geomap', id: 'chart', blockList: [source] });
                const input = await screen.findByDisplayValue('one');
                await reload(18);
                act(() => input.focus());
                fireEvent.change(input, { target: { value: 'NEW' } });
                await act(async () => { finish(); });
                const check = () => {
                    expect(input).toHaveFocus();
                    expect(screen.getByDisplayValue('NEW')).toBe(input);
                };
                check();
                if (mode === 'two empty reads') {
                    columnsApi.mockResolvedValueOnce(empty);
                    await reload(18);
                    check();
                }
                if (mode === 'reload' || mode === 'two empty reads') {
                    await reload(18);
                    check();
                }
                act(() => input.blur());
                if (mode === 'empty') expect(input).not.toBeInTheDocument();
                fireEvent.click(screen.getByTestId('save'));
                const [saved] = savedBoard().panels[2].blockList;
                expect(saved.tableInfo).toEqual(start.data.rows);
                expect(saved.values[0].jsonKey).toBe('[NEW]');
                expect(source.values[0].jsonKey).toBe('[one]');
            } finally { samples.mockRestore(); rollup.mockRestore(); }
        }
    );

    test.each(['Line', 'Geomap'])('empty refresh preserves saved columns and quoted %s SQL', async type => {
        const sql = (block: any) => parseDashboardSeries(type.toLowerCase(), 'TIME_VALUE', [block], [], [], [],
            { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } }).slots[0].query.sql;
        const tag = "A'1";
        const original = { ...series, tag, useCustom: type === 'Geomap',
            filter: [{ id: 'f', column: 'DEVICE', operator: 'in', value: tag, useFilter: true }],
            values: [{ ...series.values[0], value: 'OLD_VAL', aggregator: 'value' }] };
        expect(sql(original)).toContain("DEVICE in ('A''1')");
        jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
        columnsApi.mockReset().mockResolvedValueOnce(columns('OLD_VAL'));
        editor('chart', { type, id: 'chart', blockList: [original] });
        await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
        columnsApi.mockResolvedValueOnce({ success: true, data: { rows: [] } } as any);
        await reload(18);
        fireEvent.click(screen.getByTestId('save'));
        const [saved] = savedBoard().panels[2].blockList;
        expect(saved.tableInfo).toEqual(original.tableInfo);
        expect(sql(saved)).toContain("DEVICE in ('A''1')");
    });

    for (const name of ['NAME', undefined]) test.each(['immediate', 'late', 'via Tql', 'manual'])(
        'the real tag column replaces only the promoted first filter (%s, initial name ' + name + ')', async mode => {
            const block = { ...series, name, tableInfo: undefined, useCustom: false };
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            const metadata = columns('OLD_VAL');
            metadata.data.rows.unshift(['LABEL', 5, 80, 3, 0]);
            columnsApi.mockReset().mockResolvedValue(metadata);
            if (mode !== 'immediate') columnsApi.mockImplementationOnce(() => new Promise(() => {}));
            editor('chart', { type: 'Pie', id: 'chart', blockList: [block] });
            await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
            if (mode === 'via Tql') await chooseType('Tql chart');
            if (mode === 'manual') fireEvent.click(screen.getByTestId('fold-toggle'));
            await chooseType('Geomap');
            fireEvent.click(screen.getByTestId('save'));
            const [saved] = savedBoard().panels[2].blockList;
            expect(saved.name).toBe('DEVICE');
            expect(saved.filter[0]).toMatchObject({ column: 'DEVICE', useFilter: true, value: 'TAG1', typingValue: "DEVICE in ('TAG1')" });
            expect(GetFilterWhere(saved.filter, true, saved)).toBe("DEVICE in ('TAG1')");
            expect(saved).not.toHaveProperty('promotedTag');
        }
    );

    test.each(['pencil', 'extra filter', 'edited back', 'typed SQL', 'pre-existing', 'ambiguous', 'multiple flags', 'single string', 'new table ID'])(
        'late tag metadata respects the live draft (%s)', async mode => {
            const row = { id: 'f', column: 'NAME', operator: 'in', useFilter: true, useTyping: false, value: 'TAG1', typingValue: "NAME in ('TAG1')" };
            const block = { ...series, name: 'NAME', useCustom: mode === 'pre-existing', filter: [row], tableInfo: undefined };
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            columnsApi.mockReset().mockImplementation(() => new Promise(() => {}));
            editor('chart', { type: 'Pie', id: 'chart', blockList: [block] });
            await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
            await chooseType('Geomap');
            if (mode === 'pencil' || mode === 'typed SQL') fireEvent.click(screen.getByTestId('typing-toggle'));
            if (mode === 'extra filter') fireEvent.click(screen.getByTestId('add-filter'));
            if (mode === 'edited back') for (const value of ['OTHER', 'TAG1']) fireEvent.change(screen.getByTestId('value'), { target: { value } });
            if (mode === 'typed SQL') fireEvent.change(screen.getByTestId('typing-value'), { target: { value: "OTHER = 'user'" } });
            const metadata = columns('OLD_VAL');
            if (mode === 'ambiguous' || mode === 'single string') metadata.data.rows[0][4] = 0;
            if (mode === 'ambiguous' || mode === 'multiple flags') metadata.data.rows.unshift(['LABEL', 5, 80, 3, metadata.data.rows[0][4]]);
            columnsApi.mockResolvedValueOnce(metadata);
            await reload(mode === 'new table ID' ? 57 : 18);
            fireEvent.click(screen.getByTestId('save'));
            const [saved] = savedBoard().panels[2].blockList;
            const migrate = ['pencil', 'extra filter', 'single string', 'new table ID'].includes(mode);
            const column = migrate ? 'DEVICE' : 'NAME';
            expect(saved.filter[0]).toMatchObject({ ...row, column, useTyping: mode === 'pencil' || mode === 'typed SQL',
                typingValue: mode === 'typed SQL' ? "OTHER = 'user'" : column + " in ('TAG1')" });
            if (mode === 'extra filter') expect(saved.filter).toHaveLength(2);
            expect(block.filter).toEqual([row]);
        }
    );

    async function openTagVariable() {
        const source = { ...series, tableInfo: [], tag: '{{tag}}', useCustom: false, customFullTyping: { use: false, text: '', dirty: false },
            values: [{ ...series.values[0], value: series.value }] };
        const before = structuredClone(source);
        jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
        columnsApi.mockReset().mockResolvedValue({ status: 500, data: { reason: 'offline' } } as any);
        editor('chart', { type: 'Line', id: 'chart', blockList: [source] });
        await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
        return { source, before };
    }

    test.each(['full', 'expanded full', 'pencil'])('adding a Line series with a tag variable in %s mode', async mode => {
        await openTagVariable();
        if (mode !== 'full') fireEvent.click(screen.getByTestId('fold-toggle'));
        fireEvent.click(screen.getByTestId(mode === 'pencil' ? 'typing-toggle' : 'full-typing-toggle'));
        await act(async () => { fireEvent.click(screen.getByTestId('add-series')); });
        fireEvent.click(screen.getByTestId('save'));
        const panel = savedBoard().panels[2];
        const [original, added] = panel.blockList;
        if (mode === 'pencil') {
            expect(added.filter[0]).toMatchObject({ value: '', useFilter: false, useTyping: false, typingValue: '' });
            return;
        }
        const time = { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } };
        const { slots } = exportSeries(panel, [], time, [{ key: '{{tag}}', use: { value: "'A','B'" } }]);
        expect(slots[1].query.sql).toBe(slots[0].query.sql);
        expect(slots[0].query.sql).toMatch(/DEVICE in \('A','B'\)/i);
        expect(panel.blockList.map(usesGeneratedQuery)).toEqual([true, true]);
        expect(added.filter[0].id).not.toBe(original.filter[0].id);
    });

    test.each(['collapsed', 'expanded', 'manual'])('adding a series with an alias keeps its own full SQL (%s)', async mode => {
        const form = { ...series, name: 'NAME', tag: '{{tag}}', alias: 'peak', tableInfo: [], useCustom: mode !== 'collapsed',
            values: [{ ...series.values[0], value: series.value, alias: 'peak', aggregator: 'max' }],
            filter: [{ ...series.filter[0], column: 'NAME', operator: 'in', value: '{{tag}}', useFilter: true }] };
        const source = { ...form, customFullTyping: { ...enterFullTyping(form), dirty: mode === 'manual' } };
        const before = structuredClone(source);
        jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
        columnsApi.mockReset().mockResolvedValue({ status: 500, data: { reason: 'offline' } } as any);
        editor('chart', { type: 'Line', id: 'chart', blockList: [source] });
        await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
        await act(async () => { fireEvent.click(screen.getByTestId('add-series')); });
        fireEvent.click(screen.getByTestId('save'));
        const panel = savedBoard().panels[2];
        const [original, added] = panel.blockList;
        expect(source).toEqual(before);
        expect(original.customFullTyping).toEqual(before.customFullTyping);
        expect(original.values[0]).toMatchObject({ alias: 'peak', aggregator: 'max' });
        expect(added.alias).toBe('');
        expect(added.values[0]).toMatchObject({ alias: '', aggregator: 'avg' });
        if (mode === 'manual') {
            expect(added.customFullTyping).toEqual(before.customFullTyping);
            return;
        }
        const time = { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } };
        const { slots } = exportSeries(panel, [], time, [{ key: '{{tag}}', use: { value: "'A','B'" } }]);
        expect(slots[1].query.sql).toMatch(/NAME in \('A','B'\)/i);
        expect(added.customFullTyping.text).toContain("avg(VALUE) AS 'SERIES(0)'");
        expect(panel.blockList.map(usesGeneratedQuery)).toEqual([true, true]);
    });

    test.each(['form', 'undo', 'manual pencil', 'full', 'expanded full', 'manual full'])(
        'tag variables keep their quoting after editing and saving (%s)', async mode => {
            const { source, before } = await openTagVariable();
            if (mode !== 'full' && mode !== 'manual full') fireEvent.click(screen.getByTestId('fold-toggle'));
            if (mode === 'manual pencil' || mode === 'undo') fireEvent.click(screen.getByTestId('typing-toggle'));
            if (mode === 'undo') fireEvent.click(screen.getByTestId('typing-toggle'));
            if (mode.endsWith('full')) fireEvent.click(screen.getByTestId('full-typing-toggle'));
            if (mode.startsWith('manual')) {
                const input = screen.getByTestId(mode === 'manual full' ? 'full-typing-sql' : 'typing-value') as HTMLInputElement;
                const text = input.value;
                fireEvent.change(input, { target: { value: 'OTHER' } });
                fireEvent.change(input, { target: { value: text } });
            }
            fireEvent.click(screen.getByTestId('save'));
            const panel = savedBoard().panels[2];
            const time = { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } };
            const snapshot = structuredClone(panel);
            for (const [value, automatic, manual] of [
                ["'A','B'", "'A','B'", "'''A'',''B'''"], ["'T2'", "'T2'", "'''T2'''"],
                ["A'1", "'A''1'"], ['TAG1', "'TAG1'"], ['{{period}}', "'{{period}}'"],
            ]) {
                const variables = [{ key: '{{tag}}', use: { value } }];
                const [slot] = exportSeries(panel, [], time, variables).slots;
                const expected = mode.startsWith('manual') ? manual ?? automatic : automatic;
                expect(slot.query.sql).toContain(series.value);
                for (const text of [slot.query.sql, ...(['csv', 'json', 'download'] as const).map(format => dataScript(slot, format, time))]) {
                    expect(text.replace('DEVICE IN (', 'DEVICE in (')).toContain('DEVICE in (' + expected + ')');
                }
            }
            expect(panel).toEqual(snapshot);
            expect(source).toEqual(before);
        }
    );

    test.each([{ customTable: true }, { table: '{{table}}' }])('the pencil round-trips a numeric filter without column metadata for %p', async overrides => {
        const row = { id: 'f', column: 'READING', operator: '>', value: '42', useFilter: true, useTyping: false, typingValue: 'READING > 42' };
        const source = { ...series, ...overrides, useCustom: true, tableInfo: undefined, filter: [row] };
        jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
        editor('chart', { type: 'Geomap', id: 'chart', blockList: [source] });
        fireEvent.click(await screen.findByTestId('typing-toggle'));
        expect(screen.getByTestId('typing-value')).toHaveValue(row.typingValue);
        fireEvent.click(screen.getByTestId('typing-toggle'));
        expect(screen.getByTestId('value')).toHaveValue('42');
        expect(columnsApi).not.toHaveBeenCalled();
        const { list, sql } = saveMap();
        expect(list[0].filter).toEqual([row]);
        expect(sql[0]).toContain(row.typingValue);
    });

    test.each(['missing', 'empty', 'different', 'stale SQL', 'no SQL', 'number', 'string'])(
        'pencil toggles safely after a failed metadata read (%s)', async mode => {
            const tableInfo = mode === 'missing' ? undefined : mode === 'different' ? [['TIME', 6]] :
                mode === 'number' ? [['DEVICE', 20]] : mode === 'string' ? [['DEVICE', 5]] : [];
            const value = mode === 'number' ? '2' : mode === 'string' ? "A'B" : 'TAG1';
            const typingValue = mode === 'stale SQL' ? "DEVICE in ('OLD')" : '';
            const form = ['no SQL', 'stale SQL', 'number', 'string'].includes(mode);
            const source = { ...series, tableInfo, useCustom: form, filter: [{ id: 'f', column: 'DEVICE', operator: 'in', value, useFilter: true, typingValue }] };
            jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
            columnsApi.mockReset().mockResolvedValue({ status: 500, data: { reason: 'offline' } } as any);
            editor('chart', { type: 'Pie', id: 'chart', blockList: [source] });
            await waitFor(() => expect(columnsApi).toHaveBeenCalledWith(5, 18));
            await chooseType('Geomap');
            fireEvent.click(screen.getByTestId('typing-toggle'));
            if (mode === 'stale SQL' || mode === 'no SQL') {
                expect(screen.queryByTestId('typing-value')).toBeNull();
                expect(screen.getByTestId('value')).toHaveValue(value);
            } else {
                const expected = mode === 'number' ? '2' : mode === 'string' ? "'A''B'" : "'TAG1'";
                expect(screen.getByTestId('typing-value')).toHaveValue('DEVICE in (' + expected + ')');
            }
        }
    );

    const extension = 'Published note (notes/note)';
    const roundTrip = ['Pie', 'Tql chart', extension, 'Tql chart', 'Pie', 'Line'];
    async function openSeries(source: typeof series = stat, initialFailure = false) {
        const original = structuredClone(source);
        columnsApi.mockReset().mockResolvedValueOnce(columns('OLD_VAL'));
        if (!initialFailure) jest.mocked(getTableList).mockResolvedValueOnce(catalogRows());
        const { read, edited } = editor('chart', { type: source === stat ? 'Pie' : 'Line', id: 'chart', blockList: [source] });
        const before = structuredClone(read.getBoards()[0].dashboard);
        if (source === stat) {
            await waitFor(() => expect(getVirtualTableInfo).toHaveBeenCalledWith(5, 'V$X_STAT', 'SYS'));
            await chooseType('Line');
        }
        await act(async () => {});
        if (initialFailure || 'customTable' in source || source.table === '{{table}}') expect(columnsApi).not.toHaveBeenCalled();
        else expect(columnsApi).toHaveBeenCalledWith(5, 18);
        return async (expected?: 'OLD_VAL' | 'NEW_VAL') => {
            const previews = mockPreview.mock.calls.length;
            await act(async () => { fireEvent.click(screen.getByTestId('apply')); });
            fireEvent.click(screen.getByTestId('save'));
            expect(source).toEqual(original);
            if (!expected) {
                expect(mockSave).not.toHaveBeenCalled();
                expect(edited).not.toHaveBeenCalled();
                expect(mockPreview).toHaveBeenCalledTimes(previews);
                expect(read.getBoards()[0].dashboard).toEqual(before);
                return;
            }
            const [saved] = savedBoard().panels[2].blockList;
            expect(saved.value).toBe(expected);
            if (expected === 'NEW_VAL') expect(JSON.stringify(saved)).not.toContain('OLD_VAL');
            expect(saved).not.toHaveProperty('columns');
            expect(saved).not.toHaveProperty('rowKey');
            return saved;
        };
    }

    async function reload(id: number, db = 5, button = 'table-refresh') {
        jest.mocked(getTableList).mockResolvedValueOnce(catalogRows(id, db));
        await refresh(button);
        expect(columnsApi).toHaveBeenLastCalledWith(db, id);
    }

    test.each(['pending', '500', 'empty', 'database', 'regular', 'extension', 'round trip', 'success'])(
        'column source on apply and save after replacement (%s)', async mode => {
            const submit = await openSeries(mode === 'regular' ? series : stat);
            if (mode === '500') columnsApi.mockResolvedValue({ ...columns('FAKE'), status: 500 });
            else if (mode === 'empty') columnsApi.mockResolvedValue({ success: true, data: { rows: [] } } as any);
            else if (mode === 'success') columnsApi.mockResolvedValue(columns('NEW_VAL'));
            else columnsApi.mockImplementation(() => new Promise(() => {}));
            if (mode === 'database') await reload(18, 6);
            else await reload(57);
            if (mode === 'extension') { await chooseType(extension); await chooseType('Line'); }
            if (mode === 'round trip') for (const type of roundTrip) await chooseType(type);
            await submit(mode === 'success' ? 'NEW_VAL' : undefined);
        }
    );

    test.each(['retry', 'catalog failed', 'catalog empty'])('column source on apply and save after %s', async mode => {
        const submit = await openSeries();
        columnsApi.mockResolvedValue({ ...columns('FAKE'), status: 500 });
        await reload(57);
        if (mode === 'catalog empty') jest.mocked(getTableList).mockResolvedValueOnce({ success: true, data: { rows: [], columns: [] } } as any);
        if (mode !== 'retry') await refresh();
        await submit();
        columnsApi.mockResolvedValue(columns('NEW_VAL'));
        await reload(57, 5, mode === 'retry' ? 'table-refresh' : 'retry-table-conversion');
        await submit('NEW_VAL');
    });

    test.each([true, false])('column source on apply and save after choosing OTHER (loaded %s)', async loaded => {
        const submit = await openSeries(series);
        if (loaded) columnsApi.mockResolvedValue(columns('NEW_VAL'));
        else columnsApi.mockImplementation(() => new Promise(() => {}));
        fireEvent.click(screen.getAllByRole('button', { name: 'Toggle options' })[0]);
        const option = await screen.findByRole('option', { name: /OTHER/ });
        await act(async () => { fireEvent.click(option); });
        fireEvent.change(screen.getByTestId('tag'), { target: { value: 'TAG2' } });
        expect(columnsApi).toHaveBeenCalledWith(5, 77);
        const saved = await submit(loaded ? 'NEW_VAL' : undefined);
        if (loaded) expect(saved).toMatchObject({ table: 'F.SYS.OTHER', tag: 'TAG2' });
    });

    test.each(['same source', 'initial failure', 'custom', 'typed', 'variable', 'valid round trip'])(
        'column source on apply and save retains valid input (%s)', async mode => {
            const same = mode === 'same source' || mode === 'valid round trip';
            const source = same ? stat : { ...series, ...(mode === 'custom' && { customTable: true }),
                ...(mode === 'variable' && { table: '{{table}}' }) };
            const submit = await openSeries(source, mode === 'initial failure');
            if (same) {
                columnsApi.mockResolvedValue({ ...columns('FAKE'), status: 500 });
                await reload(18);
                if (mode === 'valid round trip') for (const type of roundTrip) await chooseType(type);
            }
            if (mode === 'typed') {
                const field = screen.getByTestId('table');
                fireEvent.change(field, { target: { value: 'FREE' } });
                fireEvent.blur(field);
            }
            if (mode === 'initial failure') expect(screen.getByTestId('retry-table-conversion')).toBeEnabled();
            const saved = await submit('OLD_VAL');
            if (mode === 'typed') expect(saved.table).toBe('FREE');
        }
    );
});
