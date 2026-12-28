import { useTranslation } from 'react-i18next';
import { useSetRecoilState } from 'recoil';
import { SCREEN_ICONS } from '@/components/workspaceNav/menu';
import { ContextMenu, Menu } from '@/design-system/components';
import { useTabById } from '@/features/tabs/runtime';
import { gLibraryTabDialog } from '@/recoil/library';
import { unlinkStudio, useStudio } from '../studio/studioStore';
import { docLinkOf } from './docTab';
import { canSaveTab } from './documentKinds';
import { useShowDocument } from './useDocTab';
import { useLibrary } from './useLibrary';

/**
 * What a tab's menu has of My workspace (#1610): to add what the tab holds, or to see its document there. Nothing for a
 * tab that holds no document, and for an account that makes none.
 */
export const LibraryMenuItem = ({ tabId, onDone }: { tabId: string; onDone: (isAsking: boolean) => void }) => {
    const { t } = useTranslation();
    const sTab = useTabById(tabId);
    const { doc, setup } = useStudio();
    const { allowed, isGone } = useLibrary();
    const showDocument = useShowDocument();
    const setDialog = useSetRecoilState(gLibraryTabDialog);

    // the analysis is not in its tab (studio/studioStore)
    const sIsStudio = sTab?.type === 'studio';
    if (!allowed || !sTab || !(sIsStudio || canSaveTab(sTab))) return null;
    const sLink = sIsStudio ? doc : docLinkOf(sTab);
    const sIsHere = !!sLink && !isGone(sLink.id);

    const handleClick = () => {
        onDone(!sIsHere);
        if (sIsHere) return showDocument(sLink.id);
        if (!sIsStudio) return setDialog({ kind: 'add', tabId });
        // as its band does (studio/useStudioDoc)
        if (doc) unlinkStudio();
        setDialog({ kind: 'studio', tabId, name: doc?.name });
    };

    const Icon = SCREEN_ICONS.library;
    return (
        <>
            <Menu.Divider />
            <ContextMenu.Item
                onClick={handleClick}
                disabled={sIsStudio && !sIsHere && !setup.sources.length}
                data-testid={sIsHere ? 'tab-menu-show' : 'tab-menu-add'}
            >
                <Icon size={16} aria-hidden />
                <span>{t(sIsHere ? 'workspace.library.show.label' : 'workspace.library.add.title')}</span>
            </ContextMenu.Item>
        </>
    );
};
