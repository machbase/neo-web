import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkspaceDocView, WorkspaceFailure, WorkspaceResult } from '@/api/repository/workspaceDocs';
import type { WorkspaceShare } from '@/api/repository/workspaceAccess';
import { changeShares, listShareAccounts, type DocSharing, type WorkspaceAccount } from '@/api/repository/workspaceShares';
import { Alert, Button, Checkbox, Modal } from '@/design-system/components';
import { DocumentDialog } from './DocumentDialog';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import styles from './DocumentDialog.module.scss';

export interface ShareModalProps {
    pDoc: WorkspaceDocView;
    /** Whether it is shared, as far as is known before that is read again. */
    pIsShared: boolean;
    /** Reads who sees it now; `pDoc` has moved on by the answer, when the document has. Undefined: the session ended. */
    pRead: () => Promise<WorkspaceResult<DocSharing> | undefined>;
    /** Makes the latest version the one others see. */
    pOnPublish: () => Promise<WorkspaceResult<unknown>>;
    /** Someone saved first: nobody was given a version. */
    pOnConflict: () => void;
    /** Who sees the document now; `aOlder` is the version they see, when it is not the latest. */
    pOnSaved: (aShares: WorkspaceShare[], aOlder?: number) => void;
    pOnClose: () => void;
}

/** The numbers of the accounts it is shared with. */
type Accounts = ReadonlySet<number>;
const idsOf = (aShares: readonly WorkspaceShare[]): Accounts => new Set(aShares.map(({ accountId }) => accountId));

/**
 * Picks the accounts that see the document. The first time they are given its latest version; later the version they
 * see stays, and only who sees it changes. Nothing is sent until it is confirmed.
 */
export const ShareModal = ({ pDoc, pIsShared, pRead, pOnPublish, pOnConflict, pOnSaved, pOnClose }: ShareModalProps) => {
    const { t } = useTranslation();
    const [sAccounts, setAccounts] = useState<readonly WorkspaceAccount[]>();
    const [sNow, setNow] = useState<Accounts>(new Set());
    const [sNext, setNext] = useState<Accounts>(new Set());
    const [sLoadFailure, setLoadFailure] = useState<WorkspaceFailure>();
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sIsSaving, setIsSaving] = useState(false);
    // the version made on the way is not told in the middle of it
    const sHeld = useRef(pDoc);
    if (!sIsSaving) sHeld.current = pDoc;
    const { name, version, published } = sHeld.current;
    const sIsShared = sAccounts ? published !== undefined && sNow.size > 0 : pIsShared;

    const load = async () => {
        setLoadFailure(undefined);
        const [sList, sSharing] = await Promise.all([listShareAccounts().catch(() => undefined), pRead()]);
        if (!sList || !sSharing) return;
        if (!sList.ok) return setLoadFailure(sList);
        if (!sSharing.ok) return setLoadFailure(sSharing);
        const { shares, published: aPublished } = sSharing.data;
        setAccounts(sList.data);
        setNow(idsOf(shares));
        // accounts kept with no version to see do not see it: to be picked again
        setNext(aPublished === undefined ? new Set() : idsOf(shares));
    };
    useEffect(() => {
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sChanges = (sAccounts ?? []).filter(({ id }) => sNow.has(id) !== sNext.has(id)).map((account) => ({ account, isShared: sNext.has(account.id) }));

    const toggle = (aId: number) => {
        const sPicked = new Set(sNext);
        if (!sPicked.delete(aId)) sPicked.add(aId);
        setNext(sPicked);
    };

    const handleSave = async () => {
        if (sIsSaving) return;
        setIsSaving(true);
        setFailure(undefined);
        // tried again, or shared again after it was with nobody: the latest version may be the one to see already
        const sFirst = sIsShared ? undefined : { version, publish: published === version ? undefined : pOnPublish };
        const sResult = await changeShares(pDoc.id, sChanges, sFirst).catch(() => undefined);
        if (sResult?.ok) return pOnSaved(sResult.data, sIsShared && published !== version ? published : undefined);
        if (sResult?.cause === 'conflict') return pOnConflict();
        setIsSaving(false);
        if (!sResult) return;
        setFailure(sResult);
        // some may be in: what is picked stays, compared with what is there now
        const sSharing = await pRead();
        if (!sSharing?.ok) return;
        const sFresh = idsOf(sSharing.data.shares);
        // only what was picked here is kept: the rest is as another browser left it
        setNext((aNext) => new Set((sAccounts ?? []).map(({ id }) => id).filter((aId) => (aNext.has(aId) === sNow.has(aId) ? sFresh : aNext).has(aId))));
        setNow(sFresh);
    };

    // without an answer it may be shared all the same
    const sNotDone =
        sFailure?.code === 'no-response' ? 'workspace.library.share-unconfirmed.error' : sIsShared ? 'workspace.library.share.error' : 'workspace.library.share-first.error';

    return (
        <DocumentDialog
            title={t('workspace.library.share.title')}
            isBusy={sIsSaving}
            onClose={pOnClose}
            className={dialog.ground}
            data-testid="library-share-modal"
            footer={
                <>
                    <Button variant="secondary" className={dialog.plain} disabled={sIsSaving} onClick={pOnClose}>
                        {t(sLoadFailure ? 'common.close.label' : 'common.cancel.label')}
                    </Button>
                    {sLoadFailure ? (
                        <Modal.Confirm onClick={() => void load()} data-testid="library-share-retry">
                            {t('new-board.try-again.label')}
                        </Modal.Confirm>
                    ) : (
                        <Modal.Confirm
                            loading={sIsSaving}
                            disabled={sIsShared ? !sChanges.length : !sNext.size}
                            onClick={() => void handleSave()}
                            data-testid="library-share-save"
                        >
                            {t(sIsShared ? 'workspace.library.share.save.label' : 'workspace.library.share-button.label')}
                        </Modal.Confirm>
                    )}
                </>
            }
        >
            <p>
                <b>{name}</b>
            </p>
            {sLoadFailure ? (
                <Alert title={t('workspace.library.share-load.error')} message={workspaceFailureText(sLoadFailure, t)} />
            ) : !sAccounts ? (
                <p role="status">{t('workspace.library.share.loading.message')}</p>
            ) : sAccounts.length ? (
                <>
                    <p>{sIsShared ? t('workspace.library.share.body', { version: published }) : t('workspace.library.share-first.body', { version })}</p>
                    <ul className={styles.accounts}>
                        {sAccounts.map(({ id, name: aName }) => (
                            <li key={id} data-testid={`library-share-${aName}`}>
                                <Checkbox id={`library-share-${id}`} label={aName} checked={sNext.has(id)} disabled={sIsSaving} onChange={() => toggle(id)} />
                            </li>
                        ))}
                    </ul>
                </>
            ) : (
                <p>{t('workspace.library.share.none.message')}</p>
            )}
            {sFailure ? <Alert title={t(sNotDone)} message={workspaceFailureText(sFailure, t)} /> : null}
        </DocumentDialog>
    );
};
