import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useActiveTimer } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { MdRefresh } from 'react-icons/md';
import { Button, Page, Side, Toast } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { GoPlus } from 'react-icons/go';
import { TimerItemType, getTimer } from '@/api/repository/timer';
import { useRecoilState } from 'recoil';
import { gTimerList } from '@/recoil/recoil';
import { resMessage } from '@/utils/resMessage';
import icons from '@/utils/icons';
import { isTimerRunningState, useTimerStateAction } from '@/components/timer/useTimerStateAction';

export const TimerSide = () => {
    const { t } = useTranslation();
    const [sIsCollapse, setIsCollapse] = useState<boolean>(true);
    const [sTimerList, setTimerList] = useRecoilState<TimerItemType[]>(gTimerList);
    const sActiveTimer = useActiveTimer();
    const [sPendingTimerMap, setPendingTimerMap] = useState<Record<number, boolean>>({});
    const { toggleTimerState } = useTimerStateAction();

    const getTimerList = async () => {
        const sResTimer = await getTimer();
        // keep the current list on failure — blanking it reads as "every timer was deleted"
        if (sResTimer.success) setTimerList(sResTimer.data);
        else showTranslatedToast(Toast.error, t => resMessage(sResTimer, t('service-side.load-timer.error'), t), { id: 'timer-list' });
    };
    const { open } = useManagementTabs();
    const openInfo = (item: TimerItemType) => open('timer', detailFields('TIMER', item));
    const handleCreate = (e: React.MouseEvent) => {
        e.stopPropagation();
        open('timer', detailFields('TIMER'));
    };
    const handleRefresh = (e: React.MouseEvent) => {
        e && e.stopPropagation();
        getTimerList();
    };
    const handleCollapse = () => {
        setIsCollapse(!sIsCollapse);
    };

    const handleToggleTimer = async (e: React.MouseEvent, aTimerInfo: TimerItemType) => {
        e.stopPropagation();

        if (sPendingTimerMap[aTimerInfo.id]) return;

        setPendingTimerMap((currentState) => ({ ...currentState, [aTimerInfo.id]: true }));

        try {
            const result = await toggleTimerState(aTimerInfo);

            if (!result.success && !result.ignored) {
                showTranslatedToast(Toast.error, t => resMessage(result, t('service-side.connection-failed.error'), t), { id: 'timer-command' });
            }
        } finally {
            setPendingTimerMap((currentState) => ({ ...currentState, [aTimerInfo.id]: false }));
        }
    };

    /** init timer list */
    useEffect(() => {
        getTimerList();
    }, []);

    return (
        <Side.Container data-testid="timer-side">
            <Side.Section>
                <Side.Collapse pCallback={handleCollapse} pCollapseState={sIsCollapse}>
                    <span>{t('service-side.timer.label')}</span>
                    <Button.Group>
                        <Button size="side" variant="ghost" icon={<GoPlus size={16} />} isToolTip data-testid="timer-new" toolTipContent={t('service-side.new-timer.label')} aria-label={t('service-side.new-timer.label')} onClick={handleCreate} />
                        <Button size="side" variant="ghost" icon={<MdRefresh size={16} />} isToolTip data-testid="timer-refresh" toolTipContent={t('dashboard-controls.refresh.label')} aria-label={t('dashboard-controls.refresh.label')} onClick={handleRefresh} />
                    </Button.Group>
                </Side.Collapse>

                {sIsCollapse && (
                    <Side.List>
                        {sTimerList &&
                            sTimerList.length !== 0 &&
                            sTimerList.map((aItem) => {
                                const isActive = sActiveTimer === aItem.id;
                                return (
                                    <Side.Item key={aItem.id} data-testid={`timer-item-${encodeURIComponent(aItem.name)}`} onClick={() => openInfo(aItem)} active={isActive}>
                                        <Side.ItemContent>
                                            <Side.ItemIcon>{icons('timer')}</Side.ItemIcon>
                                            <Side.ItemText><span data-testid={`timer-item-id-${aItem.id}`}>{aItem.name}</span></Side.ItemText>
                                        </Side.ItemContent>
                                        <Side.ItemAction>
                                            <Page.Switch
                                                pState={isTimerRunningState(aItem.state)}
                                                pReadOnly={!!sPendingTimerMap[aItem.id]}
                                                pCallback={(e) => handleToggleTimer(e, aItem)}
                                            />
                                        </Side.ItemAction>
                                    </Side.Item>
                                );
                            })}
                    </Side.List>
                )}
            </Side.Section>
        </Side.Container>
    );
};
