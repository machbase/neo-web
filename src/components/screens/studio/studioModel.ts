import type { TFunction } from 'i18next';
import i18n from '@/i18n';
import type { CatalogRange } from '@/api/repository/catalog';
import {
    baseSourceKey,
    isFileSource,
    isTableSource,
    isTagSource,
    type AlignedRow,
    type DiffMetric,
    type FineDifference,
    type StudioSource,
} from '@/api/repository/studio';
import { autoStep, formatStep, formatValue, GAP_FACTOR, PRESETS, type Period, type Preset, type SeriesPoint } from '../catalog/catalogModel';
import { TAG_COLORS } from '../catalog/seriesOption';
import { stageLabel } from '../stages/stageModel';
import { compareDecimalMagnitude, exactDifferenceText, exactNumberText, formatDecimalText } from './decimal';

// The analysis studio's arithmetic (#1610): what a document of it holds, which period several sources share or span,
// how long an interval is, and what is drawn from the intervals.

export const MAX_SOURCES = 4;
/** By its place among the sources: the data explorer's order. */
export const SOURCE_COLORS = TAG_COLORS;

/** `all` keeps every interval any source has; `drop` keeps common intervals; `keep` keeps the first source's intervals. */
export type Missing = 'all' | 'drop' | 'keep';
/** `auto` groups matching explicit units and splits conflicting explicit units; `single` overlays all; `split` gives each its own chart. */
export type StudioLayout = 'auto' | 'single' | 'split';
export interface StudioPairDiff {
    left: number;
    right: number;
    metric: DiffMetric;
}
export interface StudioBaselineDiff {
    base: number;
    metric: DiffMetric;
}
/** Baseline difference preference (`each - base`). Absent means `base: 0, metric: 'avg'`. */
export type StudioDiff = StudioBaselineDiff;

export interface StudioSetup {
    sources: readonly StudioSource[];
    period: Preset | CatalogRange;
    /** Ms; 0 picks one for the period. */
    interval: number;
    missing: Missing;
    /** Chart grouping preference; absent means 'auto'. */
    layout?: StudioLayout;
    /** Baseline source and metric for difference; absent means base=0, metric='avg'. */
    diff?: StudioDiff;
}

export const emptySetup = (): StudioSetup => ({ sources: [], period: '1h', interval: 0, missing: 'all' });

export const sourceName = (aSource: StudioSource) =>
    isFileSource(aSource) ? aSource.path.slice(aSource.path.lastIndexOf('/') + 1) : isTagSource(aSource) ? aSource.tag : aSource.table;

/** Qualifier distinguishing two different underlying sources that share the same short `sourceName`. */
export const sourceQualifier = (aSource: StudioSource, aAll: readonly StudioSource[]): string => {
    if (isFileSource(aSource)) {
        const sStage = stageLabel(aSource.stage);
        const sSameStage = aAll.some(
            (aOther) => isFileSource(aOther) && aOther.stage === aSource.stage && aOther.path !== aSource.path && sourceName(aOther) === sourceName(aSource),
        );
        return sSameStage ? `${sStage}/${aSource.path}` : sStage;
    }
    if (isTagSource(aSource)) {
        const sSameTable = aAll.some(
            (aOther) => isTagSource(aOther) && aOther.table === aSource.table && (aOther.database !== aSource.database || aOther.user !== aSource.user),
        );
        return sSameTable ? `${aSource.database}.${aSource.user}.${aSource.table}` : aSource.table;
    }
    return `${aSource.database}.${aSource.user}`;
};

/** Source display name disambiguated by place (when different bases share a short name) and value column (when same base uses multiple columns). */
export const sourceLabel = (aSource: StudioSource, aAll: readonly StudioSource[]) => {
    const sBase = sourceName(aSource);
    const sKey = baseSourceKey(aSource);
    const sSameNameOtherBase = aAll.some((aOther) => sourceName(aOther) === sBase && baseSourceKey(aOther) !== sKey);
    const sSameBase = aAll.filter((aOther) => baseSourceKey(aOther) === sKey).length > 1;
    const sSameStageFile =
        sSameNameOtherBase &&
        isFileSource(aSource) &&
        aAll.some((aOther) => isFileSource(aOther) && aOther.stage === aSource.stage && aOther.path !== aSource.path && sourceName(aOther) === sBase);
    const sQualified = sSameNameOtherBase ? (sSameStageFile ? aSource.path : `${sBase} (${sourceQualifier(aSource, aAll)})`) : sBase;
    return sSameBase && aSource.value ? `${sQualified} · ${aSource.value}` : sQualified;
};

