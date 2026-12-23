import { useCallback, useMemo, useRef, useState } from 'react';
import { readTagStats, readTagTables, readUsualInterval, type TagStatsRead } from '@/api/repository/collectHealth';
import { usePolled } from '../monitor/usePolled';
import { countStates, judgeTags, searchTags, type StateFilter } from './tagHealth';

const EVERY = 30_000;
const NO_TAGS: TagStatsRead = { tags: [], now: 0 };

export const UNITS = [
    { value: '1000', label: 'workspace.collect.seconds.label' },
    { value: '60000', label: 'workspace.collect.minutes.label' },
    { value: '3600000', label: 'workspace.collect.hours.label' },
] as const;

interface Expected {
    interval: string;
    unit: string;
}
/** In the largest unit it fills: 10 seconds, 1.5 minutes. A second where it is not known. */
const expectedOf = (aUsual = 1000): Expected => {
    const { value } = [...UNITS].reverse().find((aUnit) => aUsual >= Number(aUnit.value)) ?? UNITS[0];
    return { interval: String(Number((aUsual / Number(value)).toPrecision(2))), unit: value };
};

/** The picked table's tags, judged against the expected interval, and read again every 30 seconds while they are looked at. */
export function useTagHealth(aActive: boolean) {
    const tables = usePolled(readTagTables, { active: aActive, every: null });
    const [sTableId, setTableId] = useState<number | null>(null);
    /** What was typed, for each table: the others start from their own usual interval. */
    const [sTyped, setTyped] = useState<Readonly<Record<number, Expected>>>({});
    const sUsual = useRef(new Map<number, number | undefined>());
    const [sState, setState] = useState<StateFilter>('all');
    const [sSearch, setSearch] = useState('');
    const [sOpenTag, setOpenTag] = useState<string | null>(null);
    const [sRevision, setRevision] = useState(0);

    const sPicked = tables.data?.find(({ id }) => id === sTableId) ?? tables.data?.[0];
    // the list is read again on refresh: the same table stays the same object, so its tags are not read twice
    const table = useMemo(() => sPicked, [sPicked?.id]);
    const read = useCallback(async (): Promise<TagStatsRead> => {
        if (!table) return NO_TAGS;
        const sStats = await readTagStats(table);
        // told once: the interval does not move under the tags while they are looked at
        if (!sUsual.current.has(table.id)) sUsual.current.set(table.id, await readUsualInterval(table, sStats.tags).catch(() => undefined));
        return { ...sStats, usual: sUsual.current.get(table.id) };
    }, [table]);
    const stats = usePolled(read, { active: aActive && !!table, every: EVERY, subject: String(table?.id ?? '') });

    const sIsKnown = !!stats.data || stats.reason !== undefined;
    const sStart = expectedOf(stats.data?.usual);
    const { interval: sInterval, unit: sUnit } = (table && sTyped[table.id]) ?? (sIsKnown ? sStart : { ...sStart, interval: '' });
    const type = (aExpected: Partial<Expected>) => table && setTyped((aTyped) => ({ ...aTyped, [table.id]: { interval: sInterval, unit: sUnit, ...aExpected } }));
    const isIntervalValid = Number(sInterval) > 0 || (!sIsKnown && !sInterval);
    // while another number is typed, a second is as good a guess as any
    const expected = (Number(sInterval) > 0 ? Number(sInterval) : 1) * Number(sUnit);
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
        setInterval: (interval: string) => type({ interval }),
        /** Back to the table's usual one. */
        resetInterval: () => type(sStart),
        isIntervalValid,
        unit: sUnit,
        setUnit: (unit: string) => type({ unit }),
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
