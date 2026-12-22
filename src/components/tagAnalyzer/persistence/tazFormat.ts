import type { Issue } from '@/utils/domainIssue';
import { TazPanelError } from './tazPanelError';
import { TazDocumentError } from './tazDocumentError';
import { prepareSeriesDefinitions } from '../seriesModel';
import type { RangeState } from '../panel/rangeControl/rangeControlModel';
import { asRecord, isFiniteNumber, isPlainObject } from '../objectGuards';
import {
    AUTO_VALUE_RANGE,
    clonePanelYAxis,
    PANEL_ECHART_TYPE_VALUES,
    type PanelAxes,
    type PanelAxisThreshold,
    type PanelDisplay,
    type PanelEChartType,
    type PanelInfo,
    type PanelSampling,
    type PanelYAxis,
    type ValueRange,
} from '../panel/panelModel';
import type {
    PanelRestoreInput,
    PanelAnnotationInput,
    PanelHighlightInput,
} from '../panel/panelReconstruction';
import type { BoardInfo } from '../board/boardModel';
import { formatStoredTimeValue, formatStoredNumericValue } from './storedRangeFormat';
import {
    formatNumericExpression,
    formatRelativeTime,
    isValidTimeExpression,
    parseAbsoluteTime,
    parseNumericExpression,
} from '../rangeExpression/expressionSyntax';
import {
    decodePersistedTimeUnit,
    decodeAxisRange,
    encodeAxisRange,
    type PersistedAxisRange,
} from './serializeRange';
import { TimeUnit } from '../rangeExpression/intervalResolver';
import {
    type RangeExpressionInput,
    type AxisRange,
} from '../rangeExpression/rangeModel';
import {
    decodePersistedPanelRangeState,
    encodePersistedPanelRangeState,
    type PersistedPanelRangeState,
} from './persistedPanelRange';

export enum TazVersion {
    Legacy = 'legacy',
    V200 = '2.0.0',
    V201 = '2.0.1',
    V202 = '2.0.2',
    V203 = '2.0.3',
    V204 = '2.0.4',
    V205 = '2.0.5',
    V210 = '2.1.0',
    V220 = '2.2.0',
}

// Default for new/compatible boards. ARRAY boards select V220 at save time.
export const TAZ_FORMAT_VERSION = TazVersion.V210;

// A damaged panel can hide ARRAY columns. Keep its original file format until
// the last such panel has been explicitly removed.
export function getTazVersionFloor(version: string | undefined, unreadablePanels: BoardInfo['unreadablePanels']) {
    return version === TazVersion.V220 && unreadablePanels?.length ? TazVersion.V220 : TazVersion.V210;
}

export function getTazFormatVersion(board: Pick<BoardInfo, 'panels' | 'versionFloor' | 'unreadablePanels'>): TazVersion.V210 | TazVersion.V220 {
    return board.panels.some((panel) => panel.query.tagSet.some(
        (series) => series.sourceColumns.arrayIndex !== undefined,
    )) ? TazVersion.V220 : getTazVersionFloor(board.versionFloor, board.unreadablePanels);
}

// Saved files retain this fallback independently of defaults for new panels.
export const TAZ_DEFAULT_RAW_NAVIGATOR_SAMPLING: Readonly<PanelSampling> = {
    enabled: false,
    sampleCount: 0.01,
};

export function normalizePersistedTazVersion(version: unknown): TazVersion {
    const sVersion = String(version ?? '').trim();
    if (sVersion === '') {
        return TazVersion.Legacy;
    }

    if (isTazVersion(sVersion)) {
        return sVersion;
    }

    const value = JSON.stringify(version) ?? String(version);
    throw new TazDocumentError(`Unsupported TagAnalyzer .taz version: ${value}`, { key: 'version', value });
}

// Returns a user-facing warning when a board was loaded from an older .taz
// format that should be re-saved, or undefined when no warning is warranted.
export function getOutdatedTazFormatWarning(
    version: string | undefined,
    panelCount: number,
): Issue<'outdated-format', { version: string }> | undefined {
    if (version === TazVersion.V210 || version === TazVersion.V220) {
        return undefined;
    }

    // A brand-new, empty board has nothing worth migrating.
    if ((version === undefined || version === TazVersion.Legacy) && panelCount === 0) {
        return undefined;
    }

    return { code: 'outdated-format', params: { version: version ?? TazVersion.Legacy } };
}