/** The table or the stage; another account's stage with its owner. */
export const placeName = (aSource: StudioSource) => (isFileSource(aSource) ? stageLabel(aSource.stage) : aSource.table);

/** `examples table`, `raw stage`. */
export const placeWords = (aSource: StudioSource) =>
    i18n.t(isFileSource(aSource) ? 'workspace.studio.place-stage.label' : 'workspace.studio.place-table.label', { name: placeName(aSource) });

// ---------- the document ----------

const isText = (aValue: unknown): aValue is string => typeof aValue === 'string' && aValue !== '';
const optional = (aName: 'value' | 'time', aValue: unknown) => (isText(aValue) ? { [aName]: aValue } : {});

const readSource = (aValue: any): StudioSource | undefined => {
    if (isText(aValue?.stage) && isText(aValue.path))
        return { stage: aValue.stage, path: aValue.path, ...optional('value', aValue.value), ...optional('time', aValue.time) };
    if (isText(aValue?.database) && isText(aValue.user) && isText(aValue.table)) {
        if (isText(aValue.tag))
            return { database: aValue.database, user: aValue.user, table: aValue.table, tag: aValue.tag, ...optional('value', aValue.value) };
        if (aValue.tag === undefined)
            return {
                database: aValue.database,
                user: aValue.user,
                table: aValue.table,
                ...optional('value', aValue.value),
                ...optional('time', aValue.time),
            };
    }
    return undefined;
};

const normalizeLayout = (aLayout: unknown): StudioLayout | undefined => (aLayout === 'single' || aLayout === 'split' ? aLayout : undefined);

export const normalizeDiff = (aDiff: unknown, aSourceCount: number): StudioDiff | undefined => {
    if (!aDiff || typeof aDiff !== 'object' || aSourceCount < 2) return undefined;
    const sRaw = aDiff as { base?: unknown; left?: unknown; right?: unknown; metric?: unknown };
    const sMetric: DiffMetric = sRaw.metric === 'max' ? 'max' : 'avg';
    if (Number.isInteger(sRaw.base)) {
        const sBase = sRaw.base as number;
        if (sBase < 0 || sBase >= aSourceCount) return undefined;
        return sBase === 0 && sMetric === 'avg' ? undefined : { base: sBase, metric: sMetric };
    }
    // Backward compatibility: older v1 docs stored `{ left, right, metric }` where `right` was the reference source.
    if (Number.isInteger(sRaw.left) && Number.isInteger(sRaw.right)) {
        const sLeft = sRaw.left as number;
        const sRight = sRaw.right as number;
        if (sLeft < 0 || sRight < 0 || sLeft >= aSourceCount || sRight >= aSourceCount || sLeft === sRight) return undefined;
        return sRight === 0 && sMetric === 'avg' ? undefined : { base: sRight, metric: sMetric };
    }
    return undefined;
};

export const effectiveDiff = (aDiff: StudioDiff | undefined, aSourceCount: number): StudioDiff | undefined => {
    if (aSourceCount < 2) return undefined;
    return normalizeDiff(aDiff, aSourceCount) ?? { base: 0, metric: 'avg' };
};

/** The names in one order, so the same analysis is always the same text (v1 backward-compatible). */
export const encodeStudio = ({ sources, period, interval, missing, layout, diff }: StudioSetup): string => {
    const sSources = sources.map(readSource);
    const sLayout = normalizeLayout(layout);
    const sDiff = normalizeDiff(diff, sSources.length);
    return JSON.stringify(
        {
            version: 1,
            sources: sSources,
            period,
            interval,
            missing,
            ...(sLayout ? { layout: sLayout } : {}),
            ...(sDiff ? { diff: sDiff } : {}),
        },
        null,
        2,
    );
};

