import { useCallback, useLayoutEffect } from 'react';
import { useSetRecoilState } from 'recoil';
import { gActivePkgView, gOpenPkgViews } from '@/recoil/appStore';
import { EMPTY_LIBRARY, gLibrary, gLibraryDocId, gLibraryTabDialog, gLibraryWorkspace } from '@/recoil/library';
import { gSelectedExtension } from '@/recoil/recoil';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { defaultTabsRuntimeStore, useTabsRuntimeStore } from './zustandTabStore';
import { registerTabSessionExit } from './sessionExit';
import { closePkgView } from './tabLifecycle';

export function useClosePkgView() {
    const transact = useAtomTransaction();
    return useCallback((name: string) => transact(({ get, set }) => {
        const open = get(gOpenPkgViews);
        const active = get(gActivePkgView);
        if (!open.includes(name) && active !== name) return false;
        const next = closePkgView(name, open, active);
        if (next.open !== open) set(gOpenPkgViews, next.open);
        if (next.active !== active) set(gActivePkgView, next.active);
        return true;
    }), [transact]);
}

export function TabSessionExitBridge() {
    const store = useTabsRuntimeStore();
    const closeView = useClosePkgView();
    const selectSidePanel = useSetRecoilState(gSelectedExtension);
    const transact = useAtomTransaction();
    useLayoutEffect(() => {
        const unbind = store.bindSidebar({
            closePkgView: closeView,
            selectSidePanel,
            clearSidebar: () => transact(({ set }) => {
                set(gOpenPkgViews, []);
                set(gActivePkgView, null);
                // the next session starts on Home, with no side panel
                set(gSelectedExtension, '');
                // another account's documents
                set(gLibrary, EMPTY_LIBRARY);
                set(gLibraryDocId, '');
                set(gLibraryTabDialog, undefined);
                set(gLibraryWorkspace, { id: '', after: '' });
            }),
        });
        // 앱 저장소의 종료 처리는 오류 화면에서도 살아 있도록 모듈에서 등록한다.
        const unregister = store === defaultTabsRuntimeStore ? undefined : registerTabSessionExit(store.exitSession);
        return () => {
            unregister?.();
            unbind();
        };
    }, [store, closeView, selectSidePanel, transact]);
    return null;
}
