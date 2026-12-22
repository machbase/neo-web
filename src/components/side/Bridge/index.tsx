import { showTranslatedToast } from '@/i18n/LiveText';
import { inlineErrorText } from '@/utils/resMessage';
import { useTranslation } from 'react-i18next';
import { useActiveBridge, useActiveSubr } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { Button, Side, Toast } from '@/design-system/components';
import { useEffect } from 'react';
import { LuDatabase, LuPlus, LuSignpost } from 'react-icons/lu';
import { useRecoilState } from 'recoil';
import { gBridgeList, setBridgeTree } from '@/recoil/recoil';
import { useSideRead } from '@/hooks/useSideRead';
import { BridgeItemType, getBridge, getSubr } from '@/api/repository/bridge';
import icons from '@/utils/icons';
import { useSubscriberTabActions } from '../../bridge/subscriber/useSubscriberTabActions';
import { bridgeTypeHelper, SUBSCRIBER_TYPE } from '../../bridge/content';

export const BridgeSide = () => {
    const { t } = useTranslation();
    const [sBridge, setBridge] = useRecoilState<BridgeItemType[]>(gBridgeList);
    const sActiveName = useActiveBridge();
    const sActiveSubrName = useActiveSubr();
    const { openSubscriber } = useSubscriberTabActions();

    // Either read failing keeps what the tree already shows of it: blanking it looks exactly like "every bridge
    // (or subscriber) was deleted". The line over the tree says which one and why.
    const sBridges = useSideRead(
        'bridges',
        getBridge,
        (aBridges) => setBridge((aTree) => setBridgeTree(aBridges, aTree.flatMap((aItem) => aItem.childs ?? []))),
        t('service-side.load-bridge.error'),
    );
    const sSubscribers = useSideRead(
        'subscribers',
        getSubr,
        (aSubscribers) => setBridge((aTree) => setBridgeTree(aTree.map((aItem) => ({ ...aItem, childs: undefined })), aSubscribers)),
        t('workspace.controls.load-subscribers.error'),
    );
    const sFailed = !sBridges.error && sSubscribers.error
        ? { error: t('workspace.controls.subscribers.error', { reason: sSubscribers.error }), loadedAt: sSubscribers.loadedAt }
        : sBridges;
    const sLoading = sBridges.loading || sSubscribers.loading;

    const getBridgeList = async () => {
        const sReason = await sBridges.reload();
        if (sReason === undefined) await sSubscribers.reload();
        else showTranslatedToast(Toast.error, t => inlineErrorText(sReason, t('service-side.load-bridge.error'), t), { id: 'bridge-list', testId: 'bridge-list-error-toast' });
    };
    const { open } = useManagementTabs();
    const openBridgeInfo = (item: BridgeItemType) => open('bridge', detailFields('BRIDGE', item));
    const handleCreate = (e: React.MouseEvent) => {
        e.stopPropagation();
        open('bridge', detailFields('BRIDGE'));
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
                <Side.HeaderActions>
                    <Button.Group>
                        <Button size="side" variant="ghost" icon={<LuPlus size={16} />} isToolTip data-testid="bridge-new" toolTipContent={t('service-side.new-bridge.label')} aria-label={t('service-side.new-bridge.label')} onClick={handleCreate} />
                        <Side.Refresh data-testid="bridge-refresh" pLoading={sLoading} onClick={getBridgeList} />
                    </Button.Group>
                </Side.HeaderActions>
                <Side.State data-testid="bridge-load-error" pLoading={sLoading} pError={sFailed.error} pLoadedAt={sFailed.loadedAt} pIsEmpty={!sBridge?.length} pEmpty={t('workspace.controls.no-bridges.message')} pOnRetry={getBridgeList} />
                <Side.List>
                    {sBridge &&
                        sBridge.length !== 0 &&
                        sBridge.map((aItem, aIdx: number) => {
                            return (
                                <Side.Box key={aIdx}>
                                    <Side.Item onClick={() => openBridgeInfo(aItem)} data-testid={`bridge-item-${encodeURIComponent(aItem.name)}`} active={sActiveName === aItem?.name}>
                                        <Side.ItemContent>
                                            <Side.ItemIcon>
                                                {SUBSCRIBER_TYPE.includes(aItem?.type) ? icons((aItem?.type as any) === 'mqtt' ? 'bridge-mqtt' : 'bridge-nats') : <LuDatabase size={16} />}
                                            </Side.ItemIcon>
                                            <Side.ItemText>{aItem?.name}</Side.ItemText>
                                        </Side.ItemContent>
                                        <Side.ItemMeta>{bridgeTypeHelper(aItem?.type)}</Side.ItemMeta>
                                    </Side.Item>

                                    {aItem?.childs &&
                                        aItem.childs.map((aChild) => {
                                            return (
                                                <Side.Item key={aChild.id} depth={1} onClick={() => openSubscriber(aItem, aChild)} active={sActiveSubrName === aChild.id}>
                                                    <Side.ItemContent>
                                                        <Side.ItemIcon>
                                                            <LuSignpost size={16} />
                                                        </Side.ItemIcon>
                                                        <Side.ItemText>{aChild.name}</Side.ItemText>
                                                    </Side.ItemContent>
                                                </Side.Item>
                                            );
                                        })}
                                </Side.Box>
                            );
                        })}
                </Side.List>
            </Side.Section>
        </Side.Container>
    );
};
