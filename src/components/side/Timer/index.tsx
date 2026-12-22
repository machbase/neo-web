import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useActiveTimer } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { Button, Page, Side, Toast } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { LuPlus, LuTimer } from 'react-icons/lu';
import { TimerItemType, getTimer } from '@/api/repository/timer';
import { useRecoilState } from 'recoil';
import { useSideRead } from '@/hooks/useSideRead';
import { gTimerList } from '@/recoil/recoil';
import { resMessage } from '@/utils/resMessage';
import { isTimerRunningState, useTimerStateAction } from '@/components/timer/useTimerStateAction';

export const TimerSide = () => {
    const { t } = useTranslation();
    const [sTimerList, setTimerList] = useRecoilState<TimerItemType[]>(gTimerList);
    const sActiveTimer = useActiveTimer();
    const [sPendingTimerMap, setPendingTimerMap] = useState<Record<number, boolean>>({});
    const { toggleTimerState } = useTimerStateAction();

    // a failed read keeps the current list — blanking it reads as "every timer was deleted" — and says so over it
    const sRead = useSideRead('timers', getTimer, setTimerList, t('service-side.load-timer.error'));
    const { open } = useManagementTabs();
    const openInfo = (item: TimerItemType) => open('timer', detailFields('TIMER', item));
    const handleCreate = (e: React.MouseEvent) => {
        e.stopPropagation();
        open('timer', detailFields('TIMER'));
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
        sRead.reload();
    }, []);

    return (
        <Side.Container data-testid="timer-side">
            <Side.Section>
                <Side.HeaderActions>
                    <Button.Group>
                        <Button size="side" variant="ghost" icon={<LuPlus size={16} />} isToolTip data-testid="timer-new" toolTipContent={t('service-side.new-timer.label')} aria-label={t('service-side.new-timer.label')} onClick={handleCreate} />
                        <Side.Refresh data-testid="timer-refresh" pLoading={sRead.loading} onClick={sRead.reload} />
                    </Button.Group>
                </Side.HeaderActions>
                <Side.State data-testid="timer-load-error" pLoading={sRead.loading} pError={sRead.error} pLoadedAt={sRead.loadedAt} pIsEmpty={!sTimerList?.length} pEmpty={t('workspace.controls.no-timers.message')} pOnRetry={sRead.reload} />
                <Side.List>
                    {sTimerList &&
                        sTimerList.length !== 0 &&
                        sTimerList.map((aItem) => {
                            const isActive = sActiveTimer === aItem.id;
                            const isRunning = isTimerRunningState(aItem.state);
                            const isPending = !!sPendingTimerMap[aItem.id];
                            const action = isPending
                                ? t('workspace.controls.timer-changing.tooltip')
                                : t(isRunning ? 'workspace.controls.timer-running.tooltip' : 'workspace.controls.timer-stopped.tooltip');
                            return (
                                <Side.Item key={aItem.id} data-testid={`timer-item-${encodeURIComponent(aItem.name)}`} onClick={() => openInfo(aItem)} active={isActive}>
                                    <Side.ItemContent>
                                        <Side.ItemIcon><LuTimer size={16} /></Side.ItemIcon>
                                        <Side.ItemText><span data-testid={`timer-item-id-${aItem.id}`}>{aItem.name}</span></Side.ItemText>
                                    </Side.ItemContent>
                                    <Side.ItemAction tooltip={action}>
                                        <Page.Switch aria-label={t('workspace.controls.run-timer.label', { name: aItem.name })} pState={isRunning} pReadOnly={isPending} pCallback={(e) => handleToggleTimer(e, aItem)} />
                                    </Side.ItemAction>
                                </Side.Item>
                            );
                        })}
                </Side.List>
            </Side.Section>
        </Side.Container>
    );
};
