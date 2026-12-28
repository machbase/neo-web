import i18n from '@/i18n';
import { getLanguage } from '@/i18n/languages';
import { nameSql } from '../import/newTable';
import { pathOf, type CatalogAxis, type CatalogBin, type CatalogRange, type CatalogSchema, type CatalogStats, type CatalogTable, type CatalogTag } from '@/api/repository/catalog';

export interface TagStats extends CatalogStats {
    tag: string;
    /** The average against the range of the same length just before; absent when that one is empty. */
    change?: number;
}

// The data explorer's arithmetic (#1610): periods, intervals, breaks in a series, and the words for them
// in the language shown now: what draws them uses `useTranslation`, so that they change with it.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const MAX_TAGS = 4;
export type Preset = '1h' | '6h' | '24h' | '7d';
export const PRESETS: readonly { value: Preset; span: number }[] = [
    { value: '1h', span: HOUR },
    { value: '6h', span: 6 * HOUR },
    { value: '24h', span: DAY },
    { value: '7d', span: 7 * DAY },
];
export const presetLabel = (aPreset: Preset) => {
    const value = aPreset.slice(0, -1);
    return aPreset.endsWith('d') ? i18n.t('rollup-duration.d.label', { value }) : i18n.t('rollup-duration.h.label', { value });
};
/** Every row there is: a distance axis has no last hour. */
export type Period = Preset | 'all' | CatalogRange;

/** A preset counts back from the newest row, not from now: a table that stopped still shows its last hour. */
export const periodRange = (aPeriod: Period, aExtent: CatalogRange | undefined): CatalogRange | undefined => {
    if (Array.isArray(aPeriod)) return aPeriod as CatalogRange;
    if (!aExtent || aPeriod === 'all') return aExtent;
    return [aExtent[1] - PRESETS.find(({ value }) => value === aPeriod)!.span, aExtent[1]];
};

export const joinRanges = (aRanges: readonly (CatalogRange | undefined)[]): CatalogRange | undefined => {
    const sKnown = aRanges.filter((aRange): aRange is CatalogRange => !!aRange);
    return sKnown.length ? [Math.min(...sKnown.map(([aFrom]) => aFrom)), Math.max(...sKnown.map(([, aTo]) => aTo))] : undefined;
};

// ---------- intervals ----------

export type Aggregate = 'band' | 'avg' | 'min' | 'max';
export const AGGREGATES: readonly Aggregate[] = ['band', 'avg', 'min', 'max'];
export const INTERVALS: readonly number[] = [0, 15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE, HOUR];
export const DAY_BEFORE = DAY;
export const COMPARES: readonly number[] = [0, DAY_BEFORE, 7 * DAY];
export interface ChartSettings {
    value: string;
    aggregate: Aggregate;
    /** 0 picks one for the range. */
    interval: number;
    /** How far back the dashed lines are; 0 draws none. */
    compare: number;
}

const MOST_BINS = 300;
const STEPS = [
    10,
    20,
    50,
    100,
    200,
    500,
    ...[1, 2, 5, 10, 15, 30].map((s) => s * SECOND),
    ...[1, 2, 5, 10, 15, 30].map((m) => m * MINUTE),
    ...[1, 2, 3, 6, 12].map((h) => h * HOUR),
    DAY,
    2 * DAY,
    7 * DAY,
];

/** The shortest round interval that cuts the range into no more than `aMost`. */
export const autoStep = (aAxis: CatalogAxis['kind'], [aFrom, aTo]: CatalogRange, aMost = MOST_BINS): number => {
    const sLeast = (aTo - aFrom) / aMost;
    if (aAxis === 'distance') {
        if (!(sLeast > 0)) return 1;
        const sPower = 10 ** Math.floor(Math.log10(sLeast));
        // toPrecision: 5 × 0.001 is not 0.005
        return Number(([1, 2, 5, 10].find((aStep) => aStep * sPower >= sLeast * (1 - 1e-9))! * sPower).toPrecision(1));
    }
    return STEPS.find((aStep) => aStep >= sLeast) ?? Math.ceil(sLeast / DAY) * DAY;
};
/** One interval for several tags at once: each is to have a value in every interval, or its line would break where nothing is missing. */
export const sharedStep = (aAxis: CatalogAxis['kind'], aRange: CatalogRange, aTags: readonly (Pick<CatalogTag, 'rows' | 'range'> | undefined)[]): number => {
    const sWidest = Math.max(0, ...aTags.map((aTag) => (aTag?.range && aTag.rows! > 1 ? (aTag.range[1] - aTag.range[0]) / (aTag.rows! - 1) : 0)));
    const sMost = sWidest ? Math.floor((aRange[1] - aRange[0]) / (2 * sWidest)) : MOST_BINS;
    return autoStep(aAxis, aRange, Math.max(1, Math.min(MOST_BINS, sMost)));
};