export type PersistedTimedMarkupInput = {
    text: string;
    timeRange: PersistedAxisRange;
    fillColor?: string;
    textColor?: string;
    clip?: boolean;
};

export type PersistedPanelAnnotationInput = PersistedTimedMarkupInput & {
    seriesKey: string;
};

export type PersistedBoardRange = {
    start?: unknown;
    end?: unknown;
};

export type PersistedPanelSeries = {
    key: string;
    table: string;
    sourceTagName: string;
    alias: string;
    calculationMode: string;
    color?: string;
    useSecondaryAxis: boolean;
    id?: string;
    useRollupTable: boolean;
    sourceColumns: {
        name: string;
        time: string;
        value: string;
        jsonKey?: string;
        arrayIndex?: number;
        timeType?: number;
        timeBaseTime?: boolean;
    };
};

export function normalizePersistedPanelChartType(
    value: unknown,
): PanelEChartType {
    return isPersistedPanelEChartType(value)
        ? value
        : DEFAULT_PERSISTED_PANEL_ECHART_TYPE;
}

export function normalizePersistedValueRangeOrAuto(
    valueRange: unknown,
): ValueRange {
    return normalizePersistedValueRange(valueRange) ?? { ...AUTO_VALUE_RANGE };
}

export function parsePersistedValueRangeOrThrow(
    valueRange: unknown,
    key: 'axis-v21' | 'axis',
): ValueRange {
    const sValueRange = normalizePersistedValueRange(valueRange);
    if (!sValueRange) {
        throw new TazPanelError(key === 'axis-v21'
            ? 'Invalid TagAnalyzer .taz v2.1 panel axis range structure.'
            : 'Invalid TagAnalyzer .taz panel axis range structure.', { key });
    }
    return sValueRange;
}

// Board time range persists as raw expression strings (TAZ 2.1.0): { start, end }
// where each side is "now", "now-1h", "first", "first+2d", "last-2d", an
// absolute "YYYY-MM-DD HH:mm:ss", or "" (empty). Older files stored each side
// as a structured time-range object;
// those are converted to the equivalent expression string here so they still load.
export function normalizePersistedTimeRangeInput(
    rangeConfig: unknown,
): RangeExpressionInput | undefined {
    return normalizePersistedRangeInput(rangeConfig, normalizePersistedTimeExpression);
}

export function createTimeRangeInputFromStoredValues(
    startValue: string | number,
    endValue: string | number,
): RangeExpressionInput {
    return {
        start: normalizeStoredTimeRangeExpression(startValue),
        end: normalizeStoredTimeRangeExpression(endValue),
    };
}

// Panel ranges persist as raw expression strings ({ start, end }) interpreted by
// the panel's x-axis kind. Older files stored each side as a structured range value
// object (timestamp_*/numeric_* kinds) or a raw number; those are converted to the
// equivalent expression string here so they still load.
export function normalizePersistedPanelRangeInput(
    rangeConfig: unknown,
    isNumericAxis: boolean,
): RangeExpressionInput | undefined {
    return normalizePersistedRangeInput(
        rangeConfig,
        (value) => normalizePersistedPanelRangeValue(value, isNumericAxis),
    );
}

export function decodeSeriesAnnotations(
    annotations: unknown,
): Omit<PanelAnnotationInput, 'seriesKey'>[] {
    const sAnnotations = Array.isArray(annotations)
        ? annotations as PersistedTimedMarkupInput[]
        : [];
    return sAnnotations.map((annotation) => ({
        ...decodeTimedMarkup(annotation),
        clip: annotation.clip === true,
        useDefaultLabel: false,
    }));
}

export function decodePanelHighlights(
    highlights: PersistedTimedMarkupInput[] | undefined,
): PanelHighlightInput[] {
    return (highlights ?? []).flatMap((highlight) => {
        const sTimeRange = decodeAxisRange(highlight.timeRange);
        return sTimeRange
            ? [decodeTimedMarkup(highlight, sTimeRange)]
            : [];
    });
}

export function decodePanelAnnotations(
    annotations: PersistedPanelAnnotationInput[] | undefined,
): PanelAnnotationInput[] {
    return (annotations ?? []).map((annotation) => ({
        ...decodeTimedMarkup(annotation),
        seriesKey: annotation.seriesKey,
        clip: annotation.clip === true,
    }));
}

