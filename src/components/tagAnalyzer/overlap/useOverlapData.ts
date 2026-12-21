import { useState } from 'react';
import {
    filterChartDataByRange,
    mapFetchResultToChartData,
} from '../chart/chartData';
import { seriesDataApi, type PanelDataFetchResult } from '../api/seriesDataApi';
import { PanelSeriesRequestError } from '../panel/series/panelSeriesRequest';
import { useLatestAsyncRequest } from '../hooks/useLatestAsyncRequest';
import { useStableCallback } from '../hooks/useStableCallback';
import {
    createOverlapChartSeriesGroup,
    type OverlapChartSeriesGroup,
    type OverlapPanelInput,
} from './overlapModel';

export type OverlapSeriesError = NonNullable<PanelDataFetchResult[number]['error']>;

export type OverlapLoadError =
    | { kind: 'request'; error: PanelSeriesRequestError }
    | { kind: 'message'; message: string }
    | { kind: 'default' };

export type UseOverlapDataCallbacks = {
    onSeriesErrors?: (errors: OverlapSeriesError[]) => void;
    onLoadError?: (error: OverlapLoadError) => void;
};

export function useOverlapData(
    initialPanelsInfo: OverlapPanelInput[],
    callbacks?: UseOverlapDataCallbacks,
) {
    const [loadState, setLoadState] = useState<OverlapLoadState>(() => ({
        seriesGroups: initialPanelsInfo.map((panel) =>
            createOverlapChartSeriesGroup(panel, []),
        ),
        isLoading: true,
        loadError: undefined,
    }));
    const [refreshGeneration, setRefreshGeneration] = useState(0);
    const notifySeriesErrors = useStableCallback((errors: OverlapSeriesError[]) => {
        callbacks?.onSeriesErrors?.(errors);
    });
    const notifyLoadError = useStableCallback((error: OverlapLoadError) => {
        callbacks?.onLoadError?.(error);
    });

    useLatestAsyncRequest({
        enabled: true,
        requestKey: JSON.stringify([initialPanelsInfo, refreshGeneration]),
        fetch: (signal) => Promise.all(
            initialPanelsInfo.map((panel) =>
                fetchOverlapPanelData(panel, signal),
            ),
        ),
        onStart: () => {
            setLoadState((current) => ({
                ...current,
                isLoading: true,
                loadError: undefined,
            }));
        },
        onSuccess: (results) => {
            const errors = results.flatMap(({ errors }) => errors);
            if (errors.length > 0) notifySeriesErrors(errors);
            setLoadState((current) => {
                const shifts = new Map(current.seriesGroups.map((group) => [
                    group.panelKey, group.shiftValue,
                ]));
                return {
                    seriesGroups: results.map(({ seriesGroup }) => ({
                        ...seriesGroup,
                        shiftValue: shifts.get(seriesGroup.panelKey) ?? 0,
                    })),
                    isLoading: false,
                    loadError: undefined,
                };
            });
        },
        onError: (error) => {
            const loadError: OverlapLoadError = error instanceof PanelSeriesRequestError
                ? { kind: 'request', error }
                : error instanceof Error && error.message
                    ? { kind: 'message', message: error.message }
                    : typeof error === 'string' && error
                        ? { kind: 'message', message: error }
                        : { kind: 'default' };
            setLoadState((current) => ({
                ...current,
                isLoading: false,
                loadError,
            }));
            notifyLoadError(loadError);
        },
    });

    function shiftPanelRange(panelKey: string, delta: number): void {
        if (!Number.isFinite(delta) || delta === 0) return;

        setLoadState((current) => ({
            ...current,
            seriesGroups: current.seriesGroups.map((group) => {
                if (group.panelKey !== panelKey) return group;

                const shiftValue = group.shiftValue + delta;
                return Number.isFinite(shiftValue)
                    ? { ...group, shiftValue }
                    : group;
            }),
        }));
    }

    return {
        ...loadState,
        shiftPanelRange,
        refreshOverlapData: () => setRefreshGeneration((current) => current + 1),
    };
}

// -------------------- Local --------------------


type OverlapLoadState = {
    seriesGroups: OverlapChartSeriesGroup[];
    isLoading: boolean;
    loadError: OverlapLoadError | undefined;
};

async function fetchOverlapPanelData(
    panel: OverlapPanelInput,
    signal: AbortSignal,
) {
    if ('error' in panel) throw panel.errorKey
        ? new PanelSeriesRequestError(panel.error, panel.errorKey)
        : new Error(panel.error);

    const { query, visibleRange } = panel;
    const fetchResult = await seriesDataApi.fetchSeriesRows(
        query,
        { signal },
    );
    const isRaw = query.kind !== 'calculated';
    const seriesData = mapFetchResultToChartData(
        fetchResult?.filter(({ error }) => !error),
        query.seriesList,
        isRaw,
        false,
    );

    return {
        seriesGroup: createOverlapChartSeriesGroup(
            panel,
            isRaw
                ? filterChartDataByRange(
                      seriesData,
                      visibleRange,
                  )
                : seriesData,
        ),
        errors:
            fetchResult?.flatMap(({ error }) =>
                error ? [error] : [],
            ) ?? [],
    };
}

