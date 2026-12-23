import { useTabListItem } from '@/features/tabs/runtime/hooks';
import type { GBoardListType } from '@/features/tabs/runtime/types';
import { localizeTabTitle } from '@/i18n/tabTitle';
import icons from '@/utils/icons';
import React, { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './Tab.module.scss';

export interface TabDragState {
    draggedTabId: string | null;
    targetTabId: string | null;
    end: boolean;
    /** How far the other tabs move to open a place for the dragged one: its width and the gap beside it. */
    shift?: number;
}

type TabProps = ({ tabId: string; pBoard?: never } | { tabId?: never; pBoard: GBoardListType }) & {
    pSelectedTab?: string;
    pIdx: number;
    pTabDragInfo: { start?: number; over?: number; shift?: number };
    pSetSelectedTab: (boardId: string) => void;
    pSetTabDragInfo: React.Dispatch<React.SetStateAction<TabDragState>>;
    pOnCloseTab: (boardId: string) => void;
    pOnContextMenu: (event: React.MouseEvent<HTMLButtonElement>, boardId: string) => void;
    /** Its menu is open: it looks as it does under the pointer, which is over the menu now. */
    pIsMenuOpen?: boolean;
    /** Always there: no cross, and it does not move. */
    pIsPinned?: boolean;
};

/** The space between two tabs (Tabs/index.module.scss, .tabs__list). */
const TAB_GAP = 4;

const Tab = ({ tabId, pBoard, pSelectedTab, pSetSelectedTab, pIdx, pTabDragInfo, pSetTabDragInfo, pOnCloseTab, pOnContextMenu, pIsMenuOpen, pIsPinned }: TabProps) => {
    const { t } = useTranslation();
    const [sHover, setHover] = useState(false);
    // a tab moved to another place leaves the pointer without a mouseleave
    useEffect(() => setHover(false), [pIdx]);
    const id = tabId ?? pBoard.id;
    const item = useTabListItem(id, 'tabBar', pBoard);
    if (!item) return null;
    const isActive = pSelectedTab === undefined ? item.isActive : pSelectedTab === id;
    const title = localizeTabTitle(item, t);

    const closeTab = (aEvent: React.MouseEvent) => {
        aEvent.stopPropagation();
        pOnCloseTab(id);
    };

    const handleHover = (aValue: boolean) => {
        setHover(aValue);
    };

    const handleDragStart = (aEvent: React.DragEvent<HTMLElement>) => {
        const sWidth = aEvent.currentTarget.closest('[role="tab"]')?.getBoundingClientRect().width ?? 0;
        pSetSelectedTab(id);
        pSetTabDragInfo({ draggedTabId: id, targetTabId: null, end: false, shift: sWidth + TAB_GAP });
    };
    const handleDragEnd = (e: any) => {
        e.stopPropagation();
        // the tab moves out from under the pointer, and a drag sends no mouseleave
        setHover(false);
        pSetTabDragInfo(prev => ({ ...prev, end: true }));
    };
    const handleDragOver = (e: any) => {
        e.preventDefault();
    };
    const handleAuxClick = (e: React.MouseEvent) => {
        if (e && e.button === 1 && e.type === 'auxclick') {
            e.preventDefault();
            closeTab(e);
        }
    };

    const getDragStyle = (): React.CSSProperties => {
        const start = pTabDragInfo.start;
        const over = pTabDragInfo.over;
        if (start == null || over == null || start < 0 || over < 0 || start === over) return {};

        if (pIdx === start) {
            return { visibility: 'hidden' as const };
        }

        const shift = pTabDragInfo.shift ?? 0;
        if (start < over && pIdx > start && pIdx <= over) {
            return { transform: `translateX(-${shift}px)`, transition: 'transform 0.2s ease' };
        }
        if (start > over && pIdx >= over && pIdx < start) {
            return { transform: `translateX(${shift}px)`, transition: 'transform 0.2s ease' };
        }

        return { transform: 'translateX(0)', transition: 'transform 0.2s ease' };
    };

    return (
        <button
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            data-testid={`main-tab-${id}`}
            data-file-state={item.isUnconfirmed ? 'unconfirmed' : item.isSaved ? 'saved' : 'unsaved'}
            onClick={() => pSetSelectedTab(id)}
            onContextMenu={(event) => pOnContextMenu(event, id)}
            onMouseEnter={() => handleHover(true)}
            onMouseLeave={() => handleHover(false)}
            className={isActive ? `${styles.tab_button} ${styles.tab_select}` : `${styles.tab_button} ${styles.tab_none_select} ${pIsMenuOpen ? styles.tab_menu : ''}`}
            style={getDragStyle()}
        >
            <div
                // add event
                draggable={!pIsPinned}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onDragOver={handleDragOver}
                onAuxClick={pIsPinned ? undefined : handleAuxClick}
                className={pIsPinned ? `${styles['tab-inner']} ${styles['tab-pinned']}` : styles['tab-inner']}
            >
                <span className={styles['tab-icon']}>{icons(item.iconKey)}</span>
                <span className={styles['tab-text']}>{title}</span>
                {pIsPinned ? null : (
                    // the place at the end keeps its width: the cross under the pointer, the unsaved dot otherwise
                    <span className={styles['tab-end']}>
                        {sHover ? (
                            <span className={styles['tab_close']} onClick={closeTab} data-testid="close" title={t('worksheet-result.close-tab.label')}>
                                {icons('close')}
                            </span>
                        ) : item.isSaved ? (
                            <span data-testid="saved" />
                        ) : (
                            <span className={styles['tab-dot']} data-testid="unsaved" />
                        )}
                    </span>
                )}
            </div>
        </button>
    );
};
export default memo(Tab);
