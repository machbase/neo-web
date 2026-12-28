import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { suggestName, tabSummary } from './documentKinds';
import { AddDocumentDialog, useAddDocument } from './useAddDocument';
import { useLibrary } from './useLibrary';

export interface AddTabModalProps {
    tabId: string;
    /** The name offered, in place of the tab's own. */
    name?: string;
    onClose: () => void;
    /** The background of the page it stands over. */
    ground: string;
}

/** Adds one tab to My workspace (#1610), whichever page is in view, and leaves that page as it is. Nothing for a tab closed by now. */
export const AddTabModal = ({ tabId, name, onClose, ground }: AddTabModalProps) => {
    const { t } = useTranslation();
    const read = useReadTabsTransaction();
    const { loadedAt, reload } = useLibrary();
    const [sTab] = useState(() => read.getBoards().find((aBoard) => aBoard.id === tabId));
    const add = useAddDocument({
        source: sTab && { key: tabId, title: name ?? suggestName(sTab), tab: sTab },
        // a file is likely saved here before under its own name; a tab with a passing name is not meant for a document that has it
        isNumbered: !sTab?.path,
        isStaying: true,
        onClose,
    });
    useEffect(() => {
        if (!sTab) onClose();
        // opened over an editor, the list may not have been read yet
        else if (loadedAt === undefined) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sNameRef = useRef<HTMLInputElement>(null);
    useEffect(() => sNameRef.current?.focus(), []);
    // the offered name is there to be typed over, up to its ending
    useEffect(() => {
        if (!add.isTyped && sNameRef.current === document.activeElement) sNameRef.current?.setSelectionRange(0, add.name.lastIndexOf('.'));
    }, [add.isTyped, add.name]);

    return sTab ? <AddDocumentDialog add={add} nameRef={sNameRef} summary={tabSummary(sTab, t)} onClose={onClose} ground={ground} /> : null;
};
