import { useTranslation } from 'react-i18next';
import { LuCheck } from 'react-icons/lu';
import { kindIcon, kindName } from '@/components/screens/library/documentKinds';
import { Popover } from '@/design-system/components';
import icons from '@/utils/icons';
import styles from './index.module.scss';

export interface KindFilterMenuProps {
    pPosition: { x: number; y: number };
    /** The kinds there are, each with the documents the search leaves of it. */
    pKinds: { kind: string; count: number; picked: boolean }[];
    pOnToggle: (aKind: string) => void;
    pOnClear: () => void;
    pOnClose: () => void;
}

/** The kinds of document to list; with none picked, all are. It stays open for several to be picked. */
export const KindFilterMenu = ({ pPosition, pKinds, pOnToggle, pOnClear, pOnClose }: KindFilterMenuProps) => {
    const { t } = useTranslation();
    return (
        <Popover isOpen position={pPosition} onClose={pOnClose} closeOnOutsideClick closeOnScroll={false}>
            <div className={styles.menu} role="group" aria-label={t('workspace.library.kinds.title')} data-testid="library-filter-menu">
                <h4>{t('workspace.library.kinds.title')}</h4>
                {pKinds.map(({ kind, count, picked }) => (
                    <button
                        key={kind}
                        type="button"
                        role="checkbox"
                        aria-checked={picked}
                        onClick={() => pOnToggle(kind)}
                        data-testid={`library-filter-${kind}`}
                    >
                        <i className={styles.check} aria-hidden>
                            {picked ? <LuCheck size={12} /> : null}
                        </i>
                        <i aria-hidden>{icons(kindIcon(kind))}</i>
                        <span>{kindName(kind, t)}</span>
                        <small>{count}</small>
                    </button>
                ))}
                <footer>
                    <button type="button" disabled={!pKinds.some(({ picked }) => picked)} onClick={pOnClear}>
                        {t('series-editor.clear.label')}
                    </button>
                    <span>{t('workspace.library.kinds.esc.hint')}</span>
                </footer>
            </div>
        </Popover>
    );
};
