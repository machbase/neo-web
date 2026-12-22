import { useCallback, useEffect, useRef, useState } from 'react';
import type { CatalogRange } from '@/api/repository/catalog';
import {
    alignedSql,
    describeSource,
    differenceSql,
    isFileSource,
    readAligned,
    readDifference,
    readSourceStats,
    type AlignedRow,
    type AlignQuery,
    type SourceInfo,
    type StudioSource,
    type StudioStats,
} from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import { estimateRows, localZone, READ_FREELY } from '../catalog/catalogModel';
import { useRead } from '../catalog/useRead';
import {
    filledRange,
    MOST_INTERVALS,
    sharedPeriod,
    sourceName,
    spacingOf,
    stepChoices,
    stepOrigin,
    studioStep,
    unitGroups,
    wholeIntervals,
    type Shared,
    type StudioSetup,
} from './studioModel';
import { sourceErrorText } from './sourceErrorText';

// What the studio's sources hold over the period (#1610). Each source is looked up by itself, so one that is gone
// leaves the others as they are; then the ones that are there are read together.

export interface Described {
    info?: SourceInfo;
    error?: string;
    loading: boolean;
}

/** `onResolved` hears which columns were taken for a source that did not name them. */
const useDescribed = (aSources: readonly StudioSource[], aOnResolved?: (aSource: StudioSource, aPart: { value: string; time?: string }) => void) => {
    const sKnown = useRef(new Map<string, Described>());
    const sTurns = useRef(new Map<string, number>());
    const sIsGone = useRef(false);
    const [, draw] = useState(0);
    const sResolved = useRef(aOnResolved);
    sResolved.current = aOnResolved;

    const read = useCallback((aSource: StudioSource) => {
        const sKey = JSON.stringify(aSource);
        const sTurn = (sTurns.current.get(sKey) ?? 0) + 1;
        sTurns.current.set(sKey, sTurn);
        const put = (aNext: Described) => {
            if (sIsGone.current || sTurns.current.get(sKey) !== sTurn) return;
            sKnown.current.set(sKey, aNext);
            draw((aCount) => aCount + 1);
        };
        // what was read before stays until the answer
        put({ info: sKnown.current.get(sKey)?.info, loading: true });
        describeSource(aSource, localZone()).then(
            (info) => {
                const sPart = isFileSource(aSource) ? { value: info.value, time: info.time } : { value: info.value };
                const sFull = { ...aSource, ...sPart };
                sKnown.current.set(JSON.stringify(sFull), { info, loading: false });
                put({ info, loading: false });
                if (!sIsGone.current && JSON.stringify(sFull) !== sKey) sResolved.current?.(aSource, sPart);
            },
            // a request cancelled with its session has nothing to say
            (aError) => put({ error: aError instanceof StatementError ? sourceErrorText(aError) : undefined, loading: false }),
        );
    }, []);

    const sKeys = aSources.map((aSource) => JSON.stringify(aSource));
    useEffect(() => {
        aSources.forEach((aSource, i) => sKnown.current.has(sKeys[i]) || read(aSource));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sKeys.join(), read]);
    useEffect(() => {
        sIsGone.current = false;
        return () => {
            sIsGone.current = true;
        };
    }, []);
    return { described: sKeys.map((aKey): Described => sKnown.current.get(aKey) ?? { loading: true }), read };
};

/** What is shown, all of one reading. The lists go by the sources that could be read. */
export interface StudioView {
    sources: readonly { source: StudioSource; info: SourceInfo; at: number }[];
    /** The whole intervals of the period: it ends where the last one does. */
    range: CatalogRange;
    /** The interval picked by itself, the one used, and the ones to choose from. */
    auto: number;
    step: number;
    choices: readonly number[];
    rows: AlignedRow[];
    ms: number;
    /** The first two apart; absent when their units differ. The shorter intervals only where the chart's are longer. */
    difference?: { fine: [number, number][]; step: number };
    sql: string;
    fineSql?: string;
}

type Stats = { data?: StudioStats; error?: string };
interface Plan {
    sources: StudioView['sources'];
    range: CatalogRange;
}
const MINUTE = 60_000;

