import { useTranslation } from 'react-i18next';
import type { IconType } from 'react-icons';
import { LuCheck, LuClock3, LuLayers, LuLayoutGrid, LuList, LuListTree, LuTable2 } from 'react-icons/lu';
import { LIST_VIEWS, type ListView } from '@/components/screens/library/listView';
import { Popover } from '@/design-system/components';
import styles from './index.module.scss';

export const VIEW_ICONS: Readonly<Record<ListView, IconType>> = { tree: LuListTree, recent: LuClock3, kind: LuLayers, one: LuList, icon: LuLayoutGrid };

/** Up and Down go from item to item, as in any menu. */
export const moveInMenu = (aEvent: React.KeyboardEvent<HTMLElement>) => {
    const sStep = aEvent.key === 'ArrowDown' ? 1 : aEvent.key === 'ArrowUp' ? -1 : 0;
    if (!sStep) return;
    aEvent.preventDefault();
    const sItems = [...aEvent.currentTarget.querySelectorAll<HTMLElement>('button')];
    sItems[(sItems.indexOf(document.activeElement as HTMLElement) + sStep + sItems.length) % sItems.length].focus();
};

export interface ViewMenuProps {
    position: { x: number; y: number };
    view: ListView;
    onPick: (aView: ListView) => void;
    /** All documents in a table, in the screen: the list stays as it is. */
    onTable: () => void;
    onClose: () => void;
}

/** The ways to list the documents, one of them picked. */
export const ViewMenu = ({ position, view, onPick, onTable, onClose }: ViewMenuProps) => {
    const { t } = useTranslation();
    return (
        <Popover isOpen position={position} onClose={onClose} closeOnOutsideClick closeOnScroll={false}>
            <div className={`${styles.menu} ${styles.views}`} role="menu" aria-label={t('workspace.library.list-view.title')} onKeyDown={moveInMenu} data-testid="library-view-menu">
                {LIST_VIEWS.map((aView) => {
                    const Icon = VIEW_ICONS[aView];
                    return (
                        <button key={aView} type="button" role="menuitemradio" aria-checked={aView === view} autoFocus={aView === view} onClick={() => onPick(aView)} data-testid={`library-view-${aView}`}>
                            <i className={styles.view} aria-hidden>
                                <Icon size={16} />
                            </i>
                            <span>{t(`workspace.library.list-view.${aView}.label`)}</span>
                            {aView === view ? <LuCheck size={16} className={styles.chosen} aria-hidden /> : null}
                        </button>
                    );
                })}
                <hr className={styles.rule} />
                <button type="button" role="menuitem" onClick={onTable} data-testid="library-view-table">
                    <i className={styles.view} aria-hidden>
                        <LuTable2 size={16} />
                    </i>
                    <span>{t('workspace.library.list-view.table.label')}</span>
                </button>
            </div>
        </Popover>
    );
};
