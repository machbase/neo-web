import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useActiveBridge, useActiveSubr } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { MdRefresh } from 'react-icons/md';
import { Button, Side, Toast } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { GoPlus } from 'react-icons/go';
import { useRecoilState } from 'recoil';
import { gBridgeList, setBridgeTree } from '@/recoil/recoil';
import { resMessage } from '@/utils/resMessage';
import { BridgeItemType, getBridge, getSubr } from '@/api/repository/bridge';
import icons from '@/utils/icons';
import { useSubscriberTabActions } from '../../bridge/subscriber/useSubscriberTabActions';
import { SUBSCRIBER_TYPE } from '../../bridge/content';

export const BridgeSide = () => {
    const { t } = useTranslation();
    const [sIsCollapse, setIsCollapse] = useState<boolean>(true);
    const [sBridge, setBridge] = useRecoilState<BridgeItemType[]>(gBridgeList);
    const sActiveName = useActiveBridge();
    const sActiveSubrName = useActiveSubr();
    const { openSubscriber } = useSubscriberTabActions();

    const getBridgeList = async () => {
        const sResBridge = await getBridge();
        if (sResBridge?.success) {
            const sResSubr = await getSubr();
            if (sResSubr?.success) setBridge(setBridgeTree(sResBridge.data, sResSubr.data));
            else setBridge(setBridgeTree(sResBridge.data, []));
        } else {
            // keep whatever the tree already shows: blanking it on a transport failure looks
            // exactly like "every bridge was deleted"
            showTranslatedToast(Toast.error, t => resMessage(sResBridge, t('service-side.load-bridge.error'), t), { id: 'bridge-list', testId: 'bridge-list-error-toast' });
        }
    };
    const { open } = useManagementTabs();
    const openBridgeInfo = (item: BridgeItemType) => open('bridge', detailFields('BRIDGE', item));
    const handleCreate = (e: React.MouseEvent) => {
        e.stopPropagation();
        open('bridge', detailFields('BRIDGE'));
    };
    const handleRefresh = (e: React.MouseEvent) => {
        e && e.stopPropagation();
        getBridgeList();
    };
    const handleCollapse = () => {
        setIsCollapse(!sIsCollapse);
    };
    // const getState = (aState: string) => {
    //     if (aState.toUpperCase() === 'RUNNING' || aState.toUpperCase() === 'STARTING') return '#5CA3DC';
    //     return 'RGB(117, 117, 120)';
    // };

    /** init bridge list */
    useEffect(() => {
        getBridgeList();
    }, []);

    return (
        <Side.Container data-testid="bridge-side">
            <Side.Section>
                <Side.Collapse pCallback={handleCollapse} pCollapseState={sIsCollapse}>
                    <span>{t('service-side.bridge.label')}</span>
                    <Button.Group>
                        <Button size="side" variant="ghost" icon={<GoPlus size={16} />} isToolTip data-testid="bridge-new" toolTipContent={t('service-side.new-bridge.label')} aria-label={t('service-side.new-bridge.label')} onClick={handleCreate} />
                        <Button size="side" variant="ghost" icon={<MdRefresh size={16} />} isToolTip data-testid="bridge-refresh" toolTipContent={t('dashboard-controls.refresh.label')} aria-label={t('dashboard-controls.refresh.label')} onClick={handleRefresh} />
                    </Button.Group>
                </Side.Collapse>

                {sIsCollapse && (
                    <Side.List>
                        {sBridge &&
                            sBridge.length !== 0 &&
                            sBridge.map((aItem, aIdx: number) => {
                                return (
                                    <Side.Box key={aIdx}>
                                        <Side.Item onClick={() => openBridgeInfo(aItem)} data-testid={`bridge-item-${encodeURIComponent(aItem.name)}`} active={sActiveName === aItem?.name}>
                                            <Side.ItemContent>
                                                <Side.ItemIcon style={{ width: '16px' }}>
                                                    {icons(SUBSCRIBER_TYPE.includes(aItem?.type) ? ((aItem?.type as any) === 'mqtt' ? 'bridge-mqtt' : 'bridge-nats') : 'bridge-db')}
                                                </Side.ItemIcon>
                                                <Side.ItemText>{aItem?.name}</Side.ItemText>
                                            </Side.ItemContent>
                                        </Side.Item>

                                        {aItem?.childs &&
                                            aItem.childs.map((aChild, bIdx) => {
                                                return (
                                                    <Side.Item key={aChild.id} onClick={() => openSubscriber(aItem, aChild)} active={sActiveSubrName === aChild.id}>
                                                        <Side.ItemContent>
                                                            <Side.ItemIcon>{aItem?.childs?.length == bIdx + 1 ? '└' : '├'}</Side.ItemIcon>
                                                            <Side.ItemIcon>{icons('bridge-child')}</Side.ItemIcon>
                                                            <Side.ItemText>{aChild.name}</Side.ItemText>
                                                        </Side.ItemContent>
                                                    </Side.Item>
                                                );
                                            })}
                                    </Side.Box>
                                );
                            })}
                    </Side.List>
                )}
            </Side.Section>
        </Side.Container>
    );
};