export function decodePanelTazVer210(
    panelInfo: unknown,
    supportsArray = false,
): PanelRestoreInput {
    if (!isPersistedPanelInfoV210(panelInfo)) {
        throw new TazPanelError('Invalid TagAnalyzer .taz v2.1 panel structure.', { key: 'panel-structure', version: 'v2.1' });
    }

    const { tagSet: sTagSet, isNumericAxis } = prepareSeriesDefinitions(panelInfo.query.tagSet, {
        validation: 'strict',
        source: 'TagAnalyzer .taz v2.1 panel',
        invalidSeriesError: () => new TazPanelError('Invalid TagAnalyzer .taz v2.1 panel series structure.', { key: 'series-v21' }),
    });
    if (!supportsArray && sTagSet.some((series) => series.sourceColumns.arrayIndex !== undefined)) {
        throw new TazPanelError('ARRAY series require TagAnalyzer .taz version 2.2.0.', { key: 'array-version' });
    }

    const sRangeInput = normalizePersistedPanelRangeInput(
        panelInfo.timeRange,
        isNumericAxis,
    );
    if (!sRangeInput) {
        throw new TazPanelError('Invalid TagAnalyzer .taz v2.1 panel timeRange structure.', { key: 'time-v21' });
    }
    const navigatorRangeInput = panelInfo.timeRange.navigatorRangeInput === undefined
        ? undefined
        : normalizePersistedPanelRangeInput(
              panelInfo.timeRange.navigatorRangeInput,
              isNumericAxis,
          );
    if (panelInfo.timeRange.navigatorRangeInput !== undefined && !navigatorRangeInput) {
        throw new TazPanelError('Invalid TagAnalyzer .taz v2.1 panel navigator range structure.', { key: 'navigator-v21' });
    }
    const lastViewedRange: RangeState | undefined =
        decodePersistedPanelRangeState(panelInfo.timeRange.lastViewedRange);
    assertPanelMarkupList(panelInfo.highlights, false);
    assertPanelMarkupList(panelInfo.annotations, true);

    return {
        key: panelInfo.key,
        title: panelInfo.title,
        query: {
            tagSet: sTagSet,
            intervalType: decodePersistedTimeUnit(panelInfo.query.intervalType),
        },
        mode: {
            isRaw: panelInfo.mode.isRaw,
            isOrderBy: panelInfo.mode.isOrderBy,
            useNormalize: panelInfo.mode.useNormalize,
        },
        time: {
            rangeInput: sRangeInput,
            navigatorRangeInput,
            useLastViewedRange: panelInfo.timeRange.useLastViewedRange ?? false,
            lastViewedRange,
        },
        axes: parsePersistedAxes(panelInfo.axes),
        display: parsePersistedDisplay(panelInfo.display),
        highlights: decodePanelHighlights(panelInfo.highlights),
        annotations: decodePanelAnnotations(panelInfo.annotations),
    };
}

export function encodeTazBoard(
    boardInfo: BoardInfo,
): PersistedTazBoardInfoV210 {
    return {
        id: boardInfo.documentId ?? boardInfo.id,
        type: boardInfo.type,
        version: getTazFormatVersion(boardInfo),
        boardTimeRange: { ...boardInfo.boardTimeRange },
        boardNumericRange: { ...boardInfo.boardNumericRange },
        panels: withUnreadablePanels(boardInfo.panels.map(mapPanelToPersistedTaz), boardInfo.unreadablePanels),
    };
}

/** Puts panels the loader could not read back where they were, unchanged (#1547). */
function withUnreadablePanels<T>(panels: T[], unreadablePanels: BoardInfo['unreadablePanels']): T[] {
    if (!unreadablePanels?.length) return panels;
    const sPanels: unknown[] = [...panels];
    [...unreadablePanels]
        .sort((a, b) => a.index - b.index)
        .forEach((unreadable) => sPanels.splice(Math.min(unreadable.index, sPanels.length), 0, unreadable.raw));
    return sPanels as T[];
}

// -------------------- Local --------------------

const TAZ_VERSIONS = new Set(Object.values(TazVersion));

function isTazVersion(value: unknown): value is TazVersion {
    return typeof value === 'string' && TAZ_VERSIONS.has(value as TazVersion);
}

type PersistedPanelTimeRangeV210 = RangeExpressionInput & {
    navigatorRangeInput?: RangeExpressionInput;
    useLastViewedRange?: boolean;
    lastViewedRange?: PersistedPanelRangeState;
};

