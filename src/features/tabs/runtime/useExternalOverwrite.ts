import { detachFile, hasDirtyPanel } from './panelDialog';
import { createBoardTransaction } from './boardTransaction';
import { captureFileObservation } from '@/api/repository/fileWriteQueue';
import { isTabOnFile, tabFromWrittenContent, writtenBaseline } from '@/utils/boardAfterOverwrite';
import { isSameFilePath } from '@/utils/fileIdentity';
import {
    captureOverwriteSnapshot, createConfirmedBaseline, planExternalOverwrite,
    type OverwriteSnapshot, type TabId,
} from '../core';
import { useTabStoreApi } from '../store/TabStoreContext';
import { editorContent, sameData, toBoardView } from './boardProjection';

// Match every editor both at approval and at publication. A legacy import can
// replace content without increasing the user edit count, so compare it too.
export function useExternalOverwrite() {
    const store = useTabStoreApi();
    return (path: string, name: string, confirmed: boolean) => {
        if (!confirmed) return () => {};
        const target = { path, name };
        const matches = () => store.getState().order.map(id => store.getTab(id)!)
            .filter(tab => isTabOnFile(toBoardView(tab), target));
        const session = store.getState().sessionRevision;
        const approved = new Map(matches().map(tab => [tab.meta.id, {
            snapshot: captureOverwriteSnapshot(tab), content: editorContent(tab),
        }]));
        return (content: unknown) => store.run(tx => {
            if (session !== tx.getState().sessionRevision) return;
            const tabs = matches();
            if (!tabs.length) return;
            const unchanged = new Map<TabId, OverwriteSnapshot>();
            for (const tab of tabs) {
                const before = approved.get(tab.meta.id);
                if (before?.snapshot && sameData(before.content, editorContent(tab))) unchanged.set(tab.meta.id, before.snapshot);
            }
            const written = tabFromWrittenContent(content, name)(toBoardView(tabs[0]));
            const text = written?.code ?? null;
            const actions = planExternalOverwrite(tabs, unchanged, text);
            const { token, observedAt } = captureFileObservation();
            for (const [id, action] of actions) {
                if (hasDirtyPanel(store, id)) {
                    createBoardTransaction(store).updateTabs(boards => ({ boards: boards.map(board => board.id === id ? detachFile(board) : board) }));
                    continue;
                }
                if (action === 'close') {
                    tx.closeTab(id, false);
                    continue;
                }
                const board = toBoardView(tx.getTab(id)!);
                const file = action === 'syncText' ? target : { path: board.path, name: board.name };
                const baseline = createConfirmedBaseline(written?.savedCode ?? writtenBaseline(content, name), token, file, observedAt);
                tx.applyExternalSync(id, unchanged.get(id), action === 'syncText' ? text : null,
                    board.type === 'dsh' ? { ...baseline, conflict: true } : baseline,
                    (current, destination) => isSameFilePath(current, destination, false));
            }
        });
    };
}
