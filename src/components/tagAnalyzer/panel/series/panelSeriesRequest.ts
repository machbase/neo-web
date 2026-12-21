import type { TFunction } from 'i18next';
import type { ResolvedRangeState } from '../rangeControl/rangeControlModel';
import type {
    SeriesRowsQuery,
} from '../../api/seriesDataApi';
import {
    calculateInterval,
    getIntervalMs,
    resolveNumericIntervalValue,
    type IntervalOption,
    type TimeUnit,
} from '../../rangeExpression/intervalResolver';
import {
    createRangeFromCenterAndWidth,
    fitRangeWithinBounds,
    getRangeCenter,
    getRangeWidth,
    isRangeWithin,
} from '../../rangeExpression/rangeArithmetic';
import type {
    AxisRange,
} from '../../rangeExpression/rangeModel';
import {
    getSeriesListAxisKind,
    PanelSeriesCalculationMode,
} from '../../seriesModel';
import type { RollupTableMap } from '../../api/rollupMetadata';
import type { PanelInfo } from '../panelModel';

export type PanelSeriesRequestErrorKey = 'range' | 'width' | 'axis' | 'sample-count' | 'pixel-density';

export class PanelSeriesRequestError extends Error {
    constructor(message: string, readonly key: PanelSeriesRequestErrorKey) {
        super(message);
    }
}

export function localizePanelSeriesRequestError(error: unknown, t: TFunction, fallback: string): string {
    if (error instanceof PanelSeriesRequestError) {
        switch (error.key) {
            case 'range': return t('panel-request-error.range.error');
            case 'width': return t('panel-request-error.width.error');
            case 'axis': return t('panel-request-error.axis.error');
            case 'sample-count': return t('panel-request-error.sample-count.error');
            case 'pixel-density': return t('panel-request-error.pixel-density.error');
        }
    }
    return error instanceof Error && error.message ? error.message : fallback;
}

export type PanelQueryResolution =
    | { kind: 'raw' }
    | { kind: 'time'; interval: IntervalOption }
    | { kind: 'numeric'; bucketWidth: number };

export type PanelSeriesDataRequest = {
    familyKey: string;
    key: string;
    pixelWidth: number;
    visibleRange: AxisRange;
    fetchQuery: SeriesRowsQuery;
    resolution: PanelQueryResolution;
};

export function buildPanelSeriesQuery(
    target: 'main' | 'navigator',
    panelInfo: Pick<PanelInfo, 'query' | 'mode' | 'display'>,
    range: AxisRange,
    chartWidth: number,
    rollupTables: RollupTableMap,
): SeriesRowsQuery {
    if (
        !Number.isFinite(range.start) ||
        !Number.isFinite(range.end) ||
        range.start >= range.end
    ) {
        throw new PanelSeriesRequestError('Panel data requests require a valid range.', 'range');
    }
    if (!Number.isFinite(chartWidth) || chartWidth <= 0) {
        throw new PanelSeriesRequestError('Panel data requests require a positive chart width.', 'width');
    }

    const seriesList =
        panelInfo.mode.isRaw &&
        target === 'navigator' &&
        !panelInfo.display.rawNavigatorSampling.enabled
            ? panelInfo.query.tagSet.map((series) => ({
                  ...series,
                  calculationMode: PanelSeriesCalculationMode.Average,
              }))
            : panelInfo.query.tagSet;
    const axisKind = getSeriesListAxisKind(seriesList);
    if (axisKind === undefined) {
        throw new PanelSeriesRequestError(
            'Panel data requests require compatible series with one x-axis kind.', 'axis',
        );
    }

    if (
        panelInfo.mode.isRaw &&
        (
            target === 'main' ||
            panelInfo.display.rawNavigatorSampling.enabled
        )
    ) {
        const sampling = target === 'main'
            ? panelInfo.display.mainChartSampling
            : panelInfo.display.rawNavigatorSampling;
        if (!sampling.enabled) {
            return {
                kind: 'raw',
                seriesList,
                range,
                useOrderBy: panelInfo.mode.isOrderBy,
            };
        }

        const sampleCount = sampling.sampleCount;
        if (
            sampleCount === undefined ||
            !Number.isFinite(sampleCount) ||
            sampleCount <= 0
        ) {
            throw new PanelSeriesRequestError(
                'Raw panel sampling requires a positive sample count.', 'sample-count',
            );
        }

        return {
            kind: 'sampled-raw',
            seriesList,
            range,
            sampleCount,
            useOrderBy: panelInfo.mode.isOrderBy,
        };
    }

    const pixelsPerTick = (target === 'main'
        ? panelInfo.display.pixelsPerTick.calculated
        : panelInfo.display.pixelsPerTick.calculatedNavigator) ?? DEFAULT_CALCULATED_PIXELS_PER_TICK;
    if (!Number.isFinite(pixelsPerTick) || pixelsPerTick <= 0) {
        throw new PanelSeriesRequestError(
            'Calculated panel data requires a positive pixel density.', 'pixel-density',
        );
    }

    const rowLimit = Math.max(1, Math.floor(chartWidth / pixelsPerTick));
    return {
        kind: 'calculated',
        seriesList,
        range,
        interval: resolveCalculatedInterval(
            panelInfo.query.intervalType,
            range,
            chartWidth,
            pixelsPerTick,
        ),
        rowLimit,
        rollupTables,
        numericBucketWidth: axisKind === 'numeric'
            ? resolveNumericIntervalValue(range.end - range.start, rowLimit)
            : undefined,
    };
}