type PersistedPanelInfoV210 = {
    key: string;
    title: string;
    query: {
        tagSet: PersistedPanelSeries[];
        intervalType: TimeUnit | undefined;
        count: number;
    };
    mode: {
        isRaw: boolean;
        isOrderBy: boolean;
        useNormalize: boolean;
    };
    timeRange: PersistedPanelTimeRangeV210;
    axes: PanelAxes;
    // Same shape as the runtime PanelDisplay, plus the legacy `raw` tick density
    // that older readers still expect.
    display: Omit<PanelDisplay, 'pixelsPerTick'> & {
        pixelsPerTick: PanelDisplay['pixelsPerTick'] & { raw: number };
    };
    highlights: PersistedTimedMarkupInput[];
    annotations: PersistedPanelAnnotationInput[];
};

type PersistedTazBoardInfoV210 = {
    id: string;
    type: string;
    version: TazVersion.V210 | TazVersion.V220;
    boardTimeRange: PersistedBoardRange;
    boardNumericRange?: PersistedBoardRange;
    panels: PersistedPanelInfoV210[];
};

const DEFAULT_PERSISTED_PANEL_ECHART_TYPE: PanelEChartType = 'Line';

function isPersistedPanelEChartType(value: unknown): value is PanelEChartType {
    return (
        typeof value === 'string' &&
        (PANEL_ECHART_TYPE_VALUES as readonly string[]).includes(value)
    );
}

function normalizePersistedValueRange(
    valueRange: unknown,
): ValueRange | undefined {
    const sValueRange = asRecord(valueRange);
    if (!sValueRange) {
        return undefined;
    }

    const sMin = sValueRange.min;
    const sMax = sValueRange.max;

    if (
        (sMin === undefined && sMax === undefined) ||
        (sMin === 0 && sMax === 0)
    ) {
        return { ...AUTO_VALUE_RANGE };
    }

    return isFiniteNumber(sMin) && isFiniteNumber(sMax) && sMin < sMax
        ? { min: sMin, max: sMax }
        : undefined;
}

function normalizeStoredTimeRangeExpression(value: string | number): string {
    return typeof value === 'number'
        ? formatStoredTimeValue(value)
        : value.trim();
}

function normalizePersistedTimeExpression(
    value: unknown,
): string | undefined {
    if (typeof value === 'string') {
        return value;
    }

    const sRangeValue = asRecord(value);
    if (!sRangeValue) {
        return undefined;
    }

    const sKind = sRangeValue.kind;

    if (sKind === 'empty') {
        return '';
    }

    if (sKind === 'absolute' && typeof sRangeValue.timestamp === 'number') {
        return formatStoredTimeValue(sRangeValue.timestamp);
    }

    if (sKind === 'now' || sKind === 'last') {
        return formatLegacyAnchoredExpression(sKind, sRangeValue);
    }

    if (
        sKind === 'relative' &&
        (sRangeValue.anchor === 'now' || sRangeValue.anchor === 'last')
    ) {
        return formatLegacyAnchoredExpression(sRangeValue.anchor, sRangeValue);
    }

    return undefined;
}

function formatLegacyAnchoredExpression(
    anchor: 'now' | 'last',
    rangeValue: Record<string, unknown>,
): string {
    if (typeof rangeValue.offsetMilliseconds === 'number') {
        return formatRelativeTime(
            anchor,
            Math.max(rangeValue.offsetMilliseconds, 0),
            TimeUnit.Millisecond,
        );
    }

    if (typeof rangeValue.amount === 'number') {
        const sUnit =
            typeof rangeValue.unit === 'string'
                ? decodePersistedTimeUnit(rangeValue.unit) ?? TimeUnit.Millisecond
                : TimeUnit.Millisecond;

        return formatRelativeTime(anchor, rangeValue.amount, sUnit);
    }

    return anchor;
}

function normalizePersistedRangeInput(
    rangeConfig: unknown,
    normalizeEndpoint: (value: unknown) => string | undefined,
): RangeExpressionInput | undefined {
    const sRangeConfig = asRecord(rangeConfig);
    if (!sRangeConfig) {
        return undefined;
    }

    const sStart = normalizeEndpoint(sRangeConfig.start);
    const sEnd = normalizeEndpoint(sRangeConfig.end);

    return sStart === undefined || sEnd === undefined
        ? undefined
        : { start: sStart, end: sEnd };
}

