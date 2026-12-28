import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CatalogRange } from '@/api/repository/catalog';
import {
    alignedSql,
    describeSource,
    differenceSql,
    isFileSource,
    isTagSource,
    readAligned,
    readDifferences,
    readSourceStats,
    type AlignDiff,
    type AlignedRow,
    type AlignQuery,
    type FineDifference,
    type SourceInfo,
    type StudioSource,
    type StudioStats,
} from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import { estimateRows, localZone, READ_FREELY } from '../catalog/catalogModel';
import { useRead } from '../catalog/useRead';
import {
    filledRange,
    hasConflictingUnits,
    MOST_INTERVALS,
    sharedPeriod,
    sourceLabel,
    spacingOf,
    stepChoices,
    stepOrigin,
    studioStep,
    wholeIntervals,
    type Shared,
    type StudioDiff,
    type StudioSetup,
} from './studioModel';
import { sourceErrorWords } from './sourceErrorText';

// What the studio's sources hold over the period (#1610). Each source is looked up by itself, so one that is gone
// leaves the others as they are; then the ones that are there are read together with AbortController cancellation.

export interface Described {
    info?: SourceInfo;
    error?: string;
    /** What the server said, where the error is told in other words. */
    reason?: string;
    loading: boolean;
}

interface RawDescribed {
    info?: SourceInfo;
    error?: StatementError;
    loading: boolean;
}

/** `onResolved` hears which columns were taken for a source that did not name them. */
const useDescribed = (aSources: readonly StudioSource[], aOnResolved?: (aSource: StudioSource, aPart: { value: string; time?: string }) => void) => {
    const sKnown = useRef(new Map<string, RawDescribed>());
    const sTurns = useRef(new Map<string, number>());
    const sAborts = useRef(new Map<string, AbortController>());
    const sIsGone = useRef(false);
    const [, draw] = useState(0);
    const sResolved = useRef(aOnResolved);
    sResolved.current = aOnResolved;

    const read = useCallback((aSource: StudioSource) => {
        const sKey = JSON.stringify(aSource);
        const sTurn = (sTurns.current.get(sKey) ?? 0) + 1;
        sTurns.current.set(sKey, sTurn);
        sAborts.current.get(sKey)?.abort();
        const sController = new AbortController();
        sAborts.current.set(sKey, sController);
        const put = (aNext: RawDescribed) => {
            if (sIsGone.current || sTurns.current.get(sKey) !== sTurn) return;
            sKnown.current.set(sKey, aNext);
            draw((aCount) => aCount + 1);
        };
        // what was read before stays until the answer
        put({ info: sKnown.current.get(sKey)?.info, loading: true });
        describeSource(aSource, localZone(), sController.signal).then(
            (info) => {
                if (sIsGone.current || sTurns.current.get(sKey) !== sTurn || sController.signal.aborted) return;
                const sPart = isTagSource(aSource) ? { value: info.value } : { value: info.value, time: info.time };
                const sFull = { ...aSource, ...sPart };
                const sFullKey = JSON.stringify(sFull);
                if (sFullKey !== sKey) {
                    sKnown.current.set(sFullKey, { info, loading: false });
                    sTurns.current.set(sFullKey, (sTurns.current.get(sFullKey) ?? 0) + 1);
                }
                put({ info, loading: false });
                if (sFullKey !== sKey) sResolved.current?.(aSource, sPart);
            },
            // a request cancelled with its session or AbortController has nothing to say
            (aError) => {
                if (sIsGone.current || sTurns.current.get(sKey) !== sTurn || sController.signal.aborted) return;
                put({ error: aError instanceof StatementError ? aError : undefined, loading: false });
            },
        );
    }, []);

    const sKeys = aSources.map((aSource) => JSON.stringify(aSource));
    useEffect(() => {
        const sKeySet = new Set(sKeys);
        sAborts.current.forEach((aController, aKey) => {
            if (!sKeySet.has(aKey)) {
                aController.abort();
                sAborts.current.delete(aKey);
                if (sKnown.current.get(aKey)?.loading) sKnown.current.delete(aKey);
            }
        });
        aSources.forEach((aSource, i) => sKnown.current.has(sKeys[i]) || read(aSource));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sKeys.join(), read]);
    useEffect(() => {
        sIsGone.current = false;
        const sControllers = sAborts.current;
        return () => {
            sIsGone.current = true;
            sControllers.forEach((aController) => aController.abort());
            sControllers.clear();
        };
    }, []);
    return { described: sKeys.map((aKey): RawDescribed => sKnown.current.get(aKey) ?? { loading: true }), read };
};