export const isIntervalUsable = (aInterval: number, [aFrom, aTo]: CatalogRange) =>
    aInterval === 0 || ((aTo - aFrom) / aInterval >= 6 && (aTo - aFrom) / aInterval <= 1500);

// ---------- a series, broken where there is nothing ----------

export interface SeriesPoint {
    at: number;
    /** null where the line is broken. */
    value: number | null;
    low?: number;
    high?: number;
}

const median = (aValues: number[]) => {
    const sSorted = [...aValues].sort((a, b) => a - b);
    return sSorted.length ? sSorted[(sSorted.length - 1) >> 1] : undefined;
};
const steps = (aPlaces: readonly number[]) => aPlaces.slice(1).map((aAt, i) => aAt - aPlaces[i]);

/** Longer than this many of its usual intervals, and values are missing. */
export const GAP_FACTOR = 5;

const breakAt = (aPoints: SeriesPoint[], aIsBroken: (aIndex: number) => boolean): SeriesPoint[] =>
    aPoints.flatMap((aPoint, i) => (i > 0 && aIsBroken(i) ? [{ at: (aPoints[i - 1].at + aPoint.at) / 2, value: null }, aPoint] : [aPoint]));

export const pointSeries = (aPoints: readonly (readonly [number, number])[]): SeriesPoint[] => {
    const sSteps = steps(aPoints.map(([aAt]) => aAt));
    const sTypical = median(sSteps);
    return breakAt(
        aPoints.map(([at, value]) => ({ at, value })),
        (i) => sSteps[i - 1] > GAP_FACTOR * sTypical!,
    );
};

/** The usual time between two rows, told from the intervals: from inside those holding several, or else from one to the next. */
const typicalOf = (aBins: readonly CatalogBin[]) => {
    const sFull = aBins.filter(({ count }) => count > 1);
    return sFull.length * 2 >= aBins.length
        ? median(sFull.map(({ first, last, count }) => (last - first) / (count - 1)))
        : median(steps(aBins.map(({ first }) => first)));
};

export const binSeries = (aBins: readonly CatalogBin[], aStep: number, aAggregate: Aggregate, aFrom: number): SeriesPoint[] => {
    const sTypical = typicalOf(aBins) ?? 0;
    return breakAt(
        aBins.map(({ at, average, min, max }) => ({
            // the first interval starts at the range's edge, not before it
            at: Math.max(at, aFrom),
            value: aAggregate === 'min' ? min : aAggregate === 'max' ? max : average,
            ...(aAggregate === 'band' ? { low: min, high: max } : {}),
        })),
        // an interval with no row in it, unless rows are that far apart anyway
        (i) => aBins[i].at - aBins[i - 1].at > 1.5 * aStep && aBins[i].first - aBins[i - 1].last > GAP_FACTOR * sTypical,
    );
};

// ---------- the vertical axis ----------

/** The values shown and 8% more on each side. */
export const valueAxis = (aLow: number, aHigh: number): { min: number; max: number } => {
    const sSpan = aHigh - aLow || Math.abs(aHigh) || 1;
    return { min: aLow - sSpan * 0.08, max: aHigh + sSpan * 0.08 };
};

// ---------- the time between rows, and where rows are missing ----------

export interface Spacing {
    typical?: number;
    longest?: number;
    gaps: { from: number; to: number }[];
    /** Read in intervals of this size: a shorter gap inside one of them is not seen. */
    coarse?: number;
}

/** The period's ends, each only where the tag is known to go on past it: no row up to there is a gap as well. */
export interface PeriodEnds {
    from?: number;
    to?: number;
    /** Rows this near `to` may still be on their way. */
    late?: number;
}