function normalizePersistedPanelRangeValue(
    value: unknown,
    isNumericAxis: boolean,
): string | undefined {
    if (typeof value === 'number') {
        return isNumericAxis
            ? formatStoredNumericValue(value)
            : formatStoredTimeValue(value);
    }

    if (typeof value === 'string') {
        return normalizePanelExpressionString(value, isNumericAxis);
    }

    const sRangeValue = asRecord(value);
    if (!sRangeValue) {
        return undefined;
    }

    return normalizeLegacyStructuredRangeValue(sRangeValue, isNumericAxis);
}

function normalizePanelExpressionString(
    value: string,
    isNumericAxis: boolean,
): string {
    const sValue = value.trim();
    if (sValue === '') {
        return '';
    }

    if (isNumericAxis) {
        const sParsed = parseNumericExpression(sValue);
        if (sParsed) {
            return sValue;
        }

        // A numeric panel could legacy-store an absolute datetime string.
        const sAbsolute = parseAbsoluteTime(sValue);
        return sAbsolute === undefined ? '' : formatStoredNumericValue(sAbsolute);
    }

    return isValidTimeExpression(sValue) ? sValue : '';
}

function normalizeLegacyStructuredRangeValue(
    rangeValue: Record<string, unknown>,
    isNumericAxis: boolean,
): string {
    const sKind = rangeValue.kind;
    const sValue = typeof rangeValue.value === 'number' ? rangeValue.value : 0;

    switch (sKind) {
        case 'timestamp_empty':
        case 'numeric_empty':
            return '';
        case 'timestamp_absolute':
        case 'numeric_value':
            return isNumericAxis
                ? formatStoredNumericValue(sValue)
                : formatStoredTimeValue(sValue);
        case 'timestamp_now':
        case 'timestamp_data_end':
            return formatRelativeTime(
                sKind === 'timestamp_now' ? 'now' : 'last',
                Math.abs(sValue),
                TimeUnit.Millisecond,
            );
        case 'numeric_data_start':
        case 'numeric_data_end':
            return formatNumericExpression({
                anchor: sKind === 'numeric_data_start'
                    ? 'data_start'
                    : 'data_end',
                offset: sKind === 'numeric_data_start'
                    ? Math.abs(sValue)
                    : -Math.abs(sValue),
            });
        default:
            return normalizeLegacyBoardStyleRangeValue(rangeValue, isNumericAxis);
    }
}

// Older panels could also carry a board-style range value (empty/absolute/now/last/
// relative). Reuse the board normalizer for datetime panels; map an absolute one
// to a number for numeric panels.
function normalizeLegacyBoardStyleRangeValue(
    rangeValue: Record<string, unknown>,
    isNumericAxis: boolean,
): string {
    const sExpression = normalizePersistedTimeExpression(rangeValue);
    if (sExpression === undefined || !isNumericAxis) {
        return sExpression ?? '';
    }

    const sAbsolute = parseAbsoluteTime(sExpression);
    return sAbsolute === undefined ? '' : formatStoredNumericValue(sAbsolute);
}

function decodeTimedMarkup(
    markup: PersistedTimedMarkupInput,
    timeRange: AxisRange = {
        start: markup.timeRange.startTime,
        end: markup.timeRange.endTime,
    },
): PanelHighlightInput {
    return {
        text: markup.text,
        timeRange,
        fillColor: markup.fillColor,
        textColor: markup.textColor,
    };
}

function encodeTimedMarkup(
    markup: PanelInfo['highlights'][number],
): PersistedTimedMarkupInput {
    return {
        text: markup.text,
        timeRange: encodeAxisRange(markup.timeRange),
        fillColor: markup.fillColor,
        textColor: markup.textColor,
    };
}

function encodePanelAnnotation(
    annotation: PanelInfo['annotations'][number],
): PersistedPanelAnnotationInput {
    return {
        ...encodeTimedMarkup(annotation),
        seriesKey: annotation.seriesKey,
        clip: annotation.clip,
    };
}

