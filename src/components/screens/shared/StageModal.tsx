import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createStage, hasStage } from '@/api/repository/stages';
import { Alert, Dropdown, Input, Modal, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { getUserName } from '@/utils';
import dialog from './Dialog.module.scss';
import styles from './PickList.module.scss';

/** Each with the key of its label. */
const ACCESS = [
    { value: 'read', label: 'workspace.shared.stage.read.label' },
    { value: 'write', label: 'workspace.shared.stage.write.label' },
];

/** Registers a folder of the server as a stage. The caller lists the stages again once it is `pOnDone`. */
export const StageModal = ({ pOnClose, pOnDone }: { pOnClose: () => void; pOnDone: () => void }) => {
    const { t } = useTranslation();
    const sId = useId();
    const [sName, setName] = useState('');
    const [sFolder, setFolder] = useState('');
    const [sComment, setComment] = useState('');
    const [sAccess, setAccess] = useState('read');
    /** The keys of what is wrong. */
    const [sErrors, setErrors] = useState<{ name?: string; folder?: string }>({});
    const [sFailure, setFailure] = useState<{ reason: string; unanswered?: true; folder: string }>();
    const [sIsBusy, setIsBusy] = useState(false);

    const handleRegister = async () => {
        if (sIsBusy) return;
        const sStage = sName.trim().toUpperCase();
        const sPath = sFolder.trim();
        const sFound = {
            name: !sStage ? 'workspace.library.name.error' : /^[A-Z]\w*$/.test(sStage) ? undefined : 'workspace.shared.stage.name-format.error',
            folder: !sPath
                ? 'workspace.shared.stage.folder-empty.error'
                : sPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(sPath)
                  ? undefined
                  : 'workspace.shared.stage.folder-path.error',
        };
        setErrors(sFound);
        setFailure(undefined);
        if (sFound.name || sFound.folder) return;
        setIsBusy(true);
        try {
            // asked of the server first: what it answers to a name that is taken is only words
            const sTaken = await hasStage(sStage, String(getUserName()));
            if (!sTaken.ok) return setFailure({ ...sTaken, folder: sPath });
            if (sTaken.data) return setErrors({ name: 'workspace.shared.stage.name-taken.error' });
            const sResult = await createStage(sStage, sPath, sAccess === 'write', sComment.trim());
            if (!sResult.ok) return setFailure({ ...sResult, folder: sPath });
            showTranslatedToast(Toast.success, (t) => t('workspace.shared.stage.success', { name: sStage }), { id: 'stage-register' });
            pOnDone();
        } catch {
            // cancelled with its session
        } finally {
            setIsBusy(false);
        }
    };

    return (
        <Modal.Root
            isOpen
            onClose={pOnClose}
            className={`${styles.dialog} ${styles.narrow} ${dialog.ground}`}
            data-testid="stage-register-modal"
            onKeyDown={(aEvent) => {
                if (aEvent.key === 'Enter' && (aEvent.target as HTMLElement).tagName === 'INPUT') void handleRegister();
            }}
        >
            <Modal.Header>
                <Modal.Title>{t('workspace.shared.stage.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p className={styles.note}>{t('workspace.shared.stage.body')}</p>
                <Input
                    id={`${sId}-name`}
                    label={t('common.name.label')}
                    fullWidth
                    autoFocus
                    autoComplete="off"
                    maxLength={40}
                    placeholder="PLC_DATA"
                    value={sName}
                    error={sErrors.name && t(sErrors.name)}
                    onChange={(aEvent) => setName(aEvent.target.value)}
                    data-testid="stage-register-name"
                />
                <Input
                    id={`${sId}-folder`}
                    label={t('workspace.shared.stage.folder.label')}
                    fullWidth
                    autoComplete="off"
                    placeholder="/data/plc"
                    value={sFolder}
                    error={sErrors.folder && t(sErrors.folder)}
                    onChange={(aEvent) => setFolder(aEvent.target.value)}
                    data-testid="stage-register-folder"
                />
                <Input
                    id={`${sId}-comment`}
                    label={t('workspace.shared.stage.comment.label')}
                    fullWidth
                    autoComplete="off"
                    // the server takes 1,024 bytes
                    maxLength={300}
                    placeholder={t('workspace.shared.stage.comment.placeholder')}
                    value={sComment}
                    onChange={(aEvent) => setComment(aEvent.target.value)}
                    data-testid="stage-register-comment"
                />
                <Dropdown.Root
                    label={t('workspace.shared.stage.access.label')}
                    fullWidth
                    options={ACCESS.map(({ value, label }) => ({ value, label: t(label) }))}
                    value={sAccess}
                    onChange={setAccess}
                >
                    <Dropdown.Trigger />
                    <Dropdown.Menu>
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
                <p className={styles.note}>{t('workspace.shared.stage.fixed.hint')}</p>
                {sFailure ? (
                    <div role="alert">
                        <Alert
                            title={t('workspace.shared.stage.error')}
                            message={sFailure.unanswered ? t('workspace.stages.no-answer.hint') : t('workspace.shared.stage.refused.hint', { folder: sFailure.folder })}
                            detail={sFailure.unanswered ? undefined : sFailure.reason}
                        />
                    </div>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm loading={sIsBusy} onClick={() => void handleRegister()} data-testid="stage-register-confirm">
                    {t('workspace.shared.stage.register.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