export const useStudioData = (
    aSetup: StudioSetup,
    aZoom?: CatalogRange,
    aOnResolved?: (aSource: StudioSource, aPart: { value: string; time?: string }) => void,
) => {
    const { sources, period, interval, missing } = aSetup;
    const { described, read } = useDescribed(sources, aOnResolved);
    const [sAllowed, setAllowed] = useState('');
    const [sRound, setRound] = useState(0);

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
    const sPlanKey = sPlan && JSON.stringify([sPlan.sources.map(({ info }) => info.sql), range, sRound]);
    const cost = sPlan ? sPlan.sources.reduce((aSum, { info }) => aSum + estimateRows(sPlan.range, info, { rows: 0 }), 0) : 0;
    const sIsFree = cost <= READ_FREELY || sAllowed === sPlanKey;

    // another interval is worked out from the same numbers
    const sStatsOf = useRef<{ key: string; stats: Promise<Stats[]> }>();
    const [sStats, setStats] = useState<{ key: string; stats: Stats[] }>();
    const readStats = ({ sources: aSources, range: aRange }: Plan, aKey: string) => {
        if (sStatsOf.current?.key !== aKey)
            sStatsOf.current = {
                key: aKey,
                stats: Promise.all(
                    aSources.map(({ info }) =>
                        readSourceStats(info.sql, aRange).then(
                            (data): Stats => ({ data }),
                            (aError): Stats => {
                                if (!(aError instanceof StatementError)) throw aError;
                                return { error: sourceErrorText(aError) };
                            },
                        ),
                    ),
                ),
            };
        return sStatsOf.current.stats;
    };

    const view = useRead<StudioView | undefined>(sPlanKey && sIsFree ? `${sPlanKey} ${interval} ${missing}` : null, async () => {
        const { range: aRange } = sPlan!;
        const sAll = await readStats(sPlan!, sPlanKey!);
        setStats({ key: sPlanKey!, stats: sAll });
        const sSources = sPlan!.sources.filter((_, i) => sAll[i].data);
        if (!sSources.length) throw new StatementError(sAll[0].error);
        const sSpacing = Math.max(...sAll.map(({ data }) => (data ? spacingOf(data) : 0)));
        const choices = stepChoices(aRange);
        const auto = studioStep(aRange, sSpacing);
        const step = choices.includes(interval) ? interval : auto;
        const sFills = sPlan!.sources.flatMap(({ info }, i) => (sAll[i].data ? [{ range: info.range!, spacing: spacingOf(sAll[i].data!) }] : []));
        const queryOf = (aStep: number, aWithin?: CatalogRange): AlignQuery => {
            const origin = stepOrigin(aStep, aRange[0]);
            const sWhole = aWithin ?? wholeIntervals(sFills, aSetup, aZoom, aStep, origin);
            return {
                sources: sSources.map(({ source, info }, i) => {
                    const sOwn = filledRange(sFills[i], aStep, origin);
                    return { name: sourceName(source), sql: info.sql, range: sWhole && [Math.max(sWhole[0], sOwn[0]), Math.min(sWhole[1], sOwn[1])] };
                }),
                // values of less than an interval in all are shown as they are
                range: sWhole ?? [aRange[0], aRange[1] + 1],
                step: aStep,
                origin,
                keepsBase: missing === 'keep',
            };
        };
        const sQuery = queryOf(step);
        const sIsAlike = sSources.length > 1 && unitGroups(sSources.slice(0, 2).map(({ info }) => info.unit)).length === 1;
        const sFineStep = Math.max(MINUTE, studioStep(aRange, sSpacing, MOST_INTERVALS));
        const sFine = sIsAlike && sFineStep < step ? queryOf(sFineStep, sQuery.range) : undefined;
        const [{ rows, ms }, fine] = await Promise.all([readAligned(sQuery), sFine ? readDifference(sFine) : []]);
        return {
            sources: sSources,
            range: sQuery.range,
            auto,
            step,
            choices,
            rows,
            ms,
            difference: sIsAlike ? { fine, step: sFine ? sFineStep : step } : undefined,
            sql: alignedSql(sQuery),
            fineSql: sFine && differenceSql(sFine),
        };
    });

    // one that has gone since it was looked up fails the reading of them all: it is told apart by looking again, once
    const sChecked = useRef<string>();
    useEffect(() => {
        const sFailed = `${sPlanKey} ${interval} ${missing}`;
        if (!sPlanKey || view.error === undefined || view.loading || sChecked.current === sFailed) return;
        sChecked.current = sFailed;
        sources.forEach(read);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view.error, view.loading, sPlanKey]);

    /** Looks the sources up again: all of them, or the tags alone, whose tables may have grown. */
    const refresh = (aIsTags = false) => {
        sources.forEach((aSource) => (aIsTags && isFileSource(aSource)) || read(aSource));
        if (!aIsTags) setRound((aRound) => aRound + 1);
    };

    return {
        described: described.map((aOne, at) => {
            const sPlace = sPlan?.sources.findIndex((aSource) => aSource.at === at) ?? -1;
            const sIsNow = !!sPlanKey && sStats?.key === sPlanKey;
            const sOne = sPlace < 0 ? undefined : sStats?.stats[sPlace];
            // the numbers before stay until the next ones come, as the chart does
            return {
                ...aOne,
                stats: sIsNow || (view.loading && sStats?.stats.length === sPlan?.sources.length) ? sOne?.data : undefined,
                error: aOne.error ?? (sIsNow ? sOne?.error : undefined),
            };
        }),
        /** Which source the others are held against. */
        base: sFound[0]?.at ?? 0,
        isReading,
        filled: sFilled,
        shared,
        view,
        /** Rows a reading would go through, when that is more than it does unasked. */
        cost: sIsFree ? undefined : cost,
        allow: () => setAllowed(sPlanKey ?? ''),
        refresh,
        retry: (aSource: StudioSource) => {
            read(aSource);
            setRound((aRound) => aRound + 1);
        },
    };
};
export type StudioData = ReturnType<typeof useStudioData>;