const spacing = (
    aRuns: readonly Pick<CatalogBin, 'first' | 'last'>[],
    typical: number | undefined,
    { from, to, late = 0 }: PeriodEnds,
    coarse?: number,
): Spacing => {
    const isGap = (aPair: { from: number; to: number }) => !!typical && aPair.to - aPair.from > GAP_FACTOR * typical;
    const sPairs = aRuns.slice(1).map(({ first }, i) => ({ from: aRuns[i].last, to: first }));
    const sFirst = aRuns[0]?.first;
    const sLast = aRuns[aRuns.length - 1]?.last;
    // one too short for a gap says nothing of the time between two rows
    const sEnds = [
        ...(from === undefined ? [] : [{ from, to: sFirst }]),
        ...(to === undefined || to - sLast <= late ? [] : [{ from: sLast, to }]),
    ].filter(isGap);
    const sAll = [...sPairs, ...sEnds];
    return {
        typical,
        longest: sAll.length ? sAll.reduce((aMost, aPair) => Math.max(aMost, aPair.to - aPair.from), typical ?? 0) : undefined,
        gaps: sAll.filter(isGap),
        coarse,
    };
};

export const spacingOfPlaces = (aPlaces: readonly number[], aEnds: PeriodEnds = {}): Spacing =>
    spacing(
        aPlaces.map((aAt) => ({ first: aAt, last: aAt })),
        median(steps(aPlaces)),
        aEnds,
    );

/** For too many rows to receive one by one: between intervals it is exact, since each knows its first and last row. */
export const spacingOfBins = (aBins: readonly CatalogBin[], aStep: number, aEnds: PeriodEnds = {}): Spacing => spacing(aBins, typicalOf(aBins), aEnds, aStep);

// ---------- what a read costs ----------

/** Rows a chart may read without being asked to: about a second's work for the server. */
export const READ_FREELY = 5_000_000;

/** Rows a tag has in the range, if they are spread evenly; without the tag's own numbers, the whole table's, which is never fewer. */
export const estimateRows = (
    aRange: CatalogRange,
    aTag: Pick<CatalogTag, 'rows' | 'range'> | undefined,
    aTable: { rows: number; range?: CatalogRange },
): number => {
    const { rows, range } = aTag?.rows !== undefined && aTag.range ? { rows: aTag.rows, range: aTag.range } : aTable;
    if (!rows || !range) return 0;
    const sSpan = range[1] - range[0];
    const sShared = Math.min(aRange[1], range[1]) - Math.max(aRange[0], range[0]);
    return sSpan > 0 ? Math.round(rows * Math.max(0, Math.min(1, sShared / sSpan))) : rows;
};

// ---------- words ----------

export { formatCount } from '../history/historyModel';

/** A value in as many digits as its size needs: 2.30, 0.0021, 12,480. */
export const formatValue = (aValue: unknown): string => {
    if (aValue === null || aValue === undefined || aValue === '') return '–';
    if (typeof aValue !== 'number') return typeof aValue === 'object' ? JSON.stringify(aValue) : String(aValue);
    const sSize = Math.abs(aValue);
    if (sSize !== 0 && (sSize < 0.001 || sSize >= 1e12)) return aValue.toExponential(2);
    const sDigits = Number.isInteger(aValue) ? 0 : sSize >= 1000 ? 1 : sSize >= 1 ? 2 : 4;
    return aValue.toLocaleString('en-US', { minimumFractionDigits: sDigits, maximumFractionDigits: sDigits });
};

const two = (aNumber: number) => String(aNumber).padStart(2, '0');
const dayOf = (aTime: number) => new Date(aTime).setHours(0, 0, 0, 0);

