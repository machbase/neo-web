import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import {act, renderHook} from '@testing-library/react';
import { exitTabSession, SessionExitReason, useReadTabsTransaction, useTabBoards, useTabRuntimeCommands, useTabsRuntimeStore } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import request from '@/api/core';
import { notifyExternalFolderChange, stampFileSnapshot, subscribeFileOperations } from '@/api/repository/fileWriteQueue';
import { loadTazBoard } from '@/components/tagAnalyzer/board/boardDocuments';
import { useDashboardVariables } from '@/components/dashboard/variable/useDashboardVariables';
import {useBoardFileSave} from './useBoardFileSave';
import {saveBoardFile} from '@/utils/boardFileSave';
import {applyFileReadResult, applyFileSaveResult, invalidateFileSaveResult} from '@/utils/boardSaveResult';
import {isBoardSaved} from '@/utils/boardSaveStatus';
import {rememberFileIdentity} from '@/utils/fileIdentity';

jest.mock('@/api/core', () => ({__esModule: true, default: jest.fn()}));
jest.mock('@/design-system/components', () => ({Toast: {error: jest.fn()}}));

const panel = (id: string) => ({id, title: id, type: 'line'});
const original = {id: 'dashboard', name: 'auto.dsh', path: '/', type: 'dsh', code: '',
    dashboard: {title: 'ORIGINAL', panels: [panel('one')], variables: [], timeRange: {start: 'now-1h', end: 'now'}},
    savedCode: JSON.stringify({title: 'ORIGINAL', panels: [panel('one')], variables: [], timeRange: {start: 'now-1h', end: 'now'}})};
const draft = {id: 'draft', name: 'SQL', path: '', type: 'sql', code: 'KEEP DRAFT', savedCode: ''};

// One browser case per automatic-save entry point is enough; terminal outcomes
// share the real automatic hook, common queue, serializer and saved-state rules.
for (const manualSucceeds of [false, true]) {
    it.each(['success', 'rejected-before-write', 'rejected-after-write'])(
        `automatic save %s after manual success=${manualSucceeds} keeps live edits and the actual baseline`,
        async outcome => {
            let disk = JSON.stringify(original), posts = 0, release!: () => void, entered!: () => void;
            const gate = new Promise<void>(resolve => {release = resolve;}), started = new Promise<void>(resolve => {entered = resolve;});
            rememberFileIdentity('/auto.dsh', '/auto.dsh');
            jest.mocked(request).mockImplementation(async (config: any) => {
                if (config.method === 'GET') return (config.url.endsWith('/')
                    ? {success: true, data: {isDir: true, children: [{name: 'auto.dsh'}]}} : disk) as any;
                const bytes = JSON.stringify(config.data);
                if (++posts === 1) {
                    if (manualSucceeds) disk = bytes;
                    entered(); await gate;
                    return (manualSucceeds ? {success: true} : {status: 500, headers: {}, data: {success: false}}) as any;
                }
                if (outcome === 'success' || outcome === 'rejected-after-write') disk = bytes;
                return (outcome === 'success' ? {success: true} : {status: 500, headers: {}, data: {success: false, reason: outcome}}) as any;
            });
            const view = renderHook(() => ({
                automatic: useBoardFileSave({ onSaveFailed: () => Toast.error(i18n.t('markdown-copy.save-failed.error')) }),
                boards: [useTabBoards(), useTabRuntimeCommands().updateBoards] as const,
            }), {
                wrapper: ({children}) => <TabsTestRoot initialBoards={[original, draft] as any}>{children}</TabsTestRoot>,
            });
            let manual!: Promise<boolean>, automatic!: Promise<boolean>;
            act(() => {manual = saveBoardFile({board: original, getSaveBoards: () => view.result.current.boards[0],
                onSuccess: submitted => view.result.current.boards[1](boards => applyFileSaveResult(boards, original, 'dsh', submitted)),
                onRead: loaded => view.result.current.boards[1](boards => applyFileReadResult(boards, loaded)),
                onUncertain: () => view.result.current.boards[1](boards => invalidateFileSaveResult(boards, original)),
            });});
            await started;
            const edited = {...original, dashboard: {...original.dashboard, panels: [...original.dashboard.panels, panel('two')]}};
            act(() => { view.result.current.boards[1](() => [edited, draft, {...draft, id: 'later-draft'}] as any); });
            act(() => {automatic = view.result.current.automatic(edited);});
            expect(posts).toBe(1);
            // A pending save must use the language chosen after it started.
            jest.mocked(Toast.error).mockClear();
            try {
                await act(async () => {await i18n.changeLanguage('ko');});
                let autoOk = false;
                await act(async () => {release(); await manual; autoOk = await automatic;});
                expect(autoOk).toBe(outcome === 'success');
                if (outcome !== 'success') expect(Toast.error).toHaveBeenCalledWith('파일 저장에 실패했습니다. 다시 시도해 주세요.');
            } finally { await act(async () => {await i18n.changeLanguage('en');}); }
            const current = view.result.current.boards[0][0] as typeof original;
            const persisted = JSON.parse(disk);
            const automaticStored = outcome === 'success' || outcome === 'rejected-after-write';
            expect(current.dashboard.panels).toHaveLength(2);
            expect(persisted.dashboard.panels).toHaveLength(automaticStored ? 2 : 1);
            expect(isBoardSaved(current)).toBe(automaticStored);
            expect(current.savedCode).toBe(JSON.stringify(persisted.dashboard));
            expect(view.result.current.boards[0].slice(1)).toEqual([draft, {...draft, id: 'later-draft'}]);
            expect(posts).toBe(2);
            view.unmount();
        },
    );
}

