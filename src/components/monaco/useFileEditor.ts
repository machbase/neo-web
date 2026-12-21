import { useSelectedTabId, useTabById, useTabOwner } from '@/features/tabs/runtime';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { toTqlFileUrlPath } from '@/utils/filePath';

const isPackage = (path: string) => path.includes('/apps/');

/** Both HTML and TQL actions follow the mounted file across a move or Save As. */
export function useFileEditor(ownerTabId: string | undefined, isActiveTab: boolean) {
    // Standalone editors have no panel prop. useTabOwner pins the initial id
    // and revision once, so later selection changes cannot redirect an edit.
    const selected = useSelectedTabId();
    const owner = useTabOwner(ownerTabId ?? selected);
    const board = useTabById(owner.ownerTabId);
    const markdownProps = {
        ownerTabId: owner.ownerTabId,
        pBasePath: board?.path ? board.path + board.name : '',
        isActiveTab,
    };

    const handleChangeText = (code: string | undefined) => {
        if (code !== undefined) owner.update(current => ({ ...current, code }));
    };

    const handleCopyLink = () => {
        const current = owner.read();
        if (current) ClipboardCopy(window.location.origin + toTqlFileUrlPath(current.path + current.name));
    };

    const handleWindowOpen = () => {
        const current = owner.read();
        if (!current) return;
        const path = isPackage(current.path) ? '/web' + current.path : toTqlFileUrlPath(current.path + current.name);
        const url = window.location.origin + path;
        window.open(url, url);
    };

    return { owner, markdownProps, packagePage: isPackage(board?.path ?? ''), handleChangeText, handleCopyLink, handleWindowOpen };
}