/** Dec 22; the year too when it is not this one. */
export const formatDate = (aTime: number) => {
    const sDate = new Date(aTime);
    return sDate.toLocaleDateString(getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US', {
        month: 'short',
        day: 'numeric',
        ...(sDate.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
    });
};
export const formatClock = (aTime: number, aSeconds = false) => {
    const sDate = new Date(aTime);
    return `${two(sDate.getHours())}:${two(sDate.getMinutes())}${aSeconds ? `:${two(sDate.getSeconds())}` : ''}`;
};
export const formatDateTime = (aTime: number) => {
    const sDate = new Date(aTime);
    return `${sDate.getFullYear()}-${two(sDate.getMonth() + 1)}-${two(sDate.getDate())} ${formatClock(aTime, true)}`;
};
/** 2 ms, 15 seconds, 2 min 42 s, 3 days. */
export const formatDuration = (aMs: number): string => {
    if (aMs < SECOND) return i18n.t('workspace.format.milliseconds.label', { value: Number(aMs.toPrecision(3)) });
    const sSeconds = Math.round(aMs / 100) / 10;
    if (sSeconds < 60) return i18n.t('workspace.format.seconds.label', { value: sSeconds });
    const sParts = [
        [Math.floor(aMs / DAY), 'workspace.format.days.label'],
        [Math.floor(aMs / HOUR) % 24, 'workspace.format.hours.label'],
        [Math.floor(aMs / MINUTE) % 60, 'workspace.format.minutes.label'],
        [Math.floor(aMs / SECOND) % 60, 'workspace.format.seconds.label'],
    ] as const;
    const sAt = sParts.findIndex(([aCount]) => aCount > 0);
    return sParts
        .slice(sAt, sAt + 2)
        .filter(([aCount]) => aCount > 0)
        .map(([value, aUnit]) => i18n.t(aUnit, { value }))
        .join(' ');
};
/** An interval in front of a noun: 15-second. */
export const formatStep = (aAxis: CatalogAxis['kind'], aStep: number): string => {
    if (aAxis === 'distance') return i18n.t('workspace.format.step-wide.label', { value: formatPlace(aAxis, aStep) });
    const [sSize, sUnit] = (
        [
            [DAY, 'workspace.format.step-days.label'],
            [HOUR, 'workspace.format.step-hours.label'],
            [MINUTE, 'workspace.format.step-minutes.label'],
            [SECOND, 'workspace.format.step-seconds.label'],
        ] as const
    ).find(([aSize]) => aStep % aSize === 0) ?? [1, 'workspace.format.step-milliseconds.label'];
    return i18n.t(sUnit, { value: aStep / sSize });
};

/** now, 12 s ago, 5 min ago, today 14:20, Dec 17 09:30. */
export const formatAgo = (aTime: number, aNow: number): string => {
    const sAgo = aNow - aTime;
    // a sensor's clock may run ahead of this one
    if (sAgo < 2 * SECOND && sAgo > -MINUTE) return i18n.t('workspace.format.now.label');
    if (sAgo > 0 && sAgo < MINUTE) return i18n.t('workspace.format.seconds-ago.label', { value: Math.floor(sAgo / SECOND) });
    if (sAgo > 0 && sAgo < HOUR) return i18n.t('workspace.format.minutes-ago.label', { value: Math.floor(sAgo / MINUTE) });
    const time = formatClock(aTime);
    return dayOf(aTime) === dayOf(aNow) ? i18n.t('workspace.format.today-at.label', { time }) : `${formatDate(aTime)} ${time}`;
};

/** An axis value where it stands alone. */
export const formatPlace = (aAxis: CatalogAxis['kind'], aAt: number) =>
    aAxis === 'time' ? formatDateTime(aAt) : aAt.toLocaleString('en-US', { maximumFractionDigits: 4 });

const fromTo = (from: string, to: string) => i18n.t('workspace.format.range.label', { from, to });
/** Both ends in full. */
export const spokenRange = (aAxis: CatalogAxis['kind'], [aFrom, aTo]: CatalogRange) => fromTo(formatPlace(aAxis, aFrom), formatPlace(aAxis, aTo));
export const valueRange = (aFrom: unknown, aTo: unknown) => fromTo(formatValue(aFrom), formatValue(aTo));

