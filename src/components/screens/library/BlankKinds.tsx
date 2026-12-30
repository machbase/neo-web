import { useTranslation } from 'react-i18next';
import icons from '@/utils/icons';
import { kindIcon, kindName, NEW_KINDS } from './documentKinds';
import styles from './BlankKinds.module.scss';

interface BlankKindsProps {
    disabled?: boolean;
    onPick: (aKind: string) => void;
    /** What the test id of each button starts with, its kind after it. */
    testId: string;
    /** In lines of four, all as wide: for the middle of an empty screen. */
    isTiled?: boolean;
}

/** The kinds a blank document can be made of (#1610): in the add dialog, and where My workspace shows no document. */
export const BlankKinds = ({ disabled, onPick, testId, isTiled }: BlankKindsProps) => {
    const { t } = useTranslation();
    return (
        <section className={isTiled ? `${styles.blank} ${styles.tiles}` : styles.blank} aria-label={t('workspace.library.new.blank.title')}>
            <h4>{t('workspace.library.new.blank.title')}</h4>
            <div>
                {NEW_KINDS.map((aKind) => (
                    <button key={aKind} type="button" disabled={disabled} onClick={() => onPick(aKind)} data-testid={`${testId}-${aKind}`}>
                        <i aria-hidden>{icons(kindIcon(aKind))}</i>
                        {kindName(aKind, t)}
                    </button>
                ))}
            </div>
        </section>
    );
};