/** What is wrong with a document's content, by kind: its reader says it in its own language. */
export class StudioError extends Error {
    constructor(readonly kind: 'no-sources' | 'bad-source') {
        super(kind === 'no-sources' ? 'it holds no sources' : 'one of its sources is neither a tag, a table nor a file');
    }
}
export const studioErrorText = (aError: unknown, t: TFunction) => {
    if (aError instanceof StudioError) return t(`workspace.studio.${aError.kind}.error`);
    return aError instanceof Error ? aError.message : String(aError);
};

/** Throws when the content is not an analysis. */
export const decodeStudio = (aContent: string): StudioSetup => {
    const sRead = JSON.parse(aContent);
    if (!Array.isArray(sRead?.sources)) throw new StudioError('no-sources');
    const sSources: (StudioSource | undefined)[] = sRead.sources.map(readSource);
    if (sSources.includes(undefined)) throw new StudioError('bad-source');
    const { period, interval, missing, layout, diff } = sRead;
    const sList = (sSources as StudioSource[]).slice(0, MAX_SOURCES);
    const sIsRange = Array.isArray(period) && period.length === 2 && period.every(Number.isFinite) && period[0] < period[1];
    const sLayout = normalizeLayout(layout);
    const sDiff = normalizeDiff(diff, sList.length);
    return {
        sources: sList,
        period: sIsRange || PRESETS.some(({ value }) => value === period) ? period : '1h',
        interval: Number.isInteger(interval) && interval > 0 ? interval : 0,
        missing: missing === 'drop' || missing === 'keep' || missing === 'all' ? missing : 'all',
        ...(sLayout ? { layout: sLayout } : {}),
        ...(sDiff ? { diff: sDiff } : {}),
    };
};

// ---------- the period ----------

export interface Shared {
    /** What can be looked at: from the first time to the last one that counts; absent when `drop` has no overlap. */
    whole?: CatalogRange;
    /** What is shown of it; absent when the period asked for is outside. */
    range?: CatalogRange;
    /** The source that ends it, by place. */
    endsBy: number;
    /** Shorter than the preset asked for. */
    isCut?: boolean;
}

/**
 * - `all`: spans the union of all filled sources `[min(starts), max(ends)]`, so missing/non-overlapping intervals stay visible.
 * - `drop`: spans the overlap `[max(starts), min(ends)]`.
 * - `keep`: keeps the base (first) source's span for typed/zoomed ranges, and counts presets back from the common end.
 */
export const sharedPeriod = (aRanges: readonly CatalogRange[], aPeriod: Period, aMissing: Missing, aZoom?: CatalogRange): Shared => {
    if (!aRanges.length) return { endsBy: -1 };
    const sPart = aZoom ?? (Array.isArray(aPeriod) ? (aPeriod as CatalogRange) : undefined);

    if (aMissing === 'all') {
        const sStart = Math.min(...aRanges.map(([aFrom]) => aFrom));
        const sEnd = Math.max(...aRanges.map(([, aTo]) => aTo));
        const endsBy = aRanges.findIndex(([, aTo]) => aTo === sEnd);
        const whole: CatalogRange = [sStart, sEnd];
        if (sPart) {
            const range: CatalogRange = [Math.max(sPart[0], whole[0]), Math.min(sPart[1], whole[1])];
            return { whole, range: range[0] <= range[1] ? range : undefined, endsBy };
        }
        const sSpan = PRESETS.find(({ value }) => value === aPeriod)!.span;
        const range: CatalogRange = [Math.max(sEnd - sSpan, sStart), sEnd];
        return { whole, range, endsBy, isCut: sSpan - (range[1] - range[0]) > 60_000 };
    }

    const sEnd = Math.min(...aRanges.map(([, aTo]) => aTo));
    const endsBy = aRanges.findIndex(([, aTo]) => aTo === sEnd);
    const sStart = Math.max(...aRanges.map(([aFrom]) => aFrom));
    if (aMissing === 'keep' && sPart) {
        const whole: CatalogRange = [aRanges[0][0], aRanges[0][1]];
        const range: CatalogRange = [Math.max(sPart[0], whole[0]), Math.min(sPart[1], whole[1])];
        return { whole, range: range[0] <= range[1] ? range : undefined, endsBy: sStart > sEnd ? 0 : endsBy };
    }
    if (sStart > sEnd) {
        if (aMissing === 'keep') {
            const whole: CatalogRange = [aRanges[0][0], aRanges[0][1]];
            const sSpan = PRESETS.find(({ value }) => value === aPeriod)!.span;
            const range: CatalogRange = [Math.max(whole[1] - sSpan, whole[0]), whole[1]];
            return { whole, range, endsBy: 0, isCut: sSpan - (range[1] - range[0]) > 60_000 };
        }
        return { endsBy };
    }
    const sLow = aMissing === 'keep' ? aRanges[0][0] : sStart;
    if (sPart) {
        const whole: CatalogRange = [sLow, sEnd];
        const range: CatalogRange = [Math.max(sPart[0], whole[0]), Math.min(sPart[1], whole[1])];
        return { whole, range: range[0] <= range[1] ? range : undefined, endsBy };
    }
    const sSpan = PRESETS.find(({ value }) => value === aPeriod)!.span;
    const range: CatalogRange = [Math.max(sEnd - sSpan, sLow), sEnd];
    return { whole: [sLow, sEnd], range, endsBy, isCut: sSpan - (range[1] - range[0]) > 60_000 };
};

