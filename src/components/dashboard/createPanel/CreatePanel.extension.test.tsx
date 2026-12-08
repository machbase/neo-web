import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useTabRuntimeCommands, useReadTabsTransaction } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useState } from 'react';
import CreatePanel from './CreatePanel';
import { getFileList, getTableList } from '@/api/repository/api';
import { requestRegistry } from '@/extensions/registryQuery';
import { notifyRegistryChange } from '@/extensions/registryChanges';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { loadExtensionModule } from '@/extensions/moduleLoader';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';
import { getBoardSaveData } from '@/utils/boardSaveResult';
import { Dialog, useBoardTime, usePanel, usePanelMenu, usePanelTime } from '@machbase/neo-web';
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
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        defaults: { text: 'initial' }, Editor, Options,
        validateSettings: { text: (value: unknown) => value ? undefined : 'Text required' },
        View: ({ settings }: ExtensionPanelProps) => <p>{usePanel().surface}/{usePanelTime() === null ? 'no group' : 'group'}/{String(settings.text)}</p>,
    } });
});
function editor(id?: string) {
    const board = CheckDataCompatibility(raw, 'dsh');
    const edited = jest.fn();
    const props: any = { pBoardInfo: board, pBoardTimeMinMax: { min: 150, max: 350 }, pPanelId: id, pType: id ? 'edit' : 'create', pModifyState: { state: false },
        pSetModifyState: jest.fn(), pOnAddTimeSource: jest.fn(), pSetType: jest.fn(), pSetCreateModal: jest.fn(), onPanelEdited: edited };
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
        return <span>{[name, usePanel().panel.id, usePanel().surface, useBoardTime()?.start, usePanelTime() === null].join('/')}</span>;
    }
    function Slot({ name }: { name: string }) {
        const [open, setOpen] = useState(false);
        usePanelMenu([{ id: name, label: name + ' action', onSelect: jest.fn() }]);
        return <><button onClick={() => setOpen(true)}>Open {name}</button>
            <Dialog open={open} onClose={() => setOpen(false)} title={name} footer={<Info name="footer" />}><Info name="body" /></Dialog></>;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: {
        View: () => <Slot name="preview" />, Editor: () => <Slot name="Editor" />, Options: () => <Slot name="Options" />,
    } });
    editor('note');
    for (const name of ['Editor', 'Options', 'preview']) {
        fireEvent.click(await screen.findByRole('button', { name: 'Open ' + name }));
        const surface = name === 'preview' ? 'preview' : 'main';
        expect(screen.getByText('body/note/' + surface + '/150/true')).toBeVisible();
        expect(screen.getByText('footer/note/' + surface + '/150/true')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
        expect(screen.queryByTestId('extension-dialog')).toBeNull();
    }
    expect(mockSave).not.toHaveBeenCalled();
});
