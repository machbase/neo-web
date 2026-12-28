import { useMemo } from 'react';
import { useSetRecoilState } from 'recoil';
import { useReadTabsTransaction, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { gLibraryTabDialog, type ClosingTabs } from '@/recoil/library';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { docLinkOf } from './docTab';

/** The documents of My workspace that closing these tabs would lose something of. Any other tab closes as it always has. */
export const unsavedDocuments = (aBoards: GBoardListType[], { tabId, others }: ClosingTabs) =>
    aBoards.filter((aBoard) => (aBoard.id === tabId) !== !!others && docLinkOf(aBoard) && !isBoardSaved(aBoard));

/** Closing a tab, or every one but it, as the user asks for it (#1610): a document that is not saved is asked about first. */
export const useCloseTabs = () => {
    const read = useReadTabsTransaction();
    const { closeTab, closeOtherTabs } = useTabRuntimeCommands();
    const setDialog = useSetRecoilState(gLibraryTabDialog);
    return useMemo(() => {
        const close = ({ tabId, others }: ClosingTabs) => void (others ? closeOtherTabs(tabId) : closeTab(tabId));
        /** Whether it asks: nothing is closed yet then. */
        const request = (aClosing: ClosingTabs) => {
            const sIsAsking = unsavedDocuments(read.getBoards(), aClosing).length > 0;
            if (sIsAsking) setDialog({ kind: 'close', tabId: aClosing.tabId, closing: aClosing });
            else close(aClosing);
            return sIsAsking;
        };
        return { close, request };
    }, [read, closeTab, closeOtherTabs, setDialog]);
};