/** Below this a range is told to the second, and to the minute from here on. */
const TOLD_IN_SECONDS = 10 * MINUTE;
export const formatRange = (aAxis: CatalogAxis['kind'], [aFrom, aTo]: CatalogRange): string => {
    if (aAxis === 'distance') return spokenRange(aAxis, [aFrom, aTo]);
    const sSeconds = aTo - aFrom < TOLD_IN_SECONDS;
    const sSame = dayOf(aFrom) === dayOf(aTo);
    const sDay = sSame && dayOf(aFrom) === dayOf(Date.now()) ? '' : `${formatDate(aFrom)} `;
    return fromTo(`${sDay}${formatClock(aFrom, sSeconds)}`, `${sSame ? '' : `${formatDate(aTo)} `}${formatClock(aTo, sSeconds)}`);
};
/** How long a range is, beside `formatRange`: from the one time to the other as they are told there. */
export const formatRangeLength = ([aFrom, aTo]: CatalogRange): string => {
    if (aTo - aFrom < MINUTE) return formatDuration(aTo - aFrom);
    const sTold = aTo - aFrom < TOLD_IN_SECONDS ? SECOND : MINUTE;
    return formatDuration((Math.floor(aTo / sTold) - Math.floor(aFrom / sTold)) * sTold);
};

const BYTES = ['', 'KB', 'MB', 'GB', 'TB'];
export const formatBytes = (aBytes: number): [string, string] => {
    const sAt = aBytes > 0 ? Math.min(BYTES.length - 1, Math.floor(Math.log(aBytes) / Math.log(1024))) : 0;
    const sSize = aBytes / 1024 ** sAt;
    return [sSize.toLocaleString('en-US', { maximumFractionDigits: sSize < 100 && sAt ? 1 : 0 }), BYTES[sAt] || i18n.t('workspace.format.bytes.label')];
};

/** A DATETIME cell as it is shown. The server sends nanoseconds, which this language holds to about a microsecond. */
export const formatNanos = (aCell: unknown): string => {
    const sMicros = Math.floor(Number(aCell) / 1000);
    const sFraction = String(sMicros % 1_000_000).padStart(6, '0');
    return `${formatDateTime(sMicros / 1000)}.${sFraction.endsWith('000') ? sFraction.slice(0, 3) : sFraction}`;
};

/** The zone every time on this screen is shown in. */
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The `value` of a datetime-local input, in this browser's zone, and back. */
export const toTimeInput = (aTime: number) => formatDateTime(aTime).replace(' ', 'T');
export const fromTimeInput = (aText: string) => (aText ? new Date(aText).getTime() : NaN);

// ---------- DDL ----------

const DDL_ROLES: Readonly<Record<string, string>> = {
    'tag name': ' PRIMARY KEY',
    PK: ' PRIMARY KEY',
    'base time': ' BASETIME',
    'base distance': ' BASEDISTANCE',
    summarized: ' SUMMARIZED',
    'meta (lsl)': ' LOWER LIMIT',
    'meta (usl)': ' UPPER LIMIT',
};
/** What CREATE INDEX calls a kind, where the server names it otherwise: a word it does not know makes an ordinary index, without an error. */
const DDL_INDEX_TYPES: Readonly<Record<string, string>> = { KEYWORD_LSM: 'KEYWORD' };

/** The statements that make a table with these columns and indexes: the server has none to give. */
export const tableDdl = (aTable: CatalogTable, { columns, indexes }: Pick<CatalogSchema, 'columns' | 'indexes'>): string => {
    const list = (aColumns: CatalogSchema['columns']) =>
        aColumns.map((aColumn) => `    ${nameSql(aColumn.name)} ${aColumn.type}${DDL_ROLES[aColumn.role] ?? ''}`).join(',\n');
    const sOwn = columns.filter((aColumn) => !aColumn.name.startsWith('_'));
    const sMeta = sOwn.filter(({ meta }) => meta);
    const sPath = pathOf(aTable);
    return [
        `CREATE ${aTable.kind} TABLE ${sPath} (\n${list(sOwn.filter(({ meta }) => !meta))}\n)${sMeta.length ? `\nMETADATA (\n${list(sMeta)}\n)` : ''};`,
        ...indexes
            .filter((aIndex) => !aIndex.name.startsWith('_') && !aIndex.name.startsWith('$'))
            .map(({ name, kind, columns: aColumns }) => {
                const sType = DDL_INDEX_TYPES[kind] ?? kind;
                return `CREATE INDEX ${nameSql(name)} ON ${sPath} (${aColumns.map(nameSql).join(', ')})${sType ? ` INDEX_TYPE ${sType}` : ''};`;
            }),
    ].join('\n\n');
};