function isPersistedPanelInfoV210(
    panelInfo: unknown,
): panelInfo is PersistedPanelInfoV210 {
    if (!isPlainObject(panelInfo)) return false;

    const sPanelInfo = panelInfo as Partial<PersistedPanelInfoV210>;
    return (
        typeof sPanelInfo.key === 'string' &&
        typeof sPanelInfo.title === 'string' &&
        isPlainObject(sPanelInfo.query) &&
        Array.isArray(sPanelInfo.query.tagSet) &&
        isPlainObject(sPanelInfo.mode) &&
        typeof sPanelInfo.mode.isRaw === 'boolean' &&
        typeof sPanelInfo.mode.isOrderBy === 'boolean' &&
        typeof sPanelInfo.mode.useNormalize === 'boolean' &&
        isPlainObject(sPanelInfo.timeRange) &&
        isPlainObject(sPanelInfo.axes) &&
        isPlainObject(sPanelInfo.display)
    );
}

function parsePersistedAxes(value: unknown): PanelAxes {
    const sAxes = requireRecord(value, 'axes');
    const sXAxis = requireRecord(sAxes.x, 'axes.x');
    const sRightYAxis = requireRecord(sAxes.rightY, 'axes.rightY');

    return {
        x: {
            showTickline: requireBoolean(
                sXAxis.showTickline,
                'axes.x.showTickline',
            ),
        },
        leftY: parsePersistedYAxis(sAxes.leftY, 'axes.leftY'),
        rightY: {
            ...parsePersistedYAxis(sRightYAxis, 'axes.rightY'),
            enabled: requireBoolean(
                sRightYAxis.enabled,
                'axes.rightY.enabled',
            ),
        },
    };
}

function parsePersistedYAxis(value: unknown, path: string): PanelYAxis {
    const axis = requireRecord(value, path);
    return {
        zeroBase: requireBoolean(axis.zeroBase, `${path}.zeroBase`),
        showTickline: requireBoolean(axis.showTickline, `${path}.showTickline`),
        valueRange: parsePersistedValueRangeOrThrow(
            axis.valueRange,
            'axis-v21',
        ),
        rawValueRange: parsePersistedValueRangeOrThrow(
            axis.rawValueRange,
            'axis-v21',
        ),
        upperControlLimit: parseAxisThreshold(
            axis.upperControlLimit,
            `${path}.upperControlLimit`,
        ),
        lowerControlLimit: parseAxisThreshold(
            axis.lowerControlLimit,
            `${path}.lowerControlLimit`,
        ),
    };
}

function parsePersistedDisplay(value: unknown): PanelDisplay {
    const sDisplay = requireRecord(value, 'display');
    const sPixelsPerTick = requireRecord(
        sDisplay.pixelsPerTick,
        'display.pixelsPerTick',
    );

    return {
        chartType: normalizePersistedPanelChartType(sDisplay.chartType),
        showLegend: requireBoolean(sDisplay.showLegend, 'display.showLegend'),
        showPoint: requireBoolean(sDisplay.showPoint, 'display.showPoint'),
        pointRadius: optionalFiniteNumber(
            sDisplay.pointRadius,
            'display.pointRadius',
        ),
        fill: optionalFiniteNumber(sDisplay.fill, 'display.fill'),
        stroke: optionalFiniteNumber(sDisplay.stroke, 'display.stroke'),
        connectNulls: requireBoolean(
            sDisplay.connectNulls,
            'display.connectNulls',
        ),
        useZoom: requireBoolean(sDisplay.useZoom, 'display.useZoom'),
        pixelsPerTick: {
            calculated: optionalPositiveNumber(
                sPixelsPerTick.calculated,
                'display.pixelsPerTick.calculated',
            ),
            calculatedNavigator: optionalPositiveNumber(
                sPixelsPerTick.calculatedNavigator,
                'display.pixelsPerTick.calculatedNavigator',
            ),
        },
        mainChartSampling: parseSampling(
            sDisplay.mainChartSampling,
            'display.mainChartSampling',
        ),
        rawNavigatorSampling: parseSampling(
            sDisplay.rawNavigatorSampling,
            'display.rawNavigatorSampling',
            TAZ_DEFAULT_RAW_NAVIGATOR_SAMPLING,
        ),
    };
}

function parseAxisThreshold(value: unknown, path: string): PanelAxisThreshold {
    const sThreshold = requireRecord(value, path);
    const sEnabled = requireBoolean(sThreshold.enabled, `${path}.enabled`);
    const sValue = optionalFiniteNumber(sThreshold.value, `${path}.value`);
    if (sEnabled && sValue === undefined) throwInvalidPanelValue(`${path}.value`);

    return { enabled: sEnabled, value: sValue };
}

