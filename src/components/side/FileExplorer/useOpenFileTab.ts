import { useCallback } from 'react';
import { hasPendingBoardSave, isFileSnapshotCurrent, publishLoadedBoard } from '@/api/repository/fileWriteQueue';
import { detachFile, hasDirtyPanel } from '@/features/tabs/runtime/panelDialog';
import { useTabsRuntimeStore, getTabSessionRevision, useReadTabsTransaction, useTabRuntimeCommands, useTabTransaction, type useTabOwner, type GBoardListType } from '@/features/tabs/runtime';
import { fromBoardDraft, sameData } from '@/features/tabs/runtime/boardProjection';
import { captureOverwriteSnapshot } from '@/features/tabs/core/concurrency';
import type { TabId } from '@/features/tabs/core/types';
import { isConfirmedBaseline } from '@/features/tabs/core/unions';
import { loadBoardFromFile, type LoadBoardResult } from './loadBoardFromFile';

export type NewTabOwner = ReturnType<typeof useTabOwner>;
export const replacementKey = (owner: NewTabOwner) => ['replaceTab', owner.ownerTabId as TabId] as const;

// A New tab may be replaced once. Its lifetime and the right to select the
// result are independent: switching tabs only withdraws the latter.
export function useBeginOpen() {
    const commands = useTabRuntimeCommands();
    const read = useReadTabsTransaction();
    return useCallback((owner?: NewTabOwner) => {
        if (owner && owner.read()?.type !== 'new') return;
        const requests = commands.getLatestRequestController();
        const session = read.getSessionRevision();
        const replacement = owner && requests.issue(replacementKey(owner));
        const focus = requests.issue(['focus', 'main']);
        return {
            requests,
            owner,
            current: () => session === getTabSessionRevision() && session === read.getSessionRevision()
                && (!replacement || (requests.isCurrent(replacement) && owner?.read()?.type === 'new')),
            canFocus: () => requests.isCurrent(focus) && (!owner || read.getSelectedTabId() === owner.ownerTabId),
            release: () => {
                if (replacement) requests.release(replacement);
                requests.release(focus);
            },
        };
    }, [commands, read]);
}

type OpenOptions = { replace?: NewTabOwner; canApply?: () => boolean };
type OpenResult = { status: 'opened' | 'existing'; focused: boolean } | { status: 'stale' }
    | { status: 'failed'; failure: Extract<LoadBoardResult, { error: string }> };

export function useOpenFileTab() {
    const store = useTabsRuntimeStore();
    const begin = useBeginOpen();
    const commands = useTabRuntimeCommands();
    const read = useReadTabsTransaction();
    const run = useTabTransaction();
    return useCallback(async (file: { name: string; path: string }, { replace: owner, canApply }: OpenOptions = {}): Promise<OpenResult> => {
        if (canApply && !canApply()) return { status: 'stale' };
        const request = begin(owner);
        if (!request) return { status: 'stale' };
        const { requests } = request;
        const path = file.path + file.name;
        const matches = (board: GBoardListType) => !!board.path && board.path === file.path && board.name === file.name;
        const closeRevision = run(tx => tx.getLinkedFileCloseRevision(path));
        const work = owner ? undefined : requests.issue(['linkedFile', path]);
        try {
            const existing = read.getBoards().find(matches);
            if (existing) {
                const focused = request.canFocus();
                if (focused) commands.selectTab(existing.id);
                return { status: 'existing', focused };
            }
            const id = owner?.ownerTabId ?? commands.allocateTabId();
            const loaded = await loadBoardFromFile(file, id);
            if (!request.current() || (canApply && !canApply()) || (work && !requests.isCurrent(work))
                || run(tx => tx.getLinkedFileCloseRevision(path)) !== closeRevision) return { status: 'stale' };
            if (loaded.error !== undefined) return { status: 'failed', failure: loaded };
            const focused = request.canFocus();
            const board = { ...publishLoadedBoard(loaded), id };
            const session = read.getSessionRevision();
            // Another entry point may have opened this file during the read. Keep any
            // user-edited tab intact, but refresh an unedited tab if this read is strictly fresher.
            run(tx => {
                const { boards, meta } = tx.getStateSnapshot();
                const opened = boards.find(matches);
                const openLoaded = (detachId?: string) => tx.updateTabs(current => {
                    const kept = detachId ? current.map(item => item.id === detachId ? detachFile(item) : item) : current;
                    return {
                        boards: owner ? kept.map(item => item.id === owner.ownerTabId ? board : item) : [...kept, board],
                        selectedTabId: focused ? board.id : undefined,
                    };
                });
                if (opened) {
                    const tab = meta.tabById[opened.id];
                    const baseline = tab && 'savedBaseline' in tab.payload ? tab.payload.savedBaseline : undefined;
                    const isFresherUnedited = !!tab && tab.meta.userEditRevision === 0
                        && !(tab.payload.kind === 'taz' && tab.payload.hasUnsavedUiChanges)
                        && !hasPendingBoardSave(opened.id)
                        && !!baseline && isConfirmedBaseline(baseline)
                        && !isFileSnapshotCurrent(opened, path)
                        && loaded.observation !== undefined
                        && loaded.observation.observedAt > baseline.observedAt;
                    if (isFresherUnedited) {
                        const tabOwner = { sessionRevision: session, ownerTabId: opened.id as TabId, remountRevision: tab.meta.remountRevision };
                        if (hasDirtyPanel(store, opened.id) && !sameData(baseline.value, board.savedCode)) {
                            return openLoaded(opened.id);
                        }
                        if (sameData(baseline.value, board.savedCode)) {
                            tx.setTabSavedBaseline(tabOwner, board.savedBaseline);
                        } else {
                            const isTextTab = typeof board.code === 'string'
                                && tab.payload.kind !== 'image' && tab.payload.kind !== 'dsh'
                                && tab.payload.kind !== 'wrk' && tab.payload.kind !== 'taz';
                            if (isTextTab) {
                                tx.applyExternalSync(opened.id as TabId, captureOverwriteSnapshot(tab), board.code, board.savedBaseline);
                            } else {
                                const refreshed = fromBoardDraft({ ...board, id: opened.id }, tab);
                                tx.replaceTabPayload(tabOwner, refreshed.payload, 'open');
                                tx.bumpRemountRevision(opened.id as TabId);
                            }
                        }
                    }
                    if (focused) tx.selectTab(opened.id as TabId);
                    return;
                }
                openLoaded();
            });
            return { status: 'opened', focused };
        } finally {
            if (work) requests.release(work);
            request.release();
        }
    }, [begin, commands, read, run, store]);
}
