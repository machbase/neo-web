import { useTranslation } from 'react-i18next';
import { FiGlobe, FiMaximize2 } from 'react-icons/fi';
import { Button, Menu, Modal } from '@/design-system/components';
import { LanguageList } from './LanguageSettings';
import styles from './LanguageSettings.module.scss';

export function LanguageMenuItem({ onOpen }: { onOpen: () => void }) {
    const { t } = useTranslation();
    return (
        <Menu.Item icon={<FiGlobe />} onClick={onOpen} restoreTriggerFocusOnKeyboardSelect data-testid="settings-language">
            {t('settings.language.label')}
        </Menu.Item>
    );
}

interface LanguageModalProps {
    onClose: () => void;
    onOpenPage: () => void;
}

export function LanguageModal({ onClose, onOpenPage }: LanguageModalProps) {
    const { t } = useTranslation();
    const focusSettings = Menu.useFocusTrigger();
    const title = t('settings.language.label');
    const dismiss = () => {
        focusSettings();
        onClose();
    };

    return (
        <Modal.Root isOpen blockBackgroundShortcuts onClose={dismiss} className={styles.dialog} aria-label={title} data-testid="language-modal">
            <Modal.Header className={styles.header}>
                <Modal.Title><FiGlobe aria-hidden="true" />{title}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body className={styles.body}>
                <p className={styles.description}>{t('settings.language.description')}</p>
                <LanguageList />
            </Modal.Body>
            <Modal.Footer className={styles.footer}>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<FiMaximize2 aria-hidden="true" />}
                    onClick={() => {
                        onClose();
                        onOpenPage();
                        // An already active tab stays mounted, so autoFocus won't run again.
                        document.querySelector<HTMLButtonElement>(`.${styles.page} button[aria-pressed="true"]`)?.focus();
                    }}
                >
                    {t('settings.language.open-tab.label')}
                </Button>
            </Modal.Footer>
        </Modal.Root>
    );
}
