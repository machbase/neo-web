import { act, renderHook } from '@testing-library/react';
import { applySaveAsResult } from '@/utils/boardSaveResult';
import { useFileMutationTabs } from '@/hooks/useFileMoveTabs';
import { captureFileMutationPaths } from '@/utils/fileIdentity';
import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import { loadBoardFromFile } from '@/components/side/FileExplorer/loadBoardFromFile';
import { captureFileObservation, notifyExternalFolderChange, stampFileSnapshot, type FileMutationContext } from '@/api/repository/fileWriteQueue';
import { clearPanelDialog, hasDirtyPanel, markPanelDirty, registerPanelDialog } from '../panelDialog';
import { useExternalOverwrite } from '../useExternalOverwrite';
import { useTabDialog, useTabOwner, useTabsRuntimeStore, useTabRuntimeCommands, useReadTabsTransaction } from '..';
import { TabsTestRoot } from '../testUtils';

jest.mock('@/components/side/FileExplorer/loadBoardFromFile', () => ({ loadBoardFromFile: jest.fn() }));
const file = { path: '/docs/', name: 'case.dsh' };
const path = file.path + file.name;
const dashboard = { panels: [], title: 'before' };
const target = () => stampFileSnapshot({ ...file, id: 'target', type: 'dsh', dashboard, code: '', savedCode: JSON.stringify(dashboard) }, path);

function setup() {
    const initial = target();
    return renderHook(() => ({
        dialog: useTabDialog('target', false, true), owner: useTabOwner('new'), commands: useTabRuntimeCommands(), store: useTabsRuntimeStore(),
        read: useReadTabsTransaction(), overwrite: useExternalOverwrite(), mutation: useFileMutationTabs(), open: useOpenFileTab(),
    }), { wrapper: ({ children }) => <TabsTestRoot initialBoards={[initial] as any}>{children}</TabsTestRoot> });
}

test.each(['overwrite', 'delete', 'close', 'others'])('%s keeps dirty panel as the same mounted draft', action => {
    const { result } = setup();
    const { dialog, commands, read, overwrite, mutation } = result.current;
    const written = overwrite(file.path, file.name, true);
    expect(hasDirtyPanel(result.current.store, 'target')).toBe(false);
    act(() => {
        dialog.markDirty();
        if (action === 'overwrite') written({ dashboard: { panels: [] } });
        if (action === 'delete') mutation(path).onDeleted?.({ isCurrent: () => true, scope: captureFileMutationPaths([path]) } as FileMutationContext);
        if (action === 'close') commands.closeTab('target');
        if (action === 'others') {
            commands.appendAndSelectTab({ id: 'other', type: 'new' } as any);
            commands.closeOtherTabs('other');
        }
    });
    expect(dialog.current()).toMatchObject({ id: 'target', path: '', savedCode: false, dashboard });
    expect(read.getTabMeta('target')?.remountRevision).toBe(dialog.remountRevision);
});

test('a newer concurrent open detaches a dirty modal instead of replacing its payload', async () => {
    const { result } = setup();
    const { dialog, commands, open } = result.current;
    const board = dialog.current()!;
    act(() => { commands.updateBoards(items => items.map(item => ({ ...item, path: '/initial/' }))); });
    let release!: () => void;
    jest.mocked(loadBoardFromFile).mockImplementationOnce(() => new Promise(resolve => {
        release = () => resolve({ board: { ...board, savedCode: 'changed', dashboard: { panels: [] } }, observation: captureFileObservation() });
    }));
    const pending = open(file);
    act(() => {
        commands.updateBoards(() => [board]);
        dialog.markDirty();
        notifyExternalFolderChange(file.path);
    });
    await act(async () => { release(); await pending; });
    expect(dialog.current()).toMatchObject({ id: 'target', path: '', savedCode: false, dashboard });
});

test.each([true, false])('Save As protects the destination before stale-source and pending-save branches, saving=%s', saving => {
    const { result } = setup();
    const { dialog, store, read } = result.current;
    const owner = { ...target(), name: 'other.dsh', id: 'source' };
    dialog.markDirty();
    const boards = applySaveAsResult([...read.getBoards(), owner] as any[], {
        owner, target: file, confirmed: true, sourceIsCurrent: saving,
        submitted: { dashboard: { panels: [] } }, fileType: 'dsh', isSaving: () => saving, hasDirtyPanel: id => hasDirtyPanel(store, id),
    });
    expect(boards[1].name).toBe('other.dsh');
    expect(boards[0]).toMatchObject({ id: 'target', path: '', savedCode: false, dashboard });
});

test('merely opening has no effect, an old dialog cannot clear a new dirty bit', () => {
    const { result } = setup();
    const { dialog, store, commands } = result.current;
    expect(hasDirtyPanel(store, 'target')).toBe(false);
    const id = Symbol('new');
    registerPanelDialog(store, dialog, id);
    markPanelDirty(store, 'target', id);
    expect(dialog.tryCommit(board => board)).toEqual({ status: 'stale' });
    dialog.dismiss();
    expect(hasDirtyPanel(store, 'target')).toBe(true);
    clearPanelDialog(store, 'target', id);
    act(() => commands.closeTab('target'));
    expect(store.getTab(dialog.ownerTabId)).toBeUndefined();
});

test.each([
    { focused: true, replace: false }, { focused: false, replace: false },
    { focused: true, replace: true }, { focused: false, replace: true },
])('a concurrent open preserves the dirty modal and publishes the fresh file (focus $focused, replace $replace)', async ({ focused, replace }) => {
    const { result } = setup();
    const { dialog, commands, open, read, store } = result.current;
    const original = dialog.current()!;
    const sql = { id: 'sql', name: 'query.sql', type: 'sql', code: 'SELECT 1', path: '', savedCode: false };
    act(() => {
        commands.updateBoards(items => items.map(item => ({ ...item, path: '/initial/' })));
        commands.appendAndSelectTab(sql as any);
        if (replace) commands.appendAndSelectTab({ id: 'new', type: 'new' } as any);
    });
    const fresh = { panels: [], title: 'external' };
    let release!: () => void;
    let id!: string;
    jest.mocked(loadBoardFromFile).mockImplementationOnce((_file, allocated) => new Promise(resolve => {
        id = allocated!;
        release = () => resolve({ board: { ...original, id, savedCode: JSON.stringify(fresh), dashboard: fresh }, observation: captureFileObservation() });
    }));
    const pending = open(file, { replace: replace ? result.current.owner : undefined });
    act(() => {
        commands.updateBoards(items => items.map(item => item.id === original.id ? original : item));
        dialog.markDirty();
        notifyExternalFolderChange(file.path);
        if (!focused) commands.selectTab(original.id);
    });
    await act(async () => { release(); expect(await pending).toEqual({ status: 'opened', focused }); });
    expect(dialog.current()).toMatchObject({ id: 'target', path: '', savedCode: false, dashboard });
    expect(read.getTabMeta('target')?.remountRevision).toBe(dialog.remountRevision);
    expect(hasDirtyPanel(store, 'target')).toBe(true);
    expect(read.getBoards().filter(item => item.path === file.path)).toEqual([
        expect.objectContaining({ ...file, id, dashboard: fresh, savedCode: JSON.stringify(fresh) }),
    ]);
    expect(read.getSelectedTabId()).toBe(focused ? id : original.id);
    expect(read.getBoards()).toHaveLength(3);
    if (replace) expect(id).toBe('new');
    expect(read.getBoards().find(item => item.id === sql.id)).toMatchObject(sql);
});
