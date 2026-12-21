import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { useTabRuntimeCommands } from '@/features/tabs/runtime';
import { useCallback, useContext } from 'react';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { NewBoardOwner } from '../useNewBoardOpen';
import { useBeginOpen, useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import { useExplorerTabs } from '@/components/side/DBExplorer/useExplorerTabs';
import { gFileTree } from '@/recoil/fileTree';
import { getUserName } from '@/utils';
import { Toast } from '@/design-system/components';
import { TreeFetchDrilling } from '@/utils/UpdateTree';
import { useAppStoreTabs } from '@/components/side/AppStore/appTabs';
import { probePkgHtml } from '@/components/side/AppStore/pkgHtml';
import { useOpenPkgView } from '@/components/side/AppStore/pkgViews';
import { recordRecentFile } from '@/utils/recentFiles';
import { GroupItem, splitFilePath } from './groupModel';
import { KIND_LABELS, resolveItem } from './groupResources';

/**
 * Open a group item the way its own panel opens it, in a tab of its own so the New tab stays.
 * Resolves to false when the item no longer exists, so the widget can mark it.
 */
export const useOpenGroupItem = () => {
    const commands = useTabRuntimeCommands();
    const owner = useContext(NewBoardOwner);
    const openFile = useOpenFileTab();
    const begin = useBeginOpen();
    const { beginTable } = useExplorerTabs();
    const sFileTree = useRecoilValue<any>(gFileTree);
    const setFileTree = useSetRecoilState<any>(gFileTree);
    const { load } = useManagementTabs();
    const { openAppViewTab } = useAppStoreTabs();
    const openPkgView = useOpenPkgView();

    return useCallback(
        async (aItem: GroupItem): Promise<boolean> => {
            const ownerIsLive = () => !owner || !!owner.read();
            if (!ownerIsLive()) return true;
            const notFound = () => {
                Toast.error(`${KIND_LABELS[aItem.kind].one} "${aItem.label}" was not found. It may have been renamed or removed.`, { id: 'group-item-open' });
                return false;
            };

            if (aItem.kind === 'file') {
                const { path, name } = splitFilePath(aItem.ref);
                const result = await openFile({ name, path }, { canApply: ownerIsLive });
                if (result.status === 'stale') return true;
                if (result.status === 'failed') {
                    const sLoaded = result.failure;
                    if (sLoaded.transport) return true;
                    if (sLoaded.invalid) {
                        // exists but damaged: do not mark it missing
                        Toast.error(`${KIND_LABELS[aItem.kind].one} "${aItem.label}" is damaged and cannot be opened: ${sLoaded.error}`, { id: 'group-item-open' });
                        return true;
                    }
                    return notFound();
                }
                recordRecentFile({ name, path });
                return true;
            }

            if (aItem.kind === 'folder') {
                const requests = commands.getLatestRequestController();
                const side = requests.issue(['focus', 'sidePanel']);
                try {
                    const sDrilled: any = await TreeFetchDrilling(sFileTree, aItem.ref);
                    if (!requests.isCurrent(side) || !ownerIsLive()) return true;
                    if (!sDrilled?.exist) return notFound();
                    setFileTree(sDrilled.tree);
                    commands.selectSidePanel('EXPLORER');
                    return true;
                } finally {
                    requests.release(side);
                }
            }

            if (aItem.kind === 'timer' || aItem.kind === 'bridge' || aItem.kind === 'token' || aItem.kind === 'cert') {
                const kind = aItem.kind === 'cert' ? 'key' : aItem.kind;
                let found = false;
                await load(kind, async () => {
                    const entry = await resolveItem(aItem).catch(() => undefined);
                    if (!entry || !ownerIsLive()) return;
                    found = true;
                    return detailFields(aItem.kind.toUpperCase(), entry.raw);
                });
                return !ownerIsLive() || found || notFound();
            }

            if (aItem.kind === 'table') {
                const request = beginTable();
                try {
                    const entry = await resolveItem(aItem).catch(() => undefined);
                    if (!request.current() || !ownerIsLive()) return true;
                    if (!entry) return notFound();
                    request.apply(`TABLE: ${entry.raw[3]}`, { curUserNm: String(getUserName() ?? '').toUpperCase(), tableInfo: entry.raw });
                    return true;
                } finally {
                    request.release();
                }
            }

            const request = begin();
            if (!request) return true;
            const { requests } = request;
            const appTicket = aItem.kind === 'package' ? requests.issue(['appView', aItem.ref]) : undefined;
            const side = aItem.kind === 'package' ? requests.issue(['focus', 'sidePanel']) : undefined;
            const current = () => request.current() && ownerIsLive() && (!appTicket || requests.isCurrent(appTicket));
            try {
                const entry = await resolveItem(aItem).catch(() => undefined);
                if (!current()) return true;
                if (!entry) return notFound();
                if (aItem.kind === 'package') {
                    const { main, side: hasSide } = await probePkgHtml(aItem.ref);
                    if (!current()) return true;
                    // Selecting a side-backed app also reveals its sidebar. Check both destinations first.
                    const showSide = side && requests.isCurrent(side);
                    if (main) openAppViewTab(aItem.ref, request.canFocus() && (!hasSide || !!showSide));
                    if (hasSide && showSide) openPkgView(aItem.ref);
                    if (!main && !hasSide) Toast.info(`${aItem.ref} has no screen of its own. Open App Store to see its details.`, { id: 'group-item-open' });
                } else if (aItem.kind === 'shell') {
                    const { label, icon, theme, id: shellId } = entry.raw;
                    const id = commands.allocateTabId();
                    const focused = request.canFocus();
                    commands.updateTabs(boards => ({
                        boards: [...boards, {
                            id, type: 'term', name: label, path: '', code: '', panels: [], sheet: [], savedCode: false, range_bgn: '', range_end: '',
                            shell: { label, icon, theme: theme ?? '', id: shellId ?? 'SHELL' },
                        }],
                        selectedTabId: focused ? id : undefined,
                    }));
                }
                return true;
            } finally {
                if (appTicket) requests.release(appTicket);
                if (side) requests.release(side);
                request.release();
            }
        },
        [commands, owner, openFile, begin, beginTable, sFileTree, setFileTree, load, openAppViewTab, openPkgView]
    );
};
