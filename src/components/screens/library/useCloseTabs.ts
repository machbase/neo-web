import { createElement, useMemo } from 'react';
import { useSetRecoilState } from 'recoil';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { Toast } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryTabDialog, type ClosingTabs } from '@/recoil/library';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { getStudio, isStudioChanged } from '../studio/studioStore';
import { docLinkOf } from './docTab';

const isClosing = ({ id }: GBoardListType, { tabId, others }: ClosingTabs) => (id === tabId) !== !!others;

/** The documents of My workspace that closing these tabs would lose something of. Any other tab closes as it always has. */
export const unsavedDocuments = (aBoards: GBoardListType[], aClosing: ClosingTabs) =>
    aBoards.filter((aBoard) => isClosing(aBoard, aClosing) && docLinkOf(aBoard) && !isBoardSaved(aBoard));

/** Closing a tab, or every one but it, as the user asks for it (#1610): a document that is not saved is asked about first. */
export const useCloseTabs = () => {
    const read = useReadTabsTransaction();
    const { closeTab, closeOtherTabs } = useTabRuntimeCommands();
    const { open } = useManagementTabs();
    const setDialog = useSetRecoilState(gLibraryTabDialog);
    return useMemo(() => {
        const openStudio = () => open('studio', { name: SCREEN_TITLES.studio, code: undefined, savedCode: false });
        const close = (aClosing: ClosingTabs) => {
            // the analysis is not in its tab (studio/studioStore): nothing to ask, only to say
            const sKeepsAnalysis = isStudioChanged(getStudio()) && read.getBoards().some((aBoard) => aBoard.type === 'studio' && isClosing(aBoard, aClosing));
            void (aClosing.others ? closeOtherTabs(aClosing.tabId) : closeTab(aClosing.tabId));
            if (sKeepsAnalysis)
                showTranslatedToast(Toast.info, (t) => t('workspace.studio.kept.message'), {
                    id: 'studio-kept',
                    duration: 8000,
                    action: { label: createElement(LiveText, { render: (t) => t('workspace.studio.kept.open.label') }), onClick: openStudio },
                });
        };
        /** Whether it asks: nothing is closed yet then. */
        const request = (aClosing: ClosingTabs) => {
            const sIsAsking = unsavedDocuments(read.getBoards(), aClosing).length > 0;
            if (sIsAsking) setDialog({ kind: 'close', tabId: aClosing.tabId, closing: aClosing });
            else close(aClosing);
            return sIsAsking;
        };
        return { close, request };
    }, [read, closeTab, closeOtherTabs, open, setDialog]);
};
