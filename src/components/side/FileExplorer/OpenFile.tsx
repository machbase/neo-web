import { SaveCricle } from '@/assets/icons/Icon';
import { usePinnedTabId, useTabListItem, type GBoardListType, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { localizeTabTitle } from '@/i18n/tabTitle';
import icons from '@/utils/icons';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Side } from '@/design-system/components';

type OpenFileProps = ({ tabId: string; pBoard?: never } | { tabId?: never; pBoard: GBoardListType }) & {
    pSetSelectedTab: (id: string) => void;
    pIdx?: number;
    /** In place of closing it at once. */
    pOnClose?: (id: string) => void;
};

const OpenFile = ({ tabId, pBoard, pSetSelectedTab, pOnClose }: OpenFileProps) => {
    const { t } = useTranslation();
    const id = tabId ?? pBoard.id;
    const item = useTabListItem(id, 'openEditors', pBoard);
    const { closeTab } = useTabRuntimeCommands();
    const isPinned = usePinnedTabId() === id;
    const [sHover, setHover] = useState(false);
    if (!item) return null;
    const title = localizeTabTitle(item, t);
    const handleClose = (event: React.MouseEvent) => {
        event.stopPropagation();
        if (pOnClose) pOnClose(id);
        else closeTab(id);
    };

    return (
        <Side.Item onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} active={item.isActive} onClick={() => pSetSelectedTab(id)}>
            <Side.ItemContent>
                <Side.ItemIcon>{icons(item.iconKey)}</Side.ItemIcon>
                <Side.ItemText>{title}</Side.ItemText>
            </Side.ItemContent>
            <Side.ItemAction>
                {sHover && !isPinned ? (
                    <span onClick={handleClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {icons('close')}
                    </span>
                ) : item.isSaved ? (
                    <span style={{ width: '16px', height: '16px' }} />
                ) : (
                    <Button size="fit" variant="none" icon={<SaveCricle size={10} style={{ paddingLeft: '1px' }} />} />
                )}
            </Side.ItemAction>
        </Side.Item>
    );
};

export default memo(OpenFile);