export interface StudioDiffSeries {
    left: number;
    right: number;
    fine: readonly FineDifference[];
}

export type StudioViewDiff = AlignDiff;

/** What is shown, all of one reading. The lists go by the sources that could be read. */
export interface StudioView {
    sources: readonly { source: StudioSource; info: SourceInfo; at: number }[];
    /** The whole intervals of the period: it ends where the last one does (exclusive). */
    range: CatalogRange;
    /** Actual half-open [from, to) queried for each source in `sources`, for exact raw-row drilldown. */
    queryRanges?: readonly CatalogRange[];
    /** Monotonic identifier of this completed read, so re-querying the same bucket resets raw drilldown. */
    runId?: number;
    /** The interval picked by itself, the one used, and the ones to choose from. */
    auto: number;
    step: number;
    choices: readonly number[];
    rows: AlignedRow[];
    ms: number;
    /** Resolved active diff config indexed into `sources`; undefined when < 2 sources or explicit source unavailable. */
    diff?: StudioViewDiff;
    /** Indices into `sources` excluded from baseline diff due to conflicting explicit units. */
    diffSkipped?: readonly number[];
    /** True when all candidate diff comparisons have conflicting explicit units (e.g. °C vs RPM). */
    diffBlocked?: boolean;
    /** Active diff series (1..3 targets vs. base) with their fine-interval values. */
    difference?: { fine: readonly FineDifference[]; series?: readonly StudioDiffSeries[]; step: number };
    sql: string;
    fineSql?: string;
}

type RawStats = { data?: StudioStats; error?: StatementError };
interface Plan {
    sources: StudioView['sources'];
    range: CatalogRange;
}
interface StatsEntry {
    key: string;
    promise: Promise<RawStats[]>;
    controller: AbortController;
    settled: boolean;
}
const MINUTE = 60_000;

/**
 * Maps the setup's baseline diff setting (indexed into `setup.sources`) to indices into `aSources` (the readable subset).
 * Defaults to `base: 0, metric: 'avg'` when >= 2 sources are readable.
 * When the user explicitly chose a baseline that failed to load, returns undefined instead of silently substituting.
 */
export const mapViewDiff = (aDiff: StudioDiff | undefined, aSources: StudioView['sources']): StudioViewDiff | undefined => {
    if (aSources.length < 2) return undefined;
    if (aDiff) {
        const sBase = aSources.findIndex(({ at }) => at === aDiff.base);
        if (sBase < 0) return undefined;
        return { base: sBase, targets: aSources.map((_, i) => i).filter((i) => i !== sBase), metric: aDiff.metric };
    }
    return { base: 0, targets: aSources.map((_, i) => i).filter((i) => i !== 0), metric: 'avg' };
};