// ---------- intervals ----------

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const STEPS = [1, 10, 100, SECOND, 10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE, HOUR, 6 * HOUR, DAY];
/** The ones picked by themselves, when they leave enough to draw. */
const ROUND = STEPS.filter((aStep) => aStep !== 10 * SECOND);
/** A point for about every third pixel. */
const MOST_DRAWN = 480;
const LEAST_DRAWN = 30;
/** An hour of seconds, both ends in. */
export const MOST_INTERVALS = 3601;

const countOf = ([aFrom, aTo]: CatalogRange, aStep: number) => (aTo - aFrom) / aStep;

/**
 * The interval of the period: a round one, never shorter than the usual time between two values of the source that has
 * the fewest, since its neighbours would find nothing to be compared with.
 */
export const studioStep = (aRange: CatalogRange, aSpacing: number, aMost = MOST_DRAWN): number => {
    const sLeast = Math.max(countOf(aRange, aMost), aSpacing * 0.9, 1);
    const sRound = ROUND.find((aStep) => aStep >= sLeast);
    if (sRound && (sRound === 1 || countOf(aRange, sRound) >= LEAST_DRAWN)) return sRound;
    return Math.max(1, autoStep('time', [0, sLeast], 1));
};
/** The ones to choose from. */
export const stepChoices = (aRange: CatalogRange) => STEPS.filter((aStep) => countOf(aRange, aStep) >= 2 && countOf(aRange, aStep) <= MOST_INTERVALS);

/** Where intervals are counted from: midnight here, when counting from the epoch would start them at an odd hour. */
export const stepOrigin = (aStep: number, aAt: number): number => {
    const sOffset = -new Date(aAt).getTimezoneOffset() * MINUTE;
    return sOffset % aStep ? new Date(aAt).setHours(0, 0, 0, 0) : 0;
};

const startOf = (aAt: number, aStep: number, aOrigin: number) => aOrigin + Math.floor((aAt - aOrigin) / aStep) * aStep;

export interface Filled {
    range: CatalogRange;
    spacing: number;
}

/** The whole intervals a source fills, up to its end (exclusive). */
export const filledRange = ({ range: [aFirst, aLast], spacing }: Filled, aStep: number, aOrigin: number): CatalogRange => {
    const sMost = spacing ? spacing * 1.1 : Infinity;
    const sFrom = startOf(aFirst, aStep, aOrigin);
    const sTo = startOf(aLast, aStep, aOrigin);
    return [aFirst - sFrom <= sMost ? sFrom : sFrom + aStep, sTo + aStep - aLast <= sMost ? sTo + aStep : sTo];
};

