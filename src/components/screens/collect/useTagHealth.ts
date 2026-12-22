import { useCallback, useMemo, useState } from 'react';
import { readTagStats, readTagTables, type TagStatsRead } from '@/api/repository/collectHealth';
import { usePolled } from '../monitor/usePolled';
import { countStates, judgeTags, searchTags, type StateFilter } from './tagHealth';

const EVERY = 30_000;
const NO_TAGS: TagStatsRead = { tags: [], now: 0 };

export const UNITS = [
    { value: '1000', label: 'workspace.collect.seconds.label' },
    { value: '60000', label: 'workspace.collect.minutes.label' },
    { value: '3600000', label: 'workspace.collect.hours.label' },
] as const;

/** The picked table's tags, judged against the expected interval, and read again every 30 seconds while they are looked at. */
export function useTagHealth(aActive: boolean) {
    const tables = usePolled(readTagTables, { active: aActive, every: null });
    const [sTableId, setTableId] = useState<number | null>(null);
    const [sInterval, setInterval] = useState('1');
    const [sUnit, setUnit] = useState<string>(UNITS[0].value);
    const [sState, setState] = useState<StateFilter>('all');
    const [sSearch, setSearch] = useState('');
    const [sOpenTag, setOpenTag] = useState<string | null>(null);
    const [sRevision, setRevision] = useState(0);

    const sPicked = tables.data?.find(({ id }) => id === sTableId) ?? tables.data?.[0];
    // the list is read again on refresh: the same table stays the same object, so its tags are not read twice
    const table = useMemo(() => sPicked, [sPicked?.id]);
    const read = useCallback(() => (table ? readTagStats(table) : Promise.resolve(NO_TAGS)), [table]);
    const stats = usePolled(read, { active: aActive && !!table, every: EVERY, subject: String(table?.id ?? '') });

    const isIntervalValid = Number(sInterval) > 0;
    // while another number is typed, a second is as good a guess as any
    const expected = (isIntervalValid ? Number(sInterval) : 1) * Number(sUnit);
    const sJudged = useMemo(() => judgeTags(stats.data ?? NO_TAGS, expected), [stats.data, expected]);
    const sFound = useMemo(() => searchTags(sJudged, sSearch), [sJudged, sSearch]);
    const counts = useMemo(() => countStates(sFound), [sFound]);
    const tags = useMemo(() => (sState === 'all' ? sFound : sFound.filter(({ state }) => state === sState)), [sFound, sState]);

    const { refresh: refreshStats } = stats;
    const { refresh: refreshTables } = tables;
    return {
        tables,
        table,
        pickTable: (aId: number) => {
            setTableId(aId);
            setOpenTag(null);
        },
        stats,
        counts,
        tags,
        interval: sInterval,
        setInterval,
        isIntervalValid,
        unit: sUnit,
        setUnit,
        state: sState,
        setState,
        search: sSearch,
        setSearch,
        clearFilters: () => {
            setState('all');
            setSearch('');
        },
        openTag: sOpenTag,
        toggleTag: (aTag: string) => setOpenTag((aOpen) => (aOpen === aTag ? null : aTag)),
        /** Changes when the open row is to be read again: by the button, not by the clock. */
        revision: sRevision,
        refresh: useCallback(() => {
            refreshTables();
            refreshStats();
            setRevision((aRevision) => aRevision + 1);
        }, [refreshTables, refreshStats]),
    };
}

export type TagHealthState = ReturnType<typeof useTagHealth>;