/** Resolves unit compatibility for each target against the baseline source. */
export const resolveViewDiffUnits = (
    aDiff: StudioViewDiff | undefined,
    aSources: StudioView['sources'],
): { diff?: StudioViewDiff; active?: AlignDiff; diffBlocked: boolean; diffSkipped: number[] } => {
    if (!aDiff) return { diff: undefined, active: undefined, diffBlocked: false, diffSkipped: [] };
    const sBaseUnit = aSources[aDiff.base]?.info.unit;
    const sCompatible: number[] = [];
    const sSkipped: number[] = [];
    for (const aTarget of aDiff.targets) {
        if (hasConflictingUnits(aSources[aTarget]?.info.unit, sBaseUnit)) sSkipped.push(aTarget);
        else sCompatible.push(aTarget);
    }
    if (!sCompatible.length) return { diff: undefined, active: undefined, diffBlocked: true, diffSkipped: sSkipped };
    const sActive: AlignDiff = { ...aDiff, targets: sCompatible };
    return { diff: sActive, active: sActive, diffBlocked: false, diffSkipped: sSkipped };
};

const filterFineToRows = (aFine: readonly FineDifference[], aRows: readonly AlignedRow[], aStep: number, aLeft: number, aRight: number): FineDifference[] => {
    if (!aFine.length) return [];
    let j = 0;
    return aFine.filter(([aAt]) => {
        while (j < aRows.length && aRows[j].at + aStep <= aAt) j++;
        const sRow = aRows[j];
        return !!sRow && aAt >= sRow.at && aAt < sRow.at + aStep && !!sRow.values[aLeft] && !!sRow.values[aRight];
    });
};