function parseSampling(
    value: unknown,
    path: string,
    defaults?: PanelSampling,
): PanelSampling {
    const sSampling = value === undefined && defaults
        ? defaults
        : requireRecord(value, path);
    const sEnabled = requireBoolean(sSampling.enabled, `${path}.enabled`);
    const sSampleCount = optionalFiniteNumber(
        sSampling.sampleCount,
        `${path}.sampleCount`,
    );
    if (sEnabled && (sSampleCount === undefined || sSampleCount <= 0)) {
        throwInvalidPanelValue(`${path}.sampleCount`);
    }

    return {
        enabled: sEnabled,
        sampleCount: sSampleCount ?? defaults?.sampleCount,
    };
}

function assertPanelMarkupList(value: unknown, requiresSeriesKey: boolean): void {
    if (value === undefined) return;
    if (!Array.isArray(value) || !value.every((item) => {
        if (!isPlainObject(item) || !isPlainObject(item.timeRange)) return false;

        const sHasValidTimeRange = requiresSeriesKey
            ? isFiniteNumber(item.timeRange.startTime) &&
                isFiniteNumber(item.timeRange.endTime) &&
                item.timeRange.endTime >= item.timeRange.startTime
            : decodeAxisRange(item.timeRange) !== undefined;
        return (
            typeof item.text === 'string' &&
            sHasValidTimeRange &&
            (!requiresSeriesKey || typeof item.seriesKey === 'string') &&
            (item.fillColor === undefined || typeof item.fillColor === 'string') &&
            (item.textColor === undefined || typeof item.textColor === 'string') &&
            (item.clip === undefined || typeof item.clip === 'boolean')
        );
    })) {
        throwInvalidPanelValue(requiresSeriesKey ? 'annotations' : 'highlights');
    }
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
    if (!isPlainObject(value)) throwInvalidPanelValue(path);
    return value;
}

function requireBoolean(value: unknown, path: string): boolean {
    if (typeof value !== 'boolean') throwInvalidPanelValue(path);
    return value;
}

function optionalFiniteNumber(
    value: unknown,
    path: string,
): number | undefined {
    if (value === undefined) return undefined;
    if (!isFiniteNumber(value)) throwInvalidPanelValue(path);
    return value;
}

function optionalPositiveNumber(
    value: unknown,
    path: string,
): number | undefined {
    if (value === undefined) return undefined;
    if (!isFiniteNumber(value) || value <= 0) throwInvalidPanelValue(path);
    return value;
}

function throwInvalidPanelValue(path: string): never {
    throw new TazPanelError(`Invalid TagAnalyzer .taz v2.1 panel value: ${path}.`, { key: 'value', path });
}

const LEGACY_RAW_ROW_LIMIT = 20000;
const LEGACY_RAW_PIXELS_PER_TICK = 0.1;

function mapPanelToPersistedTaz(
    panelInfo: PanelInfo,
): PersistedPanelInfoV210 {
    return {
        key: panelInfo.key,
        title: panelInfo.title,
        query: {
            ...panelInfo.query,
            count: LEGACY_RAW_ROW_LIMIT,
            tagSet: panelInfo.query.tagSet.map((series) => ({
                ...series,
                sourceColumns: { ...series.sourceColumns },
            })),
        },
        mode: { ...panelInfo.mode },
        timeRange: {
            ...panelInfo.time.rangeInput,
            navigatorRangeInput: panelInfo.time.navigatorRangeInput
                ? { ...panelInfo.time.navigatorRangeInput }
                : undefined,
            useLastViewedRange: panelInfo.time.useLastViewedRange,
            lastViewedRange: panelInfo.time.lastViewedRange
                ? encodePersistedPanelRangeState(
                      panelInfo.time.lastViewedRange,
                  )
                : undefined,
        },
        axes: {
            x: { ...panelInfo.axes.x },
            leftY: clonePanelYAxis(panelInfo.axes.leftY),
            rightY: clonePanelYAxis(panelInfo.axes.rightY),
        },
        display: {
            ...panelInfo.display,
            pixelsPerTick: {
                ...panelInfo.display.pixelsPerTick,
                raw: LEGACY_RAW_PIXELS_PER_TICK,
            },
            mainChartSampling: { ...panelInfo.display.mainChartSampling },
            rawNavigatorSampling: { ...panelInfo.display.rawNavigatorSampling },
        },
        highlights: panelInfo.highlights.map(encodeTimedMarkup),
        annotations: panelInfo.annotations.map(encodePanelAnnotation),
    };
}