it.each(['store.subscribe', 'subscribeFileOperations', 'none'] as const)(
    'variable auto-save blocks POST when exitTabSession runs synchronously in %s',
    async trigger => {
        let posts = 0;
        rememberFileIdentity('/auto.dsh', '/auto.dsh');
        jest.mocked(request).mockImplementation(async (config: any) => {
            if (config.method === 'GET') return { success: true, data: { isDir: true, children: [{ name: 'auto.dsh' }] } } as any;
            posts++;
            return { success: true } as any;
        });
        const view = renderHook(() => ({
            editVariables: useDashboardVariables(original.id),
            store: useTabsRuntimeStore(),
        }), {
            wrapper: ({ children }) => <TabsTestRoot initialBoards={[original] as any} initialSelectedTab={original.id}>{children}</TabsTestRoot>,
        });
        let exited = false;
        const unsubs: Array<() => void> = [];
        if (trigger === 'store.subscribe') {
            unsubs.push(view.result.current.store.subscribe(() => {
                if (exited) return;
                exited = true;
                exitTabSession(SessionExitReason.Logout);
            }));
        } else if (trigger === 'subscribeFileOperations') {
            unsubs.push(subscribeFileOperations(() => {
                if (exited) return;
                exited = true;
                exitTabSession(SessionExitReason.Logout);
            }));
        }
        try {
            await act(async () => {
                view.result.current.editVariables(vars => [...vars, { name: 'from_str', type: 'constant', value: '1' } as any]);
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(posts).toBe(trigger === 'none' ? 1 : 0);
        } finally {
            unsubs.forEach(fn => fn());
            view.unmount();
        }
    },
);

it('does not replay a TAZ load warning when acknowledging a snapshot after a later edit', () => {
    const submitted = loadTazBoard({ version: '2.0.4', panels: [] }, 'owner', 'A.TAZ', '/');
    const current = { ...submitted, boardTimeRange: { start: 'now-1h', end: 'now' } };
    const [updated] = applyFileSaveResult([current], submitted, 'taz', submitted);
    expect(updated.loadWarning).toBeUndefined();
    expect(updated.boardTimeRange).toBe(current.boardTimeRange);
    expect(updated.savedCode).toBe(submitted.savedCode);
    expect(current.loadWarning).toEqual({ code: 'outdated-format', params: { version: '2.0.4' } });
    expect(isBoardSaved(updated)).toBe(false);
});

it.each([401, 403])('HTTP %i protects the live dashboard and unsaved edits after an intervening folder change', async status => {
    const path = '/pull/';
    const opened = stampFileSnapshot({ ...original, path, dashboard: { ...original.dashboard, title: 'LOCAL-A' } }, path + original.name);
    rememberFileIdentity(path + original.name, path + original.name);
    const view = renderHook(() => ({
        save: useBoardFileSave(), read: useReadTabsTransaction(), commands: useTabRuntimeCommands(),
    }), { wrapper: ({ children }) => <TabsTestRoot initialBoards={[opened, draft] as any}>{children}</TabsTestRoot> });
    const current = () => view.result.current.read.getBoards()[0];
    let sent!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { sent = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const disk = { ...original.dashboard, title: 'EXTERNAL' };
    const requests: string[] = [];
    jest.mocked(request).mockImplementation(async (config: any) => {
        requests.push(config.method);
        if (config.method === 'GET') return JSON.stringify({ dashboard: disk }) as any;
        sent();
        await gate;
        return { status, headers: {}, data: { success: false, reason: 'denied' } } as any;
    });
    await act(async () => {
        const a = view.result.current.save(current());
        await started;
        view.result.current.commands.updateBoards(items => items.map(item => item.id === opened.id
            ? { ...item, dashboard: { ...item.dashboard, title: 'LOCAL-B' } } : item));
        const b = view.result.current.save(current());
        notifyExternalFolderChange(path);
        release();
        expect(await Promise.all([a, b])).toEqual([false, false]);
    });
    expect(current()).toMatchObject({ dashboard: { title: 'LOCAL-B' }, savedCode: JSON.stringify(disk), savedBaseline: { conflict: true } });
    await act(async () => { expect(await view.result.current.save(current())).toBe(false); });
    expect(requests).toEqual(['POST', 'GET']);
    expect(view.result.current.read.getBoards()[1]).toEqual(draft);
});
