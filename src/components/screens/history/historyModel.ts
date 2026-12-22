import type { QueryRun, QueryRunStatus } from '@/api/repository/queryHistory';

// What the Query history screen (#1610) works out from the runs: the day each belongs to (this
// browser's days), the 14-day bars, the filters, and a run's time by step.

/** The bars, and the longest period, are this many days with today. */
export const BAR_DAYS = 14;
export const PAGE_SIZE = 50;

/** A run with the local midnight of its day. */
export interface DatedRun extends QueryRun {
    day: number;
}

/** '14d', '7d', or one day by its local midnight. */
export type Period = '14d' | '7d' | number;
export type StatusFilter = 'all' | QueryRunStatus;

/** Local midnights, oldest first, ending today. */
export const lastDays = (aNow: number, aCount = BAR_DAYS): number[] => {
    const sNow = new Date(aNow);
    return Array.from({ length: aCount }, (_, i) => new Date(sNow.getFullYear(), sNow.getMonth(), sNow.getDate() - (aCount - 1 - i)).getTime());
};

/** The runs of the given days. A server clock a little ahead puts a run in the future: that is today's. */
export const dateRuns = (aRuns: readonly QueryRun[], aDays: readonly number[]): DatedRun[] => {
    const sToday = aDays[aDays.length - 1];
    return aRuns.map((aRun) => ({ ...aRun, day: Math.min(new Date(aRun.at).setHours(0, 0, 0, 0), sToday) })).filter((aRun) => aRun.day >= aDays[0]);
};

export type StatusCounts = Record<StatusFilter, number>;

export const countStatuses = (aRuns: readonly QueryRun[]): StatusCounts => {
    const sCounts: StatusCounts = { all: aRuns.length, completed: 0, failed: 0, cancelled: 0 };
    aRuns.forEach((aRun) => (sCounts[aRun.status] += 1));
    return sCounts;
};

export interface DayCount extends StatusCounts {
    day: number;
}

export const countDays = (aRuns: readonly DatedRun[], aDays: readonly number[]): DayCount[] =>
    aDays.map((aDay) => ({ day: aDay, ...countStatuses(aRuns.filter((aRun) => aRun.day === aDay)) }));

export const inPeriod = (aRuns: readonly DatedRun[], aPeriod: Period, aDays: readonly number[]): DatedRun[] => {
    if (typeof aPeriod === 'number') return aRuns.filter((aRun) => aRun.day === aPeriod);
    const sFrom = aPeriod === '7d' ? aDays[aDays.length - 7] : aDays[0];
    return aRuns.filter((aRun) => aRun.day >= sFrom);
};

export type SortOrder = 'newest' | 'slowest';

/** The runs arrive newest first; the slowest first otherwise, the newer of two as slow. */
export const sortRuns = (aRuns: readonly DatedRun[], aOrder: SortOrder): readonly DatedRun[] => (aOrder === 'newest' ? aRuns : [...aRuns].sort((a, b) => b.elapsedMs - a.elapsedMs));

/** The SQL as the list shows it, so a search finds what is read there. Quoted text is not kept, so every space may close up. */
export const oneLine = (aSql: string) => aSql.replace(/\s+/g, ' ').trim();

/** The list's time scale: each mark is ten times the one before, up to a minute. */
export const TIME_MARKS = [1, 10, 100, 1000, 10_000] as const;
/** Where a time stands on it, in percent. */
export const timePosition = (aMs: number) => Math.min(100, (Math.log10(Math.max(1, aMs)) / Math.log10(60_000)) * 100);

export const matchRuns = (aRuns: readonly DatedRun[], aStatus: StatusFilter, aSearch: string): DatedRun[] => {
    const sSearch = aSearch.trim().toLowerCase();
    return aRuns.filter(
        (aRun) =>
            (aStatus === 'all' || aRun.status === aStatus) &&
            (!sSearch || [oneLine(aRun.sql), aRun.file, aRun.error].join('\n').toLowerCase().includes(sSearch)),
    );
};

export interface DayGroup {
    day: number;
    runs: DatedRun[];
}

/** Runs newest first, cut into their days. */
export const groupByDay = (aRuns: readonly DatedRun[]): DayGroup[] => {
    const sGroups = new Map<number, DatedRun[]>();
    aRuns.forEach((aRun) => sGroups.set(aRun.day, [...(sGroups.get(aRun.day) ?? []), aRun]));
    return [...sGroups].map(([day, runs]) => ({ day, runs }));
};

export interface RunStep {
    label: string;
    start: number;
    duration: number;
}

/**
 * Where the time went. The record has offsets on one clock; a step is the time between two of them.
 * A run that failed or was cancelled ended inside the first step it did not finish, which is its last.
 * One that completed without a mark (a statement with no result set) has no such step, and that time
 * is the last part. No steps when they were not recorded, as for what the SQL editor records.
 */
export const runSteps = (aRun: QueryRun): RunStep[] => {
    if (aRun.connectedMs === undefined) return [];
    const sSteps: RunStep[] = [];
    let sFrom = 0;
    const add = (label: string, aEnd: number) => {
        const sEnd = Math.max(sFrom, aEnd);
        sSteps.push({ label, start: sFrom, duration: sEnd - sFrom });
        sFrom = sEnd;
    };
    for (const [label, aMark] of [
        ['Connect', aRun.connectedMs],
        ['Prepare', aRun.readyMs],
        ['First row', aRun.firstRowMs],
    ] as const) {
        if (aMark !== undefined) add(label, aMark);
        else if (aRun.status !== 'completed') {
            add(label, aRun.elapsedMs);
            return sSteps;
        }
    }
    add('Remaining', aRun.elapsedMs);
    return sSteps;
};

/** What of the SQL was not saved, in words. */
export const maskedNote = (aRun: QueryRun): string => {
    if (!aRun.sql) return 'The text of this SQL was not saved.';
    if (!aRun.masked) return '';
    const sValues = aRun.sql.split('?').length - 1;
    const sNotes = sValues
        ? [`${sValues === 1 ? '1 value is' : `${sValues} values are`} saved as ?. Fill ${sValues === 1 ? 'it' : 'them'} in after you open it in the editor.`]
        : [];
    // a long statement is cut when it is saved, and the cut marked with an ellipsis
    if (aRun.sql.endsWith('…')) sNotes.push('The end of this long SQL was not saved.');
    else if (!sValues) sNotes.push('Comments are not saved.');
    return sNotes.join(' ');
};

export const formatCount = (aCount: number) => aCount.toLocaleString('en-US');

export const formatDuration = (aMs: number) => (aMs >= 999.5 ? `${(aMs / 1000).toFixed(1)} s` : `${Number(aMs.toFixed(aMs < 10 ? 1 : 0))} ms`);

export const formatSize = (aBytes: number) => {
    if (aBytes < 1000) return `${aBytes} B`;
    return aBytes < 1e6 ? `${(aBytes / 1e3).toFixed(1)} KB` : `${(aBytes / 1e6).toFixed(1)} MB`;
};

export const formatClock = (aTime: number) => new Date(aTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export const formatRows = (aRun: QueryRun) => (aRun.rows === undefined ? '' : `${formatCount(aRun.rows)} ${aRun.rows === 1 ? 'row' : 'rows'}${aRun.partial ? ' (partial)' : ''}`);

export const formatDay = (aDay: number, aDays: readonly number[]) => {
    if (aDay === aDays[aDays.length - 1]) return 'Today';
    if (aDay === aDays[aDays.length - 2]) return 'Yesterday';
    return new Date(aDay).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