/** The whole intervals of a period that is asked for, up to where the sources go; absent when not one is whole. */
export const wholeIntervals = (
    aFilled: readonly Filled[],
    { period, missing }: Pick<StudioSetup, 'period' | 'missing'>,
    aZoom: CatalogRange | undefined,
    aStep: number,
    aOrigin: number,
): CatalogRange | undefined => {
    if (!aFilled.length) return undefined;
    const sRanges = aFilled.map((aOne) => filledRange(aOne, aStep, aOrigin));
    const sPart = aZoom ?? (Array.isArray(period) ? (period as CatalogRange) : undefined);

    if (missing === 'all') {
        const sHasWhole = sRanges.some(([aFrom, aTo]) => aFrom < aTo);
        if (!sHasWhole) return undefined;
        // Preserve any short source that has no whole interval of its own by spanning its containing bucket(s).
        const sEffective: CatalogRange[] = sRanges.map((aRange, i) =>
            aRange[0] < aRange[1]
                ? aRange
                : [startOf(aFilled[i].range[0], aStep, aOrigin), startOf(aFilled[i].range[1], aStep, aOrigin) + aStep],
        );
        const sMinStart = Math.min(...sEffective.map(([aFrom]) => aFrom));
        const sMaxEnd = Math.max(...sEffective.map(([, aTo]) => aTo));
        const sTo = sPart ? Math.min(sMaxEnd, startOf(sPart[1] + (aStep > SECOND ? SECOND : 0), aStep, aOrigin)) : sMaxEnd;
        const sAsked = sPart ? sPart[0] : sTo - PRESETS.find(({ value }) => value === period)!.span;
        const sFrom = Math.max(sMinStart, -startOf(-sAsked, aStep, -aOrigin));
        return sFrom < sTo ? [sFrom, sTo] : undefined;
    }

    const sHasOverlap = Math.max(...sRanges.map(([aFrom]) => aFrom)) < Math.min(...sRanges.map(([, aTo]) => aTo));
    const sStarts = (missing === 'keep' ? sRanges.slice(0, 1) : sRanges).map(([aFrom]) => aFrom);
    const sEnds = (missing === 'keep' && (sPart || !sHasOverlap) ? sRanges.slice(0, 1) : sRanges).map(([, aTo]) => aTo);
    if (sPart) sEnds.push(startOf(sPart[1] + (aStep > SECOND ? SECOND : 0), aStep, aOrigin));
    const sTo = Math.min(...sEnds);
    const sAsked = sPart ? sPart[0] : sTo - PRESETS.find(({ value }) => value === period)!.span;
    const sFrom = Math.max(...sStarts, -startOf(-sAsked, aStep, -aOrigin));
    return sFrom < sTo ? [sFrom, sTo] : undefined;
};

const UNITS = [
    [DAY, 'day'],
    [HOUR, 'hour'],
    [MINUTE, 'minute'],
    [SECOND, 'second'],
] as const;
/** 1 minute, 30 minutes: an interval by itself. */
export const stepName = (aStep: number) => {
    const [sSize, sWord] = UNITS.find(([aSize]) => aStep % aSize === 0) ?? [1, 'millisecond'];
    return i18n.t(`workspace.studio.interval-${sWord}.label`, { count: aStep / sSize });
};
export const stepWords = (aStep: number, aMetric: DiffMetric = 'avg') =>
    i18n.t(aMetric === 'max' ? 'workspace.studio.max-interval.label' : 'workspace.studio.average.label', { step: formatStep('time', aStep) });

// ---------- what is drawn ----------

const spacingAt = (aRows: readonly { at: number }[]) => {
    const sSteps = aRows.slice(1).map(({ at }, i) => at - aRows[i].at);
    return sSteps.sort((a, b) => a - b)[(sSteps.length - 1) >> 1] ?? 0;
};

/** The points in order, the line broken where intervals are missing. The first one starts at the period's edge, not before it. */
const line = (aPoints: readonly SeriesPoint[], aStep: number, aFrom: number): SeriesPoint[] => {
    const sUsual = Math.max(aStep * 1.5, spacingAt(aPoints) * (GAP_FACTOR / 2));
    return aPoints.flatMap((aPoint, i) => {
        const sPoint = { ...aPoint, at: Math.max(aPoint.at, aFrom) };
        const sBefore = aPoints[i - 1];
        return sBefore && aPoint.at - sBefore.at > sUsual ? [{ at: (sBefore.at + aPoint.at) / 2, value: null }, sPoint] : [sPoint];
    });
};

