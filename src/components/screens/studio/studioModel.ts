import type { TFunction } from 'i18next';
import i18n from '@/i18n';
import type { CatalogRange } from '@/api/repository/catalog';
import { isFileSource, type AlignedRow, type StudioSource } from '@/api/repository/studio';
import { autoStep, formatStep, GAP_FACTOR, PRESETS, type Period, type Preset, type SeriesPoint } from '../catalog/catalogModel';
import { TAG_COLORS } from '../catalog/seriesOption';
import { stageLabel } from '../stages/stageModel';

// The analysis studio's arithmetic (#1610): what a document of it holds, which period several sources share, how long
// an interval is, and what is drawn from the intervals. Words are in the language shown now: what draws them uses
// `useTranslation`, so that they change with it.

export const MAX_SOURCES = 4;
/** By its place among the sources: the data explorer's order. */
export const SOURCE_COLORS = TAG_COLORS;

/** `drop` leaves out a time that not every source has; `keep` stays with the first source's times. */
export type Missing = 'drop' | 'keep';
export interface StudioSetup {
    sources: readonly StudioSource[];
    period: Preset | CatalogRange;
    /** Ms; 0 picks one for the period. */
    interval: number;
    missing: Missing;
}
export const emptySetup = (): StudioSetup => ({ sources: [], period: '1h', interval: 0, missing: 'drop' });

export const sourceName = (aSource: StudioSource) => (isFileSource(aSource) ? aSource.path.slice(aSource.path.lastIndexOf('/') + 1) : aSource.tag);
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
    if (isText(aValue?.database) && isText(aValue.user) && isText(aValue.table) && isText(aValue.tag))
        return { database: aValue.database, user: aValue.user, table: aValue.table, tag: aValue.tag, ...optional('value', aValue.value) };
    return undefined;
};

/** The names in one order, so the same analysis is always the same text. */
export const encodeStudio = ({ sources, period, interval, missing }: StudioSetup): string =>
    JSON.stringify({ version: 1, sources: sources.map(readSource), period, interval, missing }, null, 2);

