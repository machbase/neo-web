import { useId, useState } from 'react';
import { createWorkspaceDoc, saveWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { Alert, Dropdown, Input, Modal, Toast } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands, useTabsRuntimeStore } from '@/features/tabs/runtime';
import { canSaveTab, tabContent, withKind } from './documentKinds';
import { useLibrary } from './useLibrary';
import styles from './Library.module.scss';

/** A new SQL editor tab: where a document starts. */
export const useOpenSqlEditor = () => {
    const { commands: store } = useTabsRuntimeStore();
    const commands = useTabRuntimeCommands();
    return () => {
        const sId = store.openTab({ kind: 'new' });
        commands.updateBoards((aBoards) =>
            aBoards.map((aBoard) => (aBoard.id === sId ? ({ ...aBoard, ...newBoardFields({ type: 'sql', label: 'SQL' }), id: aBoard.id } as typeof aBoard) : aBoard)),
        );
    };
};

/** Saves an open tab's content to My workspace: a new document, or the next version of the one with that name. The tab itself stays as it is. */
export const SaveTabModal = ({ onClose }: { onClose: () => void }) => {
    const read = useReadTabsTransaction();
    const openSqlEditor = useOpenSqlEditor();
    const { open } = useManagementTabs();
    const { docs, put, pick, reload } = useLibrary();
    const sLabelId = useId();
    const [sTabs] = useState(() => read.getBoards().filter(canSaveTab));
    const [sTabId, setTabId] = useState(() => (sTabs.find((aTab) => aTab.id === read.getSelectedTabId()) ?? sTabs[0])?.id ?? '');
    const [sName, setName] = useState(() => sTabs.find((aTab) => aTab.id === sTabId)?.name ?? '');
    const [sError, setError] = useState<string>();
    const [sFailure, setFailure] = useState<string>();
    const [sIsSaving, setIsSaving] = useState(false);

    if (sTabs.length === 0)
        return (
            <Modal.Root isOpen onClose={onClose} className={styles.dialog} data-testid="library-save-modal">
                <Modal.Header>
                    <Modal.Title>Save an open tab</Modal.Title>
                    <Modal.Close />
                </Modal.Header>
                <Modal.Body>
                    <p>No open tab can be saved here. Write something in an editor, then save it.</p>
                </Modal.Body>
                <Modal.Footer>
                    <Modal.Cancel>Close</Modal.Cancel>
                    <Modal.Confirm
                        autoFocus
                        onClick={() => {
                            onClose();
                            openSqlEditor();
                        }}
                    >
                        Open SQL editor
                    </Modal.Confirm>
                </Modal.Footer>
            </Modal.Root>
        );

    const sKind = sTabs.find((aTab) => aTab.id === sTabId)?.type ?? '';
    const sFull = withKind(sName.trim(), sKind);
    const sSame = docs.find((aDoc) => aDoc.name === sFull);

    const handleTab = (aId: string) => {
        setTabId(aId);
        setName(sTabs.find((aTab) => aTab.id === aId)?.name ?? '');
        setError(undefined);
    };

    const handleSave = async () => {
        // its content now, not when the dialog opened
        const sTab = read.getBoards().find((aBoard) => aBoard.id === sTabId);
        if (!sTab || sIsSaving) return;
        if (!sName.trim()) return setError('Enter a name.');
        setIsSaving(true);
        setFailure(undefined);
        if (!sSame) {
            // the list may not be read yet, or be old: one with that name takes this as its next version, once the dialog has said so
            const sList = await reload();
            if (!sList?.ok || sList.data.some((aDoc) => aDoc.name === sFull)) {
                setIsSaving(false);
                return sList && !sList.ok ? setFailure(sList.reason) : undefined;
            }
        }
        const sResult = await (sSame ? saveWorkspaceDoc(sSame, tabContent(sTab)) : createWorkspaceDoc(sFull, sTab.type, tabContent(sTab))).catch(() => undefined);
        setIsSaving(false);
        if (!sResult) return;
        if (!sResult.ok) {
            if (sResult.cause === 'unread') {
                void reload();
                Toast.error(`Saved ${sFull}, but could not load it. ${sResult.reason}`, { id: 'library-save' });
                return onClose();
            }
            // the button names the version it would make: read the list again so it names the right one
            if (sResult.cause !== 'failed') void reload();
            return setFailure(sResult.reason);
        }
        put(sResult.data);
        pick(sResult.data.id);
        open('library', { name: SCREEN_TITLES.library, code: undefined, savedCode: false });
        Toast.success(`Saved ${sFull} as v${sResult.data.version}.`, { id: 'library-save' });
        onClose();
    };

    return (
        <Modal.Root
            isOpen
            onClose={onClose}
            className={styles.dialog}
            data-testid="library-save-modal"
            onKeyDown={(aEvent) => {
                if (aEvent.key === 'Enter' && (aEvent.target as HTMLElement).tagName === 'INPUT') void handleSave();
            }}
        >
            <Modal.Header>
                <Modal.Title>Save an open tab</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                {sTabs.length > 1 ? (
                    <Dropdown.Root label="Tab" fullWidth options={sTabs.map((aTab) => ({ value: aTab.id, label: aTab.name }))} value={sTabId} onChange={handleTab}>
                        <Dropdown.Trigger data-testid="library-save-tab-select" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                ) : null}
                <Input
                    id={sLabelId}
                    label="Name"
                    fullWidth
                    autoFocus
                    autoComplete="off"
                    maxLength={255}
                    value={sName}
                    error={sError}
                    data-testid="library-save-name"
                    onChange={(aEvent) => {
                        setName(aEvent.target.value);
                        setError(undefined);
                    }}
                />
                {sSame ? <p className={styles.note}>{`${sSame.name} is already here at v${sSame.version}. This is saved as its next version.`}</p> : null}
                {sFailure ? <Alert title="Could not save the document." message={sFailure} /> : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel>Cancel</Modal.Cancel>
                <Modal.Confirm loading={sIsSaving} onClick={() => void handleSave()} data-testid="library-save-confirm">
                    {sSame ? `Save as v${sSame.version + 1}` : 'Save'}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
