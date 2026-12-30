import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecoilState } from 'recoil';
import { isNameTooLong, renameWorkspaceDoc, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk } from '@/recoil/library';
import { endingOf, withKind } from './documentKinds';
import { carryDraft } from './drafts';
import { useDocTab } from './useDocTab';
import { useLibrary } from './useLibrary';
import { workspaceFailureText } from './workspaceFailure';
import styles from './Library.module.scss';

export interface UseRenameParams {
    /** The document on screen. */
    view: WorkspaceDocView | undefined;
    /** Takes what the server answered. */
    onRenamed: (aDoc: WorkspaceDocView) => void;
    onConflict: (aId: string) => void;
    /** Closed with a key: the focus was in the field that is gone. */
    onClosed: () => void;
    /** While a new name is being saved: nothing else is to be made of the same version. */
    onBusy: (aId: string, aIsBusy: boolean) => void;
}

/**
 * Renames the document where its name stands. Enter and a press outside keep the name, Esc leaves it as it was.
 * A new name is a new version with the same content; the same name again is none.
 */
export const useRename = ({ view, onRenamed, onConflict, onClosed, onBusy }: UseRenameParams) => {
    const { t } = useTranslation();
    const { docs, reload } = useLibrary();
    const { carryOn } = useDocTab();
    const [sAsk, setAsk] = useRecoilState(gLibraryAsk);
    const [sEdit, setEdit] = useState<{ doc: WorkspaceDocView; value: string; /** Its key. */ error?: string }>();
    const sField = useRef<HTMLInputElement>(null);
    // a field that is closed loses the focus once more as it goes
    const sIsOpen = useRef(false);

    const begin = () => {
        if (!view) return;
        const sEnd = `.${endingOf(view.kind)}`;
        sIsOpen.current = true;
        setEdit({ doc: view, value: view.name.toLowerCase().endsWith(sEnd) ? view.name.slice(0, -sEnd.length) : view.name });
    };
    const close = () => {
        sIsOpen.current = false;
        setEdit(undefined);
    };

    // asked for in the side panel, which has just picked the document
    useEffect(() => {
        if (sAsk?.kind !== 'rename' || view?.id !== sAsk.id) return;
        setAsk(undefined);
        begin();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sAsk, view?.id]);

    const sIsShown = !!sEdit && sEdit.doc.id === view?.id;
    useEffect(() => {
        if (sIsShown) sField.current?.select();
    }, [sIsShown]);
    // another document was picked meanwhile
    useEffect(() => {
        if (sEdit && !sIsShown) close();
    }, [sEdit, sIsShown]);

    const rename = async (aDoc: WorkspaceDocView, aName: string) => {
        onBusy(aDoc.id, true);
        const sResult = await renameWorkspaceDoc(aDoc, aName).catch(() => undefined);
        onBusy(aDoc.id, false);
        if (!sResult) return;
        if (sResult.ok) {
            carryOn(sResult.data);
            carryDraft(aDoc.id, sResult.data.version);
            onRenamed(sResult.data);
            showTranslatedToast(Toast.success, (t) => t('workspace.library.rename.success', { version: sResult.data.version }), { id: 'library-rename' });
        } else if (sResult.cause === 'conflict') onConflict(aDoc.id);
        else if (sResult.cause === 'unread') {
            carryOn({ id: aDoc.id, name: aName, version: aDoc.version + 1 });
            carryDraft(aDoc.id, aDoc.version + 1);
            void reload();
            showTranslatedToast(Toast.error, (t) => t('workspace.library.rename-unread.error', { name: aName, reason: workspaceFailureText(sResult, t) }), {
                id: 'library-rename',
            });
        } else {
            // deleted elsewhere: the list is to say so
            if (sResult.cause === 'missing') void reload();
            showTranslatedToast(Toast.error, (t) => t('workspace.library.rename-failed.error', { name: aDoc.name, reason: workspaceFailureText(sResult, t) }), {
                id: 'library-rename',
                duration: 8000,
                action: sResult.cause === 'missing' ? undefined : { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void rename(aDoc, aName) },
            });
        }
    };

    const commit = (aByKey: boolean) => {
        if (!sEdit || !sIsOpen.current) return;
        const { doc, value } = sEdit;
        const sName = withKind(value.trim(), doc.kind);
        const sIn = docs.find(({ id }) => id === doc.id)?.workspace ?? doc.workspace;
        const sReason = !value.trim()
            ? 'workspace.library.name.error'
            : docs.some((aDoc) => aDoc.id !== doc.id && aDoc.workspace === sIn && aDoc.name === sName)
              ? 'workspace.library.name-taken.error'
              : isNameTooLong(sName)
                ? 'workspace.library.name-long.error'
                : '';
        // the field stays for another try only while the focus is in it
        if (sReason && aByKey) return setEdit({ ...sEdit, error: sReason });
        close();
        if (aByKey) onClosed();
        if (sReason)
            return void showTranslatedToast(Toast.error, (t) => t('workspace.library.rename-refused.error', { reason: t(sReason) }), { id: 'library-rename' });
        if (sName !== doc.name) void rename(doc, sName);
    };

    const field =
        sIsShown && sEdit ? (
            <span className={styles.rename}>
                <input
                    ref={sField}
                    type="text"
                    autoFocus
                    autoComplete="off"
                    maxLength={255 - endingOf(sEdit.doc.kind).length - 1}
                    value={sEdit.value}
                    aria-label={t('workspace.library.rename.aria-label')}
                    aria-invalid={!!sEdit.error}
                    onChange={(aEvent) => setEdit({ doc: sEdit.doc, value: aEvent.target.value })}
                    onKeyDown={(aEvent) => {
                        if (aEvent.nativeEvent.isComposing) return;
                        if (aEvent.key === 'Enter') commit(true);
                        else if (aEvent.key === 'Escape') {
                            close();
                            onClosed();
                        } else return;
                        aEvent.preventDefault();
                        aEvent.stopPropagation();
                    }}
                    // leaving the window is not leaving the field
                    onBlur={(aEvent) => document.activeElement !== aEvent.currentTarget && commit(false)}
                    data-testid="library-rename-field"
                />
                <span>{`.${endingOf(sEdit.doc.kind)}`}</span>
            </span>
        ) : undefined;

    return {
        begin,
        /** The field, in the title's place; undefined when the name is not being edited. */
        field,
        note: sEdit?.error ? (
            <span className={styles.refused} role="alert">
                {t(sEdit.error)}
            </span>
        ) : (
            t('workspace.library.rename.hint')
        ),
    };
};