export function resolvePanelSeriesRequest({
    target,
    panelInfo,
    rangeState,
    visibleRange,
    chartWidth,
    rollupTables,
    refreshVersion,
}: ResolvePanelSeriesRequestParams): PanelSeriesDataRequest {
    let fetchQuery = buildPanelSeriesQuery(
        target,
        panelInfo,
        target === 'navigator'
            ? createPaddedRange(
                  visibleRange,
                  rangeState.fullRange,
                  NAVIGATOR_PREFETCH_RATIO,
              )
            : visibleRange,
        chartWidth,
        rollupTables,
    );
    if (target === 'main' && fetchQuery.kind === 'calculated') {
        const rowLimit = Math.max(
            MAIN_CALCULATED_ROW_LIMIT,
            fetchQuery.rowLimit,
        );
        const desiredRange = fetchQuery.numericBucketWidth === undefined
            ? fitRangeWithinBounds(
                  rangeState.range.navigatorRange,
                  rangeState.fullRange,
              )
            : createPaddedRange(visibleRange, rangeState.fullRange, 1);
        fetchQuery = {
            ...fetchQuery,
            range: resolveCalculatedMainFetchRange(
                visibleRange,
                desiredRange,
                fetchQuery.numericBucketWidth ??
                    getIntervalMs(
                        fetchQuery.interval.IntervalType,
                        fetchQuery.interval.IntervalValue,
                    ),
                rowLimit,
            ),
            rowLimit,
        };
    }
    if (
        fetchQuery.kind === 'calculated' &&
        fetchQuery.numericBucketWidth !== undefined
    ) {
        fetchQuery = {
            ...fetchQuery,
            range: {
                ...fetchQuery.range,
                start:
                    Math.floor(
                        fetchQuery.range.start /
                            fetchQuery.numericBucketWidth,
                    ) * fetchQuery.numericBucketWidth,
            },
        };
    }

    const resolution: PanelQueryResolution =
        fetchQuery.kind !== 'calculated'
            ? { kind: 'raw' }
            : fetchQuery.numericBucketWidth !== undefined
              ? {
                    kind: 'numeric',
                    bucketWidth: fetchQuery.numericBucketWidth,
                }
              : { kind: 'time', interval: fetchQuery.interval };
    const { familyKey, exactKey } = createSeriesRowsQueryKeys(fetchQuery);

    return {
        familyKey: JSON.stringify([refreshVersion, familyKey, resolution]),
        key: JSON.stringify([refreshVersion, exactKey]),
        pixelWidth: chartWidth,
        visibleRange,
        fetchQuery,
        resolution,
    };
}