/** A source's averages, with the least and the most in each interval. */
export const sourcePoints = (aRows: readonly AlignedRow[], aIndex: number, aStep: number, aFrom: number): SeriesPoint[] =>
    line(
        aRows.map(({ at, values }) => {
            const sValue = values[aIndex];
            return sValue ? { at, value: sValue.average, low: sValue.min, high: sValue.max } : { at, value: null };
        }),
        aStep,
        aFrom,
    );

/**
 * Smooths genuine IEEE-754 float64 AVG representation noise (e.g. 22.459999999999997 -> 22.46,
 * 4.0000000000000007e-7 -> 0.0000004) without altering exact high-precision values such as
 * 1234567890123.25, 12345678901234.5, 100000000000001.1, 1.00000000000001, 1/3, DECIMAL strings, or 64-bit integers.
 */
export const cleanDecimalText = (aRaw: string | undefined, aValue: number): string => {
    const sRaw = exactNumberText(aRaw) ?? exactNumberText(aValue) ?? String(aValue);
    const sUnsigned = sRaw.replace(/^[+-]/, '');
    const [sWhole, sFraction = ''] = sUnsigned.split('.');
    if (sWhole.length >= 16 || sFraction.length < 10) return sRaw;
    const sSig = (sWhole + sFraction).replace(/^0+|0+$/g, '');
    // Genuine IEEE-754 float64 AVG tails have 15-17 significant digits and differ from the cleaned value by a few ULPs;
    // high-precision DECIMAL strings (>17 digits, or already rounded to sRounded in JS Number) are left untouched.
    if (sSig.length >= 15 && sSig.length <= 17 && Number.isFinite(aValue) && aValue !== 0) {
        const sClean = exactNumberText(Number(aValue.toPrecision(14)));
        if (sClean !== undefined && sClean.length <= sRaw.length - 4) {
            const sRounded = Number(sClean);
            if (sRounded !== aValue && Math.abs(sRounded - aValue) <= Math.abs(aValue) * 4e-15) return sClean;
        }
    }
    return sRaw;
};

/** Exact numeric difference for the selected pair and metric, using BigInt decimal math to avoid IEEE-754 tails. */
export const differenceTextAt = (aRow: AlignedRow, aDiff: StudioPairDiff = { left: 0, right: 1, metric: 'avg' }): string | undefined => {
    const sLeft = aRow.values[aDiff.left];
    const sRight = aRow.values[aDiff.right];
    if (!sLeft || !sRight) return undefined;
    const sA = aDiff.metric === 'max' ? (exactNumberText(sLeft.rawMax) ?? exactNumberText(sLeft.max)) : cleanDecimalText(sLeft.rawAverage, sLeft.average);
    const sB = aDiff.metric === 'max' ? (exactNumberText(sRight.rawMax) ?? exactNumberText(sRight.max)) : cleanDecimalText(sRight.rawAverage, sRight.average);
    return exactDifferenceText(sA, sB);
};

export const differenceAt = (aRow: AlignedRow, aDiff: StudioPairDiff = { left: 0, right: 1, metric: 'avg' }): number | undefined => {
    const sText = differenceTextAt(aRow, aDiff);
    if (sText !== undefined) return Number(sText);
    const sLeft = aRow.values[aDiff.left];
    const sRight = aRow.values[aDiff.right];
    if (!sLeft || !sRight) return undefined;
    return aDiff.metric === 'max' ? sLeft.max - sRight.max : sLeft.average - sRight.average;
};

/** The chart's differences, and around them the ones of shorter intervals. */
export const differencePoints = (
    aRows: readonly AlignedRow[],
    aFine: readonly FineDifference[],
    aStep: number,
    aFrom: number,
    aDiff: StudioPairDiff = { left: 0, right: 1, metric: 'avg' },
): SeriesPoint[] => {
    let j = 0;
    return line(
        aRows.map((aRow) => {
            const sValue = differenceAt(aRow, aDiff);
            if (sValue === undefined) return { at: aRow.at, value: null };
            let [low, high] = [Infinity, -Infinity];
            while (j < aFine.length && aFine[j][0] < aRow.at) j++;
            for (; j < aFine.length && aFine[j][0] < aRow.at + aStep; j++) {
                low = Math.min(low, aFine[j][1]);
                high = Math.max(high, aFine[j][1]);
            }
            return low <= high ? { at: aRow.at, value: sValue, low, high } : { at: aRow.at, value: sValue };
        }),
        aStep,
        aFrom,
    );
};

