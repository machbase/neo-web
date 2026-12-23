import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Checkbox, Modal } from '@/design-system/components';
import { HOME_LISTS, homeListLabel, type HomeSettings } from './homeSettings';
import dialog from '../shared/Dialog.module.scss';
import styles from './Home.module.scss';

const PARTS = [
    { key: 'activity', label: 'workspace.activity.title' },
    { key: 'tools', label: 'workspace.home.tools.title' },
] as const;

/** What Home shows (#1610): the list shown first, and the two parts on the right. */
export const HomeSettingsModal = ({
    settings,
    onSave,
    onClose,
}: {
    settings: HomeSettings;
    onSave: (aSettings: HomeSettings) => void;
    onClose: () => void;
}) => {
    const { t } = useTranslation();
    const [sDraft, setDraft] = useState(settings);

    return (
        <Modal.Root isOpen onClose={onClose} className={`${styles.dialog} ${dialog.ground}`} data-testid="home-settings-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.home.settings.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={styles.setting}>
                    <span id="home-settings-list">{t('workspace.home.settings-list.label')}</span>
                    <div className={styles.segments} role="group" aria-labelledby="home-settings-list">
                        {HOME_LISTS.map((key) => (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={sDraft.list === key}
                                onClick={() => setDraft({ ...sDraft, list: key })}
                                data-testid={`home-settings-${key}`}
                            >
                                {homeListLabel(key, t)}
                            </button>
                        ))}
                    </div>
                </div>
                {PARTS.map(({ key, label }) => (
                    <div key={key} className={styles.setting}>
                        <label htmlFor={`home-settings-${key}`}>{t(label)}</label>
                        <Checkbox
                            id={`home-settings-${key}`}
                            checked={sDraft[key]}
                            onChange={(aEvent) => setDraft({ ...sDraft, [key]: aEvent.target.checked })}
                            data-testid={`home-settings-${key}`}
                        />
                    </div>
                ))}
                <p className={styles.settingNote}>{t('workspace.home.settings.hint')}</p>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={styles.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm onClick={() => onSave(sDraft)} data-testid="home-settings-save">
                    {t('save-dialog.save.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