export function createSeriesRowsQueryKeys(
    query: SeriesRowsQuery,
): { familyKey: string; exactKey: string } {
    const includeCalculation = query.kind === 'calculated';
    const seriesKey = query.seriesList.map((series) => ({
        key: series.key,
        table: series.table,
        sourceTagName: series.sourceTagName,
        sourceColumns: series.sourceColumns,
        ...(includeCalculation
            ? {
                  calculationMode: series.calculationMode,
                  useRollupTable: series.useRollupTable,
              }
            : {}),
    }));
    const familyOptions = query.kind === 'calculated'
        ? { rollupTables: query.rollupTables }
        : {
              ...(query.kind === 'sampled-raw' && { sampleCount: query.sampleCount }),
              useOrderBy: query.useOrderBy,
          };
    const resolutionOptions = query.kind === 'calculated'
        ? {
              interval: query.interval,
              rowLimit: query.rowLimit,
              numericBucketWidth: query.numericBucketWidth,
          }
        : undefined;
    const familyKey = JSON.stringify([
        query.kind,
        seriesKey,
        familyOptions,
    ]);

    return {
        familyKey,
        exactKey: JSON.stringify([
            familyKey,
            query.range,
            resolutionOptions,
        ]),
    };
}

// -------------------- Local --------------------

const DEFAULT_CALCULATED_PIXELS_PER_TICK = 3;
const MAIN_CALCULATED_ROW_LIMIT = 10_000;
const NAVIGATOR_PREFETCH_RATIO = 0.5;

type ResolvePanelSeriesRequestParams = {
    target: 'main' | 'navigator';
    panelInfo: Pick<PanelInfo, 'query' | 'mode' | 'display'>;
    rangeState: ResolvedRangeState;
    visibleRange: AxisRange;
    chartWidth: number;
    rollupTables: RollupTableMap;
    refreshVersion: number;
};

function resolveCalculatedInterval(
    intervalType: TimeUnit | undefined,
    range: AxisRange,
    chartWidth: number,
    pixelsPerTick: number,
): IntervalOption {
    const automaticInterval = calculateInterval(
        range.start,
        range.end,
        chartWidth,
        pixelsPerTick,
    );
    if (intervalType === undefined) return automaticInterval;

    const configuredUnitMs = getIntervalMs(intervalType, 1);
    const automaticIntervalMs = getIntervalMs(
        automaticInterval.IntervalType,
        automaticInterval.IntervalValue,
    );
    if (configuredUnitMs <= 0 || automaticIntervalMs <= 0) {
        return automaticInterval;
    }

    return {
        IntervalType: intervalType,
        IntervalValue: Math.max(
            1,
            Math.ceil(automaticIntervalMs / configuredUnitMs),
        ),
    };
}

function createPaddedRange(
    visibleRange: AxisRange,
    fullRange: AxisRange,
    paddingRatio: number,
): AxisRange {
    return fitRangeWithinBounds(
        createRangeFromCenterAndWidth(
            getRangeCenter(visibleRange),
            getRangeWidth(visibleRange) * (1 + 2 * paddingRatio),
        ),
        fullRange,
    );
}

function resolveCalculatedMainFetchRange(
    visibleRange: AxisRange,
    fetchRange: AxisRange,
    step: number,
    rowLimit: number,
): AxisRange {
    if (!isRangeWithin(visibleRange, fetchRange)) {
        return visibleRange;
    }
    const visibleWidth = getRangeWidth(visibleRange);
    const width = Math.max(
        visibleWidth,
        Math.min(
            getRangeWidth(fetchRange),
            step > 0
                ? step * (rowLimit - 1)
                : visibleWidth,
        ),
    );
    return fitRangeWithinBounds(
        createRangeFromCenterAndWidth(getRangeCenter(visibleRange), width),
        fetchRange,
    );
}
