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
import {
    BAR_DAYS,
    PAGE_SIZE,
    countDays,
    countStatuses,
    dateRuns,
    formatCount,
    formatDay,
    inPeriod,
    lastDays,
    matchRuns,
    sortRuns,
    type Period,
    type SortOrder,
    type StatusFilter,
} from './history/historyModel';
import { useQueryHistory } from './history/useQueryHistory';
import styles from './history/History.module.scss';

// Query history (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.history): one title row with
// a small bar for each of 14 days and the filters, and the runs by day; a row opens where it stands.
// Tables: `_NEO_QUERY_HISTORY` (design 2.3), read and cleared with SQL (api/repository/queryHistory.ts); the SQL editor
// writes it (components/sql). It is SYS's table, so for now only SYS has a history.
// Register: features/tabs/core/screens.ts (kind 'history'), components/screens/index.ts (renderer).

const FILTERS: readonly { value: StatusFilter; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'failed', label: 'Failed' },
    { value: 'cancelled', label: 'Cancelled' },
    { value: 'completed', label: 'Succeeded' },
];
const ORDERS: { value: SortOrder; label: string }[] = [
    { value: 'newest', label: 'Newest' },
    { value: 'slowest', label: 'Slowest' },
];

export const HistoryScreen = () => {
    const sAllowed = isCurUserEqualAdmin();
    const { state, refresh, clear } = useQueryHistory(useActiveTabKind() === 'history' && sAllowed);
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

    if (!sAllowed)
        return (
            <Screen.Root data-testid="screen-history">
                <Screen.Header title="Query history" />
                <Screen.State variant="denied" title="Only the SYS account has a query history for now">
                    SQL run by other accounts is not recorded.
                </Screen.State>
            </Screen.Root>
        );

    const refreshButton = (
        <IconButton
            variant="ghost"
            size="icon"
            className={styles.iconButton}
            icon={<LuRefreshCw size={15} />}
            aria-label="Refresh"
            title="Refresh"
            onClick={refresh}
            data-testid="history-refresh"
        />
    );
    // the runs that ran are not all here: say so where they are looked for
    const recordFailure =
        state.status === 'ok' && state.recordFailure ? (
            <p className={styles.recordFailure} role="status" data-testid="history-record-failure">
                <LuTriangleAlert aria-hidden="true" />
                <span>The last SQL you ran could not be recorded. {state.recordFailure}</span>
            </p>
        ) : null;

    if (state.status !== 'ok' || !sRuns.length) {
        return (
            <Screen.Root data-testid="screen-history">
                <Screen.Header title="Query history" actions={state.status === 'ok' ? refreshButton : undefined} />
                {recordFailure}
                {state.status === 'loading' ? (
                    <p className={styles.reading} role="status">
                        Reading the query history…
                    </p>
                ) : state.status === 'error' ? (
                    <Screen.State
                        variant="error"
                        title="Could not read the query history"
                        actions={
                            <Button
                                variant="primary"
                                size="sm"
                                className={styles.button}
                                icon={<LuRefreshCw size={15} />}
                                onClick={refresh}
                                data-testid="history-retry"
                            >
                                Retry
                            </Button>
                        }
                    >
                        {state.reason}
                    </Screen.State>
                ) : (
                    <Screen.State
                        variant="empty"
                        title="No query history"
                        actions={
                            <Button
                                variant="primary"
                                size="sm"
                                className={styles.button}
                                icon={<LuCodeXml size={15} />}
                                onClick={() => open.tool({ type: 'sql', label: 'SQL' })}
                                data-testid="history-new-sql"
                            >
                                Open SQL editor
                            </Button>
                        }
                    >
                        No SQL run was recorded for this account in the last {BAR_DAYS} days.
                    </Screen.State>
                )}
            </Screen.Root>
        );
    }

    const sPeriods = [
        { value: '14d', label: 'Last 14 days' },
        { value: '7d', label: 'Last 7 days' },
        { value: String(sDays[BAR_DAYS - 1]), label: 'Today' },
        { value: String(sDays[BAR_DAYS - 2]), label: 'Yesterday' },
    ];
    // a day picked from the bars is an option of its own while it is picked
    if (!sPeriods.some((aOption) => aOption.value === String(sPeriod))) sPeriods.push({ value: String(sPeriod), label: formatDay(Number(sPeriod), sDays) });

    return (
        <Screen.Root data-testid="screen-history">
            <Screen.Header
                title="Query history"
                actions={
                    <>
                        {refreshButton}
                        <IconButton
                            variant="ghost"
                            size="icon"
                            className={styles.iconButton}
                            icon={<LuTrash2 size={15} />}
                            aria-label="Clear query history"
                            title="Clear query history"
                            onClick={() => setClearing(true)}
                            data-testid="history-clear"
                        />
                    </>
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
                    <div className={styles.segments} role="group" aria-label="Status">
                        {FILTERS.map(({ value, label }) => (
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
                    <Dropdown.Root className={styles.order} options={ORDERS} value={sOrder} onChange={(aValue) => pickOrder(aValue as SortOrder)}>
                        <Dropdown.Trigger data-testid="history-order" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <div className={styles.search}>
                        <Input
                            fullWidth
                            type="search"
                            leftIcon={<LuSearch size={15} />}
                            aria-label="Search SQL, files and errors"
                            placeholder="Search SQL, files, errors"
                            value={sSearch}
                            onChange={(aEvent) => search(aEvent.target.value)}
                            data-testid="history-search"
                        />
                    </div>
                </div>
            </Screen.Header>
            {recordFailure}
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
                    title="No runs match"
                    actions={
                        <Button
                            variant="secondary"
                            size="sm"
                            className={`${styles.button} ${styles.buttonQuiet}`}
                            onClick={clearFilters}
                            data-testid="history-clear-filters"
                        >
                            Clear filters
                        </Button>
                    }
                >
                    Change the period or status, or clear the search.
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
                        Toast.success('Query history cleared.');
                    }}
                />
            ) : null}
        </Screen.Root>
    );
};