/** Where the two are furthest apart, either way, comparing exact decimal magnitudes when raw text is present. */
export const largestOf = (aDifferences: readonly FineDifference[]) =>
    aDifferences.reduce<FineDifference | undefined>(
        (aMost, aOne) => (!aMost || compareDecimalMagnitude(aOne[2] ?? aOne[1], aMost[2] ?? aMost[1]) > 0 ? aOne : aMost),
        undefined,
    );

/** Whether two sources' explicit units conflict (both non-empty and different). Unitless sources never conflict. */
export const hasConflictingUnits = (aLeftUnit?: string, aRightUnit?: string) => !!aLeftUnit && !!aRightUnit && aLeftUnit !== aRightUnit;

/** Shared unit label for a difference only when both sources explicitly declare the exact same unit. */
export const sharedDiffUnit = (aLeftUnit?: string, aRightUnit?: string) => (aLeftUnit && aLeftUnit === aRightUnit ? aLeftUnit : '');

export interface ChartGroup {
    /** Non-empty only when every source in this group shares that explicit unit. */
    unit: string;
    at: number[];
}

/**
 * Groups sources into chart panels by explicit unit, without ever assigning one source's unit label to a unitless
 * source (such as a CSV file or general table).
 */
export const unitGroups = (aUnits: readonly (string | undefined)[]): ChartGroup[] => {
    const sExplicit = new Set(aUnits.filter((aUnit): aUnit is string => !!aUnit));
    if (sExplicit.size <= 1) {
        if (!aUnits.length) return [];
        const sAllSame = sExplicit.size === 1 && aUnits.every((aUnit) => !!aUnit);
        return [{ unit: sAllSame ? [...sExplicit][0] : '', at: aUnits.map((_, i) => i) }];
    }
    const sGroups: ChartGroup[] = [];
    aUnits.forEach((aUnit, at) => {
        const sKey = aUnit ?? '';
        const sGroup = sGroups.find(({ unit }) => unit === sKey);
        if (sGroup) sGroup.at.push(at);
        else sGroups.push({ unit: sKey, at: [at] });
    });
    return sGroups;
};

/** Applies the user's chart layout choice ('auto' | 'single' | 'split') on top of explicit unit groups. */
export const chartGroups = (aUnits: readonly (string | undefined)[], aLayout: StudioLayout = 'auto'): ChartGroup[] => {
    if (!aUnits.length) return [];
    if (aLayout === 'single') {
        const sAllSame = !!aUnits[0] && aUnits.every((aUnit) => aUnit === aUnits[0]);
        return [{ unit: sAllSame ? aUnits[0]! : '', at: aUnits.map((_, i) => i) }];
    }
    if (aLayout === 'split') return aUnits.map((aUnit, at) => ({ unit: aUnit ?? '', at: [at] }));
    return unitGroups(aUnits);
};

/** As many digits after the point as tell the values apart: about three of what they spread over. */
export const digitsFor = (aValues: readonly (number | undefined)[]) => {
    const sKnown = aValues.filter((aValue): aValue is number => aValue !== undefined);
    const sSpread = Math.max(...sKnown) - Math.min(...sKnown) || Math.abs(sKnown[0]) || 1;
    return sKnown.length ? Math.max(0, Math.min(9, 2 - Math.floor(Math.log10(sSpread)))) : 0;
};

/** Digits after the first that is not 0 which a value too small for its place is told with; more of them are the tail of a division. */
const MOST_EXACT = 7;

/** Digits after the point a value is told with where it is read alone (formatValue); a difference has no fewer while it has them. */
const LEAST_EXACT = 2;

