import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LuCodeXml, LuRefreshCw, LuSearch, LuTrash2, LuTriangleAlert } from 'react-icons/lu';
import { Button, Dropdown, IconButton, Input, Screen, Toast } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import type { QueryRun } from '@/api/repository/queryHistory';
import { isCurUserEqualAdmin } from '@/utils';
import { useHomeOpen } from './home/useHomeOpen';
import { ClearHistoryModal } from './history/ClearHistoryModal';
import { DayBars } from './history/DayBars';
import { RunList } from './history/RunList';
import { StartRecording } from './history/StartRecording';
import {
    BAR_DAYS,
    PAGE_SIZE,
    countDays,
    countStatuses,
    dateRuns,
    formatClock,
    formatCount,
    formatDay,
    historyReason,
    inPeriod,
    lastDays,
    matchRuns,
    sortRuns,
    type Period,
    type SortOrder,
    type StatusFilter,
} from './history/historyModel';
import { useQueryHistory } from './history/useQueryHistory';
import { useRecordingStart } from './history/useRecordingStart';
import styles from './history/History.module.scss';
import shared from './shared/Shared.module.scss';

// Query history (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.history): one title row with
// a small bar for each of 14 days and the filters, and the runs by day; a row opens where it stands. Before that,
// recording is started here (hist0.js).
// Tables: `_NEO_QUERY_HISTORY` (design 2.3), made, read and cleared with SQL (api/repository/queryHistory.ts); the SQL
// editor writes it (components/sql). It is SYS's table, so for now only SYS has a history.
// Register: features/tabs/core/screens.ts (kind 'history'), components/screens/index.ts (renderer).