export const useStudioData = (
    aSetup: StudioSetup,
    aZoom?: CatalogRange,
    aOnResolved?: (aSource: StudioSource, aPart: { value: string; time?: string }) => void,
) => {
    const { t } = useTranslation();
    const { sources, period, interval, missing, diff } = aSetup;
    const { described, read } = useDescribed(sources, aOnResolved);
    const [sAllowed, setAllowed] = useState('');
    const [sRound, setRound] = useState(0);
    const [sCancelledKey, setCancelledKey] = useState<string>();
    const sActiveAbort = useRef<AbortController>();
    const sRunId = useRef(0);

    const isReading = described.some(({ info, error, loading }) => loading && !info && error === undefined);
    const sFound = sources.flatMap((source, at) => {
        const { info } = described[at];
        return info ? [{ source, info, at }] : [];
    });
    // a source with no value in it has no time to share, and does not keep the others from being compared
    const sFilled = sFound.filter(({ info }) => info.range);
    const shared: Shared = sharedPeriod(
        sFilled.map(({ info }) => info.range!),
        period,
        missing,
        aZoom,
    );

    const { range } = shared;
    const sPlan: Plan | undefined = !isReading && range ? { sources: sFilled, range } : undefined;
    // Include each source's setup position `at` so deleting a failed preceding source updates view positions and colors
    const sPlanKey = sPlan && JSON.stringify([sPlan.sources.map(({ info, at }) => [at, info.sql]), range, sRound]);
    const cost = sPlan ? sPlan.sources.reduce((aSum, { info }) => aSum + estimateRows(sPlan.range, info, { rows: 0 }), 0) : 0;
    const sIsFree = cost <= READ_FREELY || sAllowed === sPlanKey;

    const sDiffKey = JSON.stringify(diff ?? null);
    const sReadKey = sPlanKey && sIsFree ? `${sPlanKey} ${interval} ${missing} ${sDiffKey}` : null;
    const cancelled = !!sReadKey && sCancelledKey === sReadKey;

    // Decoupled stats lifetime: changing interval, missing or diff reuses in-flight/completed stats for the same sPlanKey
    const sStatsOf = useRef<StatsEntry>();
    const [sStats, setStats] = useState<{ key: string; stats: RawStats[] }>();
    const readStats = ({ sources: aSources, range: aRange }: Plan, aKey: string) => {
        if (!sStatsOf.current || sStatsOf.current.key !== aKey || sStatsOf.current.controller.signal.aborted) {
            sStatsOf.current?.controller.abort();
            const sController = new AbortController();
            // shared.range has inclusive end ms; convert to half-open [from, to + 1) so boundary rows stay included
            const sBounds: CatalogRange = [aRange[0], aRange[1] + 1];
            const sEntry: StatsEntry = {
                key: aKey,
                controller: sController,
                settled: false,
                promise: Promise.all(
                    aSources.map(({ info }) =>
                        readSourceStats(info.sql, sBounds, sController.signal).then(
                            (data): RawStats => ({ data }),
                            (aError): RawStats => {
                                if (!(aError instanceof StatementError)) throw aError;
                                return { error: aError };
                            },
                        ),
                    ),
                ),
            };
            sEntry.promise.then(
                () => {
                    sEntry.settled = true;
                },
                () => {
                    if (sStatsOf.current === sEntry) sStatsOf.current = undefined;
                },
            );
            sStatsOf.current = sEntry;
        }
        return sStatsOf.current.promise;
    };

    // Abort in-flight stats only when the underlying plan (sources / range / round) changes or unmounts
    useEffect(() => {
        return () => {
            sStatsOf.current?.controller.abort();
            sStatsOf.current = undefined;
        };
    }, [sPlanKey]);

    // Abort previous aligned/difference query whenever read key changes or component unmounts
    useEffect(() => {
        return () => {
            sActiveAbort.current?.abort();
        };
    }, [sReadKey]);

    const view = useRead<StudioView | undefined>(sReadKey && !cancelled ? sReadKey : null, async () => {
        sActiveAbort.current?.abort();
        const sController = new AbortController();
        sActiveAbort.current = sController;
        const { signal } = sController;
        const { range: aRange } = sPlan!;
        const sAll = await readStats(sPlan!, sPlanKey!);
        if (signal.aborted) return undefined;
        setStats({ key: sPlanKey!, stats: sAll });
        const sSources = sPlan!.sources.filter((_, i) => sAll[i].data);
        if (!sSources.length) throw sAll[0].error ?? new StatementError();
        const sSpacing = Math.max(...sAll.map(({ data }) => (data ? spacingOf(data) : 0)));
        const choices = stepChoices(aRange);
        const auto = studioStep(aRange, sSpacing);
        const step = choices.includes(interval) ? interval : auto;
        const sFills = sPlan!.sources.flatMap(({ info }, i) => (sAll[i].data ? [{ range: info.range!, spacing: spacingOf(sAll[i].data!) }] : []));

        const sMappedDiff = mapViewDiff(diff, sSources);
        const { diff: sViewDiff, active: sActiveDiff, diffBlocked: sDiffBlocked, diffSkipped: sDiffSkipped } = resolveViewDiffUnits(sMappedDiff, sSources);

        const queryOf = (aStep: number, aWithin?: CatalogRange): AlignQuery => {
            const origin = stepOrigin(aStep, aRange[0]);
            const sWhole = aWithin ?? wholeIntervals(sFills, aSetup, aZoom, aStep, origin);
            return {
                sources: sSources.map(({ source, info }, i) => {
                    const sOwn = filledRange(sFills[i], aStep, origin);
                    const sClamped: CatalogRange | undefined =
                        sWhole && sOwn[0] < sOwn[1] && sOwn[1] > sWhole[0] && sOwn[0] < sWhole[1]
                            ? [Math.max(sWhole[0], sOwn[0]), Math.min(sWhole[1], sOwn[1])]
                            : sWhole;
                    return { name: sourceLabel(source, sources), sql: info.sql, range: sClamped };
                }),
                // values of less than an interval in all are shown as they are
                range: sWhole ?? [aRange[0], aRange[1] + 1],
                step: aStep,
                origin,
                missing,
                keepsBase: missing === 'keep',
                diff: sActiveDiff ?? null,
            };
        };
        const sQuery = queryOf(step);
        const sFineStep = Math.max(MINUTE, studioStep(aRange, sSpacing, MOST_INTERVALS));
        const sFine = sActiveDiff && sFineStep < step ? queryOf(sFineStep, sQuery.range) : undefined;
        const [{ rows, ms }, sFineLists] = await Promise.all([readAligned(sQuery, signal), sFine ? readDifferences(sFine, signal) : Promise.resolve([])]);
        if (signal.aborted) return undefined;

        let difference: StudioView['difference'];
        if (sActiveDiff) {
            const sDiffStep = sFine ? sFineStep : step;
            const series: StudioDiffSeries[] = sActiveDiff.targets.map((aTarget, i) => ({
                left: aTarget,
                right: sActiveDiff.base,
                fine: filterFineToRows(sFineLists[i] ?? [], rows, step, aTarget, sActiveDiff.base),
            }));
            difference = { fine: series[0]?.fine ?? [], series, step: sDiffStep };
        }
        const runId = ++sRunId.current;
        return {
            sources: sSources,
            range: sQuery.range,
            queryRanges: sQuery.sources.map((aSource) => aSource.range ?? sQuery.range),
            runId,
            auto,
            step,
            choices,
            rows,
            ms,
            diff: sViewDiff,
            diffSkipped: sDiffSkipped.length ? sDiffSkipped : undefined,
            diffBlocked: sDiffBlocked,
            difference,
            sql: alignedSql(sQuery),
            fineSql: sFine && differenceSql(sFine),
        };
    });

    // one that has gone since it was looked up fails the reading of them all: it is told apart by looking again, once
    const sChecked = useRef<string>();
    useEffect(() => {
        if (!sReadKey || view.error === undefined || view.loading || cancelled || sChecked.current === sReadKey) return;
        sChecked.current = sReadKey;
        sources.forEach(read);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view.error, view.loading, sReadKey, cancelled]);

    const cancel = useCallback(() => {
        sActiveAbort.current?.abort();
        if (sStatsOf.current && !sStatsOf.current.settled) {
            sStatsOf.current.controller.abort();
            sStatsOf.current = undefined;
        }
        if (sReadKey) setCancelledKey(sReadKey);
    }, [sReadKey]);

    /** Looks the sources up again: all of them, or the tags/tables alone, whose rows may have grown. */
    const refresh = (aIsLive = false) => {
        setCancelledKey(undefined);
        sources.forEach((aSource) => (aIsLive && isFileSource(aSource)) || read(aSource));
        if (!aIsLive) setRound((aRound) => aRound + 1);
    };

    const sViewBase = !view.loading && sReadKey && !cancelled ? view.data?.sources[0]?.at : undefined;

    return {
        described: described.map((aOne, at): Described & { stats?: StudioStats } => {
            const sPlace = sPlan?.sources.findIndex((aSource) => aSource.at === at) ?? -1;
            const sIsNow = !!sPlanKey && sStats?.key === sPlanKey;
            const sOne = sPlace < 0 ? undefined : sStats?.stats[sPlace];
            const sErrorObj: StatementError | undefined = aOne.error ?? (sIsNow ? sOne?.error : undefined);
            const sWords = sErrorObj && sourceErrorWords(sErrorObj, t, sources[at]);
            // the numbers before stay until the next ones come, as the chart does
            return {
                info: aOne.info,
                loading: aOne.loading,
                stats: sIsNow || (view.loading && sStats?.stats.length === sPlan?.sources.length) ? sOne?.data : undefined,
                error: sWords?.text,
                reason: sWords?.reason,
            };
        }),
        /** Which source the others are held against (the first source actually included in the period/query). */
        base: sViewBase ?? sFilled[0]?.at ?? sFound[0]?.at ?? 0,
        isReading,
        filled: sFilled,
        shared,
        view,
        cancelled,
        cancel,
        /** Rows a reading would go through, when that is more than it does unasked. */
        cost: sIsFree ? undefined : cost,
        allow: () => {
            setCancelledKey(undefined);
            setAllowed(sPlanKey ?? '');
        },
        refresh,
        retry: (aSource: StudioSource) => {
            setCancelledKey(undefined);
            read(aSource);
            setRound((aRound) => aRound + 1);
        },
    };
};
export type StudioData = ReturnType<typeof useStudioData>;