/** With its sign; preserves exact decimal text for tiny values (4e-10, -1e-20) and big integers without turning non-zero values into 0. */
export const formatSigned = (aValue: number, aDigits: number, aRaw?: string): string => {
    const sWouldZero = aValue !== 0 && Math.abs(aValue) < 0.5 * 10 ** -aDigits;
    const sClean = aRaw !== undefined ? cleanDecimalText(aRaw, aValue) : undefined;
    const sIsTail = sWouldZero && (sClean ?? exactNumberText(aValue) ?? '').replace(/^[^1-9]*/, '').length > MOST_EXACT;
    if (sIsTail) return formatDecimalText(exactNumberText(Number(aValue.toPrecision(3)))!, true);
    if (sClean !== undefined) {
        const [sWhole, sFraction] = sClean.replace(/^[+-]/, '').split('.');
        const sDigits = Math.max(aDigits, LEAST_EXACT);
        // a whole part this long is not told by a number
        if (!sFraction || sFraction.length <= sDigits || sWouldZero || sWhole.length >= 16) return formatDecimalText(sClean, true);
        return formatSigned(aValue, sDigits);
    }
    if (sWouldZero) {
        const sExact = exactNumberText(aValue);
        if (sExact) return formatDecimalText(sExact, true);
    }
    const sText = Math.abs(aValue).toLocaleString('en-US', { minimumFractionDigits: aDigits, maximumFractionDigits: aDigits });
    if (/^0(?:[.,]0+)?$/.test(sText)) return sText;
    return `${aValue > 0 ? '+' : '−'}${sText}`;
};

/** Formats a cell/stat number while preserving lossless precision for small floats and large integers. */
export const formatExactValue = (aRaw: string | undefined, aValue: number | undefined, aFallback: (aNum?: number) => string) => {
    if (aRaw !== undefined && exactNumberText(aRaw) !== undefined) {
        const sCleaned = aValue !== undefined ? cleanDecimalText(aRaw, aValue) : exactNumberText(aRaw)!;
        const sUnsigned = sCleaned.replace(/^[+-]/, '');
        const [sWhole, sFraction] = sUnsigned.split('.');
        // Preserve full precision for large integers (> 2^53) or small decimals that toFixed/toLocaleString would round to 0
        if (sWhole.length >= 16 || (aValue !== undefined && aValue !== 0 && Math.abs(aValue) < 1e-3 && sFraction)) {
            return formatDecimalText(sCleaned, false);
        }
    }
    return aFallback(aValue);
};

/** All the digits a value has, without the noise of an average. */
export const exactText = (aRaw: string | undefined, aValue: number) =>
    formatExactValue(aRaw, aValue, aRaw === undefined ? formatValue : () => formatDecimalText(cleanDecimalText(aRaw, aValue)));

/** Digits a value that small is told with at a glance. */
const MOST_TOLD = 4;

/** The same to be read at a glance: a value too small for its place without the tail of the division it came from. */
export const formatToldValue = (aRaw: string | undefined, aValue: number | undefined): string => {
    if (aRaw !== undefined && aValue && Math.abs(aValue) < 1e-3 && cleanDecimalText(aRaw, aValue).replace(/^[^1-9]*/, '').length > MOST_TOLD)
        return formatDecimalText(exactNumberText(Number(aValue.toPrecision(3)))!);
    return formatExactValue(aRaw, aValue, formatValue);
};

/** The values of a column with as many digits as each other, and each in full. */
export const alikeText = (aValues: readonly ({ value: number; raw?: string } | undefined)[]): ({ text: string; exact: string } | undefined)[] => {
    const sExacts = aValues.map((aOne) => aOne && exactText(aOne.raw, aOne.value));
    // no more than any of them was written with
    const sWritten = Math.max(0, ...sExacts.map((aText) => aText?.split('.')[1]?.length ?? 0));
    const sDigits = Math.min(sWritten, Math.max(LEAST_EXACT, digitsFor(aValues.map((aOne) => aOne?.value))));
    return aValues.map((aOne, i) => {
        const exact = sExacts[i];
        if (!aOne || exact === undefined) return undefined;
        const { value, raw } = aOne;
        // a whole part this long is not told by a number, and one of so few digits would be 0
        if (Math.abs(value) >= 1e15) return { text: exact, exact };
        if (value && Math.abs(value) < 0.5 * 10 ** -sDigits) return { text: formatToldValue(raw, value), exact };
        const sText = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: sDigits, maximumFractionDigits: sDigits });
        return { text: value < 0 ? `−${sText}` : sText, exact };
    });
};

/** The usual time between two of a source's values, in ms. */
export const spacingOf = ({ count, first, last }: { count: number; first?: number; last?: number }) => (count > 1 ? (last! - first!) / (count - 1) : 0);

export { isTableSource };