export const HistoryScreen = () => {
    const { t } = useTranslation();
    const sAllowed = isCurUserEqualAdmin();
    const sActive = useActiveTabKind() === 'history' && sAllowed;
    const { state, refresh, clear } = useQueryHistory(sActive);
    const { start, begin, dismiss } = useRecordingStart(sActive, refresh);
    const open = useHomeOpen();
    const [sPeriod, setPeriod] = useState<Period>('14d');
    const [sStatus, setStatus] = useState<StatusFilter>('all');
    const [sOrder, setOrder] = useState<SortOrder>('newest');
    const [sSearch, setSearch] = useState('');
    const [sShown, setShown] = useState(PAGE_SIZE);
    const [sOpenId, setOpenId] = useState<string | null>(null);
    const [sClearing, setClearing] = useState(false);
    const sFocusRun = useRef<string | null>(null);

    const sDays = useMemo(() => (state.status === 'ok' ? lastDays(state.readAt) : []), [state]);
    const sRuns = useMemo(() => (state.status === 'ok' ? dateRuns(state.runs, sDays) : []), [state, sDays]);
    const sDayCounts = useMemo(() => countDays(sRuns, sDays), [sRuns, sDays]);
    const sInPeriod = useMemo(() => inPeriod(sRuns, sPeriod, sDays), [sRuns, sPeriod, sDays]);
    const sFound = useMemo(() => sortRuns(matchRuns(sInPeriod, sStatus, sSearch), sOrder), [sInPeriod, sStatus, sSearch, sOrder]);
    // what each status would show
    const sCounts = useMemo(() => countStatuses(matchRuns(sInPeriod, 'all', sSearch)), [sInPeriod, sSearch]);

    // the button that showed more goes away with the last page: focus moves to the first run it added
    useEffect(() => {
        if (sFocusRun.current) document.getElementById(`history-run-${sFocusRun.current}`)?.focus();
        sFocusRun.current = null;
    }, [sShown]);

    const filter =
        <T,>(aSet: (aValue: T) => void) =>
        (aValue: T) => {
            aSet(aValue);
            setShown(PAGE_SIZE);
            document.querySelector('[data-testid="history-list"]')?.scrollTo?.(0, 0);
        };
    const pickPeriod = filter(setPeriod);
    const pickStatus = filter(setStatus);
    const pickOrder = filter(setOrder);
    const search = filter(setSearch);
    const clearFilters = () => {
        pickPeriod('14d');
        pickStatus('all');
        search('');
    };

    const openSql = useCallback(
        // a new unsaved SQL tab holding the statement, not run: the file it came from may have changed since
        (aRun: QueryRun) =>
            open.example({
                id: 'history',
                snippet: '',
                build: () => ({ type: 'sql', name: 'SQL', path: '', code: aRun.sql, savedCode: false }),
            }),
        [open],
    );

    const openEditor = () => open.tool({ type: 'sql', label: 'SQL' });

    if (!sAllowed || start || state.status === 'off')
        return (
            <Screen.Root className={shared.titled} data-testid="screen-history">
                <Screen.Header title={t('workspace.history.title')} />
                <StartRecording denied={!sAllowed} start={start} onStart={(aAgain) => void begin(aAgain)} onOpenSql={openEditor} onShowHistory={dismiss} />
            </Screen.Root>
        );

    const refreshButton = (
        <IconButton
            variant="ghost"
            size="icon"
            className={`${styles.iconButton} ${styles.refresh}`}
            icon={<LuRefreshCw size={16} />}
            aria-label={t('dashboard-controls.refresh.label')}
            title={t('dashboard-controls.refresh.label')}
            onClick={() => refresh()}
            data-testid="history-refresh"
        />
    );
    const sStopped = state.status === 'ok' ? state.stopped : undefined;
    const sSince = sStopped?.since;
    const sSinceMidnight = sSince === undefined ? undefined : new Date(sSince).setHours(0, 0, 0, 0);
    const sSinceDay = sSinceMidnight === undefined || sSinceMidnight === sDays[BAR_DAYS - 1] ? '' : `${formatDay(sSinceMidnight, sDays)} `;
    // the runs that ran are not all here: say so where they are looked for
    const stopped = sStopped ? (
        <div className={styles.stopped} role="status" data-testid="history-stopped">
            <LuTriangleAlert aria-hidden="true" />
            <span>
                <b>{sSince === undefined ? t('workspace.history.stopped.message') : t('workspace.history.stopped-since.message', { time: `${sSinceDay}${formatClock(sSince)}` })}</b> ({historyReason(sStopped.reason, t)})
            </span>
            <Button
                variant="secondary"
                size="sm"
                className={`${styles.button} ${styles.buttonQuiet}`}
                icon={<LuRefreshCw size={15} />}
                // without its table there is nothing to check: it is started again from the beginning
                onClick={() => (sStopped.gone ? refresh(true) : void begin(true))}
                data-testid="history-check-again"
            >
                {t('workspace.check-again.label')}
            </Button>
        </div>
    ) : null;

    if (state.status !== 'ok' || !sRuns.length) {
        return (
            <Screen.Root className={shared.titled} data-testid="screen-history">
                <Screen.Header
                    title={t('workspace.history.title')}
                    actions={
                        state.status === 'ok' && !sStopped ? (
                            <span className={styles.recording} data-testid="history-recording">
                                <i />
                                {t('workspace.history.recording.label')}
                            </span>
                        ) : undefined
                    }
                />
                {stopped}
                {state.status === 'loading' ? (
                    <p className={styles.reading} role="status">
                        {t('workspace.history.loading.message')}
                    </p>
                ) : state.status === 'error' ? (
                    <Screen.State
                        variant="error"
                        title={t('workspace.history.load.error')}
                        actions={
                            <Button
                                variant="primary"
                                size="sm"
                                className={styles.button}
                                icon={<LuRefreshCw size={15} />}
                                onClick={() => refresh()}
                                data-testid="history-retry"
                            >
                                {t('error-card.retry.label')}
                            </Button>
                        }
                    >
                        {historyReason(state.reason, t)}
                    </Screen.State>
                ) : (
                    <Screen.State
                        variant="empty"
                        title={t('workspace.history.none.title')}
                        actions={
                            // what is run now would not be kept
                            sStopped ? undefined : (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    className={styles.button}
                                    icon={<LuCodeXml size={15} />}
                                    onClick={openEditor}
                                    data-testid="history-new-sql"
                                >
                                    {t('workspace.open-sql.label')}
                                </Button>
                            )
                        }
                    >
                        {sStopped ? t('workspace.history.none.stopped.body') : t('workspace.history.none.body', { days: BAR_DAYS })}
                    </Screen.State>
                )}
            </Screen.Root>
        );
    }

    const filters: readonly { value: StatusFilter; label: string }[] = [
        { value: 'all', label: t('workspace.history.all.label') },
        { value: 'failed', label: t('workspace.history.failed.label') },
        { value: 'cancelled', label: t('workspace.history.cancelled.label') },
        { value: 'completed', label: t('workspace.history.completed.label') },
    ];
    const orders: { value: SortOrder; label: string }[] = [
        { value: 'newest', label: t('workspace.history.newest.label') },
        { value: 'slowest', label: t('workspace.history.slowest.label') },
    ];
    const sPeriods = [
        { value: '14d', label: t('workspace.history.period.label', { days: 14 }) },
        { value: '7d', label: t('workspace.history.period.label', { days: 7 }) },
        { value: String(sDays[BAR_DAYS - 1]), label: t('workspace.history.today.label') },
        { value: String(sDays[BAR_DAYS - 2]), label: t('workspace.history.yesterday.label') },
    ];
    // a day picked from the bars is an option of its own while it is picked
    if (!sPeriods.some((aOption) => aOption.value === String(sPeriod))) sPeriods.push({ value: String(sPeriod), label: formatDay(Number(sPeriod), sDays) });

    return (
        <Screen.Root className={shared.titled} data-testid="screen-history">
            <Screen.Header
                title={t('workspace.history.title')}
                actions={
                    <div className={styles.tools}>
                        {refreshButton}
                        <IconButton
                            variant="ghost"
                            size="icon"
                            className={styles.iconButton}
                            icon={<LuTrash2 size={16} />}
                            aria-label={t('workspace.history.clear.title')}
                            title={sStopped?.gone ? t('workspace.history.clear.gone.tooltip') : t('workspace.history.clear.title')}
                            disabled={sStopped?.gone}
                            onClick={() => setClearing(true)}
                            data-testid="history-clear"
                        />
                    </div>
                }
            >
                <DayBars days={sDayCounts} period={sPeriod} onPick={pickPeriod} />
                <div className={styles.filters}>
                    <Dropdown.Root
                        className={styles.period}
                        options={sPeriods}
                        value={String(sPeriod)}
                        onChange={(aValue) => pickPeriod(aValue === '14d' || aValue === '7d' ? aValue : Number(aValue))}
                    >
                        <Dropdown.Trigger data-testid="history-period" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <div className={styles.segments} role="group" aria-label={t('workspace.loads.status.label')}>
                        {filters.map(({ value, label }) => (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={sStatus === value}
                                onClick={() => pickStatus(value)}
                                data-testid={`history-status-${value}`}
                            >
                                {label}
                                <small>{formatCount(sCounts[value])}</small>
                            </button>
                        ))}
                    </div>
                    <Dropdown.Root className={styles.order} options={orders} value={sOrder} onChange={(aValue) => pickOrder(aValue as SortOrder)}>
                        <Dropdown.Trigger data-testid="history-order" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <div className={styles.search}>
                        <Input
                            fullWidth
                            type="search"
                            leftIcon={<LuSearch size={16} />}
                            aria-label={t('workspace.history.search.aria-label')}
                            placeholder={t('workspace.history.search.placeholder')}
                            value={sSearch}
                            onChange={(aEvent) => search(aEvent.target.value)}
                            data-testid="history-search"
                        />
                    </div>
                </div>
            </Screen.Header>
            {stopped}
            {sFound.length ? (
                <RunList
                    runs={sFound.slice(0, sShown)}
                    found={sFound}
                    days={sDays}
                    order={sOrder}
                    openId={sOpenId}
                    onToggle={(aId) => setOpenId((aOpen) => (aOpen === aId ? null : aId))}
                    onOpenSql={openSql}
                    onMore={
                        sFound.length > sShown
                            ? () => {
                                  sFocusRun.current = sFound[sShown].id;
                                  setShown(sShown + PAGE_SIZE);
                              }
                            : undefined
                    }
                />
            ) : (
                <Screen.State
                    variant="empty"
                    title={t('workspace.history.no-match.title')}
                    actions={
                        <Button
                            variant="secondary"
                            size="sm"
                            className={`${styles.button} ${styles.buttonQuiet}`}
                            onClick={clearFilters}
                            data-testid="history-clear-filters"
                        >
                            {t('workspace.history.reset.label')}
                        </Button>
                    }
                >
                    {t('workspace.history.no-match.body')}
                </Screen.State>
            )}
            {sClearing ? (
                <ClearHistoryModal
                    onClear={clear}
                    onClose={() => setClearing(false)}
                    onCleared={() => {
                        setClearing(false);
                        // the dialog's opener went away with the rows: the screen's title takes the focus
                        document.querySelector<HTMLElement>('[data-testid="screen-history"] [data-screen-title]')?.focus();
                        showTranslatedToast(Toast.success, t => t('workspace.history.clear.success'));
                    }}
                />
            ) : null}
        </Screen.Root>
    );
};