/** What is wrong with a document's content, by kind: its reader says it in its own language. */
export class StudioError extends Error {
    constructor(readonly kind: 'no-sources' | 'bad-source') {
        super(kind === 'no-sources' ? 'it holds no sources' : 'one of its sources is neither a tag nor a file');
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
    const { period, interval, missing } = sRead;
    const sIsRange = Array.isArray(period) && period.length === 2 && period.every(Number.isFinite) && period[0] < period[1];
    return {
        sources: (sSources as StudioSource[]).slice(0, MAX_SOURCES),
        period: sIsRange || PRESETS.some(({ value }) => value === period) ? period : '1h',
        interval: Number.isInteger(interval) && interval > 0 ? interval : 0,
        missing: missing === 'keep' ? 'keep' : 'drop',
    };
};

// ---------- the period ----------

export interface Shared {
    /** What can be looked at: from the first time to the last one that counts; absent when the sources have no time in common. */
    whole?: CatalogRange;
    /** What is shown of it; absent when the period asked for is outside. */
    range?: CatalogRange;
    /** The source that ends it, by place. */
    endsBy: number;
    /** Shorter than the preset asked for. */
    isCut?: boolean;
}

/**
 * A preset counts back from the last time every source has. With `keep` the first source's own times count, so a
 * typed period or a part of the chart may go on to where that one ends.
 */
export const sharedPeriod = (aRanges: readonly CatalogRange[], aPeriod: Period, aMissing: Missing, aZoom?: CatalogRange): Shared => {
    const sEnd = Math.min(...aRanges.map(([, aTo]) => aTo));
    const endsBy = aRanges.findIndex(([, aTo]) => aTo === sEnd);
    const sStart = Math.max(...aRanges.map(([aFrom]) => aFrom));
    if (!aRanges.length || sStart > sEnd) return { endsBy };
    const sLow = aMissing === 'keep' ? aRanges[0][0] : sStart;
    const sPart = aZoom ?? (Array.isArray(aPeriod) ? (aPeriod as CatalogRange) : undefined);
    if (sPart) {
        const whole: CatalogRange = [sLow, aMissing === 'keep' ? aRanges[0][1] : sEnd];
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
    // the usual time is a little over its true one where values are missing
    const sLeast = Math.max(countOf(aRange, aMost), aSpacing * 0.9, 1);
    const sRound = ROUND.find((aStep) => aStep >= sLeast);
    if (sRound && (sRound === 1 || countOf(aRange, sRound) >= LEAST_DRAWN)) return sRound;
    // not every length divides a day, and an interval is to start at a round time
    return Math.max(1, autoStep('time', [0, sLeast], 1));
};
/** The ones to choose from. */
export const stepChoices = (aRange: CatalogRange) => STEPS.filter((aStep) => countOf(aRange, aStep) >= 2 && countOf(aRange, aStep) <= MOST_INTERVALS);

/** Where intervals are counted from: midnight here, when counting from the epoch would start them at an odd hour. */
export const stepOrigin = (aStep: number, aAt: number): number => {
    const sOffset = -new Date(aAt).getTimezoneOffset() * MINUTE;
    return sOffset % aStep ? new Date(aAt).setHours(0, 0, 0, 0) : 0;
};

/** How far the source's values go, and the usual time between two of them; 0 when that cannot be told. */
export interface Filled {
    range: CatalogRange;
    spacing: number;
}
const startOf = (aAt: number, aStep: number, aOrigin: number) => aOrigin + Math.floor((aAt - aOrigin) / aStep) * aStep;

/**
 * The intervals a source fills. The one its values start in counts when no value is missing before the first, and the one
 * they end in when the next value would be in the next: a few seconds' average is not to stand among whole minutes'.
 */
export const filledRange = ({ range: [aFirst, aLast], spacing }: Filled, aStep: number, aOrigin: number): CatalogRange => {
    // the usual time is not exact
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
    const sRanges = aFilled.map((aOne) => filledRange(aOne, aStep, aOrigin));
    const sPart = aZoom ?? (Array.isArray(period) ? (period as CatalogRange) : undefined);
    const sStarts = (missing === 'keep' ? sRanges.slice(0, 1) : sRanges).map(([aFrom]) => aFrom);
    const sEnds = (missing === 'keep' && sPart ? sRanges.slice(0, 1) : sRanges).map(([, aTo]) => aTo);
    // a period typed up to 10:59:59 has that second in it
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
export const stepWords = (aStep: number) => i18n.t('workspace.studio.average.label', { step: formatStep('time', aStep) });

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

export const differenceAt = ({ values: [a, b] }: AlignedRow) => (a && b ? a.average - b.average : undefined);

/** The chart's differences, and around them the ones of shorter intervals. */
export const differencePoints = (aRows: readonly AlignedRow[], aFine: readonly (readonly [number, number])[], aStep: number, aFrom: number): SeriesPoint[] => {
    let j = 0;
    return line(
        aRows.map((aRow) => {
            const sValue = differenceAt(aRow);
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

/** Where the two are furthest apart, either way. */
export const largestOf = (aDifferences: readonly (readonly [number, number])[]) =>
    aDifferences.reduce<readonly [number, number] | undefined>((aMost, aOne) => (!aMost || Math.abs(aOne[1]) > Math.abs(aMost[1]) ? aOne : aMost), undefined);

/**
 * Sources by their unit, in order. A file says none, and is mostly there to be held against a tag that does: one without
 * a unit stands with the first ones.
 */
export const unitGroups = (aUnits: readonly (string | undefined)[]): { unit: string; at: number[] }[] => {
    const sGroups: { unit: string; at: number[] }[] = [];
    aUnits.forEach((aUnit, at) => {
        const sGroup = aUnit ? sGroups.find(({ unit }) => !unit || unit === aUnit) : sGroups[0];
        if (!sGroup) sGroups.push({ unit: aUnit ?? '', at: [at] });
        else {
            sGroup.unit ||= aUnit ?? '';
            sGroup.at.push(at);
        }
    });
    return sGroups;
};

/** As many digits after the point as tell the values apart: about three of what they spread over. */
export const digitsFor = (aValues: readonly (number | undefined)[]) => {
    const sKnown = aValues.filter((aValue): aValue is number => aValue !== undefined);
    const sSpread = Math.max(...sKnown) - Math.min(...sKnown) || Math.abs(sKnown[0]) || 1;
    return sKnown.length ? Math.max(0, Math.min(9, 2 - Math.floor(Math.log10(sSpread)))) : 0;
};

/** With its sign; a difference is mostly close to nothing, so its digits are told by the others of its chart. */
export const formatSigned = (aValue: number, aDigits: number) =>
    `${aValue > 0 ? '+' : ''}${aValue.toLocaleString('en-US', { minimumFractionDigits: aDigits, maximumFractionDigits: aDigits })}`;

/** The usual time between two of a source's values, in ms. */
export const spacingOf = ({ count, first, last }: { count: number; first?: number; last?: number }) => (count > 1 ? (last! - first!) / (count - 1) : 0);
