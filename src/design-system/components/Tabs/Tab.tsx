import { useTabListItem } from '@/features/tabs/runtime/hooks';
import type { GBoardListType } from '@/features/tabs/runtime/types';
import { localizeTabTitle } from '@/i18n/tabTitle';
import icons from '@/utils/icons';
import React, { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SaveCricle } from '@/assets/icons/Icon';
import styles from './Tab.module.scss';

export interface TabDragState {
    draggedTabId: string | null;
    targetTabId: string | null;
    end: boolean;
}

type TabProps = ({ tabId: string; pBoard?: never } | { tabId?: never; pBoard: GBoardListType }) & {
    pSelectedTab?: string;
    pIdx: number;
    pTabDragInfo: { start?: number; over?: number };
    pSetSelectedTab: (boardId: string) => void;
    pSetTabDragInfo: React.Dispatch<React.SetStateAction<TabDragState>>;
    pOnCloseTab: (boardId: string) => void;
    pOnContextMenu: (event: React.MouseEvent<HTMLButtonElement>, boardId: string) => void;
};

const Tab = ({ tabId, pBoard, pSelectedTab, pSetSelectedTab, pIdx, pTabDragInfo, pSetTabDragInfo, pOnCloseTab, pOnContextMenu }: TabProps) => {
    const { t } = useTranslation();
    const [sHover, setHover] = useState(false);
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

    const handleDragStart = () => {
        pSetSelectedTab(id);
        pSetTabDragInfo({ draggedTabId: id, targetTabId: null, end: false });
    };
    const handleDragEnd = (e: any) => {
        e.stopPropagation();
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

        const TAB_WIDTH = 200;
        if (start < over && pIdx > start && pIdx <= over) {
            return { transform: `translateX(-${TAB_WIDTH}px)`, transition: 'transform 0.2s ease' };
        }
        if (start > over && pIdx >= over && pIdx < start) {
            return { transform: `translateX(${TAB_WIDTH}px)`, transition: 'transform 0.2s ease' };
        }

        return { transform: 'translateX(0)', transition: 'transform 0.2s ease' };
    };

    return (
        <button
            data-testid={`main-tab-${id}`}
            data-file-state={item.isUnconfirmed ? 'unconfirmed' : item.isSaved ? 'saved' : 'unsaved'}
            onClick={() => pSetSelectedTab(id)}
            onContextMenu={(event) => pOnContextMenu(event, id)}
            onMouseEnter={() => handleHover(true)}
            onMouseLeave={() => handleHover(false)}
            className={isActive ? `${styles.tab_button} ${styles.tab_select}` : `${styles.tab_button} ${styles.tab_none_select}`}
            style={getDragStyle()}
        >
            <div
                // add event
                draggable
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onDragOver={handleDragOver}
                onAuxClick={handleAuxClick}
                className={styles['tab-inner']}
            >
                <span className={styles['tab-name']}>
                    <div style={{ display: 'flex', alignItems: 'center', width: '19px' }}>{icons(item.iconKey)}</div>
                    <div style={{ display: 'flex', alignItems: 'center', paddingLeft: '0 !important' }}>
                        <span className={styles['tab-text']}>{title}</span>
                    </div>
                </span>
                <span style={{ width: '16px' }}>
                    {sHover ? (
                        <span className={styles['tab_close']} onClick={closeTab} data-testid="close">
                            {icons('close')}
                        </span>
                    ) : item.isSaved ? (
                        <span className={styles['default-form']} data-testid="saved" />
                    ) : (
                        <span className={styles['off-saved']} data-testid="unsaved">
                            <SaveCricle size={10} style={{ paddingRight: '6px' }} />
                        </span>
                    )}
                </span>
            </div>
        </button>
    );
};
export default memo(Tab);
