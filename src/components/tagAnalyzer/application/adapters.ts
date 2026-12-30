import type { Issue } from '@/utils/domainIssue';
import { getSeriesIssue, type SeriesIssue } from '../seriesIssue';
import { isArrayTypeColumn } from '@/utils/arrayValue';
import { getId } from '@/utils';
import type { GBoardListType } from '@/features/tabs/runtime';
import type { TagAnalyzerColumnInfo } from '@/utils/tagAnalyzerFields';
import { isPlainObject } from '../objectGuards';
import {
    createDefaultTazBoard,
    createTazBoardFromSeries,
    createTazBoardFromTimeRange,
    type BoardInfo,
} from '../board/boardModel';
import { seriesDataApi } from '../api/seriesDataApi';
import {
    createPanelSeriesDefinition,
    hasMixedXAxisValueKinds,
    isNumericBaseTimeSourceColumns,
    MIXED_X_AXIS_KIND_WARNING,
    normalizePanelSeriesCalculationMode,
    PANEL_TAG_LIMIT,
    PanelSeriesCalculationMode,
    type PanelSeriesDefinition,
    type PanelSeriesSourceColumns,
} from '../seriesModel';
import type { RangeExpressionInput } from '../rangeExpression/rangeModel';
import { normalizeTagAnalyzerRangeValue } from '../rangeExpression/rangeInput';

export function createTagAnalyzerBoardFromDashboard({
    name,
    seriesList,
    timeRange,
}: DashboardTagAnalyzerBoardOptions): BoardInfo {
    const sPanelSeriesList: PanelSeriesDefinition[] = seriesList.map(
        (series) => createPanelSeriesDefinition({
            key: getId(),
            tagName: series.sourceTagName,
            table: series.table,
            calculationMode: PanelSeriesCalculationMode.Average,
            alias: series.alias,
            columns: series.sourceColumns,
        }),
    );

    const numericAxis = isNumericBaseTimeSourceColumns(sPanelSeriesList[0]?.sourceColumns);
    return createTazBoardFromTimeRange({
        id: getId(),
        path: '',
        name: `${name}.taz`,
        chartTitle: name,
        seriesList: sPanelSeriesList,
        timeRange: {
            start: normalizeTagAnalyzerRangeValue(timeRange?.start, numericAxis),
            end: normalizeTagAnalyzerRangeValue(timeRange?.end, numericAxis),
        },
    });
}

export async function createTagAnalyzerBoardFromDatabaseSeries({
    tag,
    table,
    sourceColumns,
}: DatabaseTagAnalyzerBoardOptions): Promise<BoardInfo> {
    const sFullRange = await seriesDataApi.fetchSeriesFullRange([
        {
            table,
            sourceTagName: tag,
            sourceColumns,
        },
    ]);

    return createDefaultTazBoard({
        tag,
        timeRange: sFullRange,
        table,
        sourceColumns,
    });
}

export const TAG_ANALYZER_BRIDGE_APP_NAME = 'neo-pkg-opcua-client';

export const createTagAnalyzerBoardFromPayload = (aPayload: unknown): Exclude<BridgeResult, { status: 'ignored' }> => {
    const sPayload = normalizePayload(aPayload);
    if (!sPayload.ok) return { status: 'error', reason: sPayload.reason, issue: sPayload.issue };
    const { title, range, tags, isNumericBase } = sPayload.value;
    // Preserve numeric round trips and millisecond ISO timestamps in range inputs; display
    // rounding must not change the query range. Use the same pairing
    // `createDefaultTazBoard` makes, because a board opened through this bridge and a board opened
    // from the setup dialog have to be the same board.
    const hasArraySelection = tags.some((tag) => tag.sourceColumns.arrayIndex !== undefined);
    if (hasArraySelection && range.kind === 'absent') {
        return { status: 'error', reason: 'ARRAY series require an explicit valid range.', issue: { code: 'array-range' } };
    }
    let sRangeInput: RangeExpressionInput;
    try {
        sRangeInput = resolveBridgeRangeInput(range, isNumericBase);
        if (range.kind !== 'absent') {
            const toValue = range.kind === 'numeric' ? Number : (value: string | number) => typeof value === 'number' ? value : Date.parse(value);
            const start = toValue(sRangeInput.start);
            const end = toValue(sRangeInput.end);
            if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || start !== toValue(range.min) || end !== toValue(range.max)) {
                return { status: 'error', reason: 'The selected range could not be preserved.', issue: { code: 'range-preserve' } };
            }
        }
    } catch {
        return { status: 'error', reason: 'The selected range could not be preserved.', issue: { code: 'range-preserve' } };
    }

    return {
        status: 'ok',
        board: {
            ...createTazBoardFromSeries({
                id: getId(),
                path: '',
                name: `${title}.taz`,
                chartTitle: title,
                seriesList: tags,
                boardTimeRange: isNumericBase ? EMPTY_BRIDGE_RANGE : sRangeInput,
                boardNumericRange: isNumericBase ? sRangeInput : EMPTY_BRIDGE_RANGE,
                // ARRAY detail hands over the visible window, including sparse/NULL rows.
                // An empty main range would narrow it to the default centre of the navigator.
                mainRange: hasArraySelection ? { ...sRangeInput } : { start: '', end: '' },
            }),
            sheet: [],
            range_bgn: sRangeInput.start,
            range_end: sRangeInput.end,
            shell: { icon: 'chart-line', theme: '', id: 'TAZ' },
            dashboard: {
                timeRange: {
                    start: 'now-3h',
                    end: 'now',
                    refresh: 'Off',
                },
                panels: [],
            },
        },
    };
};

export const createTagAnalyzerBoardFromTagSet = (aData: unknown, aAppName = TAG_ANALYZER_BRIDGE_APP_NAME): BridgeResult => {
    if (!isOpenTagAnalyzerMessage(aData, aAppName)) return { status: 'ignored' };

    return createTagAnalyzerBoardFromPayload(aData.payload);
};

// -------------------- Local --------------------

type DashboardTagAnalyzerSeries = {
    sourceTagName: string;
    table: string;
    alias?: string;
    sourceColumns: PanelSeriesSourceColumns;
};

type DashboardTagAnalyzerBoardOptions = {
    name: string;
    seriesList: DashboardTagAnalyzerSeries[];
    timeRange?: {
        start?: unknown;
        end?: unknown;
    } | null;
};

type DatabaseTagAnalyzerBoardOptions = {
    tag: string;
    table: string;
    sourceColumns: PanelSeriesSourceColumns;
};

const NEO_PACKAGE_MESSAGE_SOURCE = 'neo-package';
const OPEN_TAG_ANALYZER_MESSAGE_TYPE = 'neo.openTagAnalyzer';
const OPEN_TAG_ANALYZER_MESSAGE_VERSION = 1;

const MAX_TEXT_LENGTH = 256;

type TagAnalyzerBridgeMessage = {
    source: typeof NEO_PACKAGE_MESSAGE_SOURCE;
    type: typeof OPEN_TAG_ANALYZER_MESSAGE_TYPE;
    version: typeof OPEN_TAG_ANALYZER_MESSAGE_VERSION;
    appName?: string;
    payload: unknown;
};

export type BridgeIssue =
    | Issue<'payload-required' | 'tags-required' | 'tags-empty' | 'range-object' | 'range-numeric' | 'range-iso'
        | 'range-epoch' | 'range-fields' | 'range-needs-number' | 'range-needs-time' | 'mixed-axis' | 'array-range' | 'range-preserve'>
    | Issue<'tag-limit', { limit: number }>
    | Issue<'field-required' | 'field-invalid' | 'field-object' | 'field-sql', { field: string }>
    | SeriesIssue;

type BridgeResult =
    | { status: 'ignored' }
    | { status: 'error'; reason: string; issue: BridgeIssue }
    | {
          status: 'ok';
          board: GBoardListType & BoardInfo;
      };

type Failure = { ok: false; reason: string; issue: BridgeIssue };
type Result<T> = { ok: true; value: T } | Failure;

const ok = <T>(aValue: T): Result<T> => ({ ok: true, value: aValue });
// Keep the diagnostic for bridge callers. Only the issue crosses into the UI.
const fail = (reason: string, issue: BridgeIssue): Failure => ({ ok: false, reason, issue });
const fieldFailure = (field: string, code: 'field-required' | 'field-invalid' | 'field-object' | 'field-sql') => {
    const suffix = {
        'field-required': 'is required',
        'field-invalid': 'is invalid',
        'field-object': 'must be an object',
        'field-sql': 'contains invalid SQL identifiers',
    };
    return fail(`${field} ${suffix[code]}`, { code, params: { field } });
};

const optionalText = (aValue: unknown, aFallback = '') => {
    if (aValue === undefined || aValue === null) return aFallback;
    if (typeof aValue !== 'string' && typeof aValue !== 'number') {
        return aFallback;
    }
    const sText = String(aValue).trim();
    return sText.length > MAX_TEXT_LENGTH ? sText.slice(0, MAX_TEXT_LENGTH) : sText;
};

const requiredText = (aValue: unknown, aFieldName: string): Result<string> => {
    const sText = optionalText(aValue);
    if (!sText) return fieldFailure(aFieldName, 'field-required');
    return ok(sText);
};

/**
 * A window, tagged with which axis it measures.
 *
 * The tag is not decoration. A numeric window is a run of ordinary finite numbers, and so is a
 * millisecond window: `0 ~ 1000` satisfies every check either branch could make. Without a
 * discriminator the only way to tell them apart is to guess from the field names the sender
 * happened to use, and a wrong guess does not fail — it opens a distance board showing the first
 * second of 1970. Carrying the kind lets the board build cross-check it against the columns.
 *
 * `absent` is a third answer, distinct from an invalid window: the sender said nothing about a
 * range, and the default that fills in depends on the axis, which is not known here.
 */
type NormalizedRange =
    | { kind: 'absent' }
    | { kind: 'time'; min: string | number; max: string | number }
    | { kind: 'numeric'; min: number; max: number };

const normalizeRange = (aRange: unknown): Result<NormalizedRange> => {
    if (aRange === undefined || aRange === null) return ok({ kind: 'absent' });
    if (!isPlainObject(aRange)) return fail('range must be an object', { code: 'range-object' });

    // Checked before the time vocabularies: a numeric sender states `startValue`/`endValue` and
    // nothing else, so reaching a date parse with those in hand means the branch order is wrong.
    if (aRange.startValue !== undefined || aRange.endValue !== undefined) {
        const sStartValue = Number(aRange.startValue);
        const sEndValue = Number(aRange.endValue);
        if (!Number.isFinite(sStartValue) || !Number.isFinite(sEndValue) || sEndValue <= sStartValue) {
            return fail('range numeric values are invalid', { code: 'range-numeric' });
        }
        return ok({ kind: 'numeric', min: sStartValue, max: sEndValue });
    }

    const sStartIso = optionalText(aRange.startIso);
    const sEndIso = optionalText(aRange.endIso);
    if (sStartIso || sEndIso) {
        const sStart = Date.parse(sStartIso);
        const sEnd = Date.parse(sEndIso);
        if (!Number.isFinite(sStart) || !Number.isFinite(sEnd) || sEnd <= sStart) return fail('range ISO values are invalid', { code: 'range-iso' });
        return ok({ kind: 'time', min: sStartIso, max: sEndIso });
    }

    const sStartMs = Number(aRange.startEpochMs);
    const sEndMs = Number(aRange.endEpochMs);
    if (Number.isFinite(sStartMs) || Number.isFinite(sEndMs)) {
        if (!Number.isFinite(sStartMs) || !Number.isFinite(sEndMs) || sEndMs <= sStartMs) return fail('range epoch values are invalid', { code: 'range-epoch' });
        return ok({ kind: 'time', min: sStartMs, max: sEndMs });
    }

    return fail('range must include startIso/endIso, startEpochMs/endEpochMs, or startValue/endValue', { code: 'range-fields' });
};

const normalizeColumnInfo = (aValue: unknown, aIndex: number): Result<TagAnalyzerColumnInfo> => {
    if (!isPlainObject(aValue)) return fieldFailure(`tags[${aIndex}].colName`, 'field-required');

    const sName = requiredText(aValue.name, `tags[${aIndex}].colName.name`);
    if (!sName.ok) return sName;
    const sTime = requiredText(aValue.time, `tags[${aIndex}].colName.time`);
    if (!sTime.ok) return sTime;
    const sValue = requiredText(aValue.value, `tags[${aIndex}].colName.value`);
    if (!sValue.ok) return sValue;

    const sColumnInfo: TagAnalyzerColumnInfo = {
        name: sName.value,
        time: sTime.value,
        value: sValue.value,
    };

    if (aValue.timeType !== undefined) {
        const sTimeType = Number(aValue.timeType);
        if (!Number.isFinite(sTimeType)) return fieldFailure(`tags[${aIndex}].colName.timeType`, 'field-invalid');
        sColumnInfo.timeType = sTimeType;
    }
    if (aValue.timeBaseTime !== undefined) {
        if (typeof aValue.timeBaseTime !== 'boolean') {
            return fieldFailure(`tags[${aIndex}].colName.timeBaseTime`, 'field-invalid');
        }
        sColumnInfo.timeBaseTime = aValue.timeBaseTime;
    }
    if (aValue.arrayType !== undefined) {
        if (typeof aValue.arrayType !== 'number' || !isArrayTypeColumn(aValue.arrayType)) return fieldFailure(`tags[${aIndex}].colName.arrayType`, 'field-invalid');
        sColumnInfo.arrayType = aValue.arrayType;
    }
    if (aValue.arrayIndex !== undefined) {
        if (typeof aValue.arrayIndex !== 'number' || !Number.isInteger(aValue.arrayIndex) || aValue.arrayIndex < 0) {
            return fieldFailure(`tags[${aIndex}].colName.arrayIndex`, 'field-invalid');
        }
        sColumnInfo.arrayIndex = aValue.arrayIndex;
    }
    const sJsonKey = optionalText(aValue.jsonKey);
    if (sJsonKey) sColumnInfo.jsonKey = sJsonKey;

    return ok(sColumnInfo);
};

const normalizeTag = (aValue: unknown, aIndex: number): Result<PanelSeriesDefinition> => {
    if (!isPlainObject(aValue)) return fieldFailure(`tags[${aIndex}]`, 'field-object');

    const sTagName = requiredText(aValue.tagName, `tags[${aIndex}].tagName`);
    if (!sTagName.ok) return sTagName;
    const sTable = requiredText(aValue.table, `tags[${aIndex}].table`);
    if (!sTable.ok) return sTable;
    const sColName = normalizeColumnInfo(aValue.colName, aIndex);
    if (!sColName.ok) return sColName;

    const sCalculationMode = normalizePanelSeriesCalculationMode(
        optionalText(
            aValue.calculationMode,
            PanelSeriesCalculationMode.Average,
        ),
    );
    if (!sCalculationMode) return fieldFailure(`tags[${aIndex}].calculationMode`, 'field-invalid');

    try {
        return ok(createPanelSeriesDefinition({
            key: getId(),
            tagName: sTagName.value,
            table: sTable.value,
            calculationMode: sCalculationMode,
            alias: optionalText(aValue.alias),
            columns: sColName.value,
        }));
    } catch (error) {
        const issue = getSeriesIssue(error);
        return issue && error instanceof Error
            ? fail(error.message, issue)
            : fieldFailure(`tags[${aIndex}]`, 'field-sql');
    }
};

type NormalizedPayload = {
    title: string;
    range: NormalizedRange;
    tags: PanelSeriesDefinition[];
    isNumericBase: boolean;
};

const normalizePayload = (aPayload: unknown): Result<NormalizedPayload> => {
    if (!isPlainObject(aPayload)) return fail('payload is required', { code: 'payload-required' });
    if (!Array.isArray(aPayload.tags)) return fail('payload.tags is required', { code: 'tags-required' });
    if (aPayload.tags.length < 1) return fail('payload.tags must not be empty', { code: 'tags-empty' });
    if (aPayload.tags.length > PANEL_TAG_LIMIT) return fail(`payload.tags supports up to ${PANEL_TAG_LIMIT} tags`, { code: 'tag-limit', params: { limit: PANEL_TAG_LIMIT } });

    const sRange = normalizeRange(aPayload.range);
    if (!sRange.ok) return sRange;

    const sTags: PanelSeriesDefinition[] = [];
    for (let sIndex = 0; sIndex < aPayload.tags.length; sIndex += 1) {
        const sTag = normalizeTag(aPayload.tags[sIndex], sIndex);
        if (!sTag.ok) return sTag;
        sTags.push(sTag.value);
    }

    // One chart, one x-axis. A payload naming both a datetime base and a numeric one describes a
    // board that cannot be drawn, and the board already refuses this combination once it is open —
    // refusing it at the door names the sender instead of the board.
    if (hasMixedXAxisValueKinds(sTags)) return fail(MIXED_X_AXIS_KIND_WARNING, { code: 'mixed-axis' });

    // The columns are the authority on which axis this board has: the payload states the base
    // column's own type, and every other reader in Tag Analyzer derives the axis from exactly this
    // predicate. The range only gets to agree or be rejected.
    const sIsNumericBase = isNumericBaseTimeSourceColumns(sTags[0].sourceColumns);

    // The check the 1970 board was missing. Both windows are finite numbers, so neither side can
    // catch this alone — only holding the range and the columns together can.
    if (sIsNumericBase && sRange.value.kind === 'time') {
        return fail('range must be numeric when the base column is not a datetime column', { code: 'range-needs-number' });
    }
    if (!sIsNumericBase && sRange.value.kind === 'numeric') {
        return fail('range must be a time range when the base column is a datetime column', { code: 'range-needs-time' });
    }

    return ok({
        title: optionalText(aPayload.title) || 'TAG ANALYZER',
        range: sRange.value,
        tags: sTags,
        isNumericBase: sIsNumericBase,
    });
};

function formatBridgeRangeInputValue(value: string | number): string {
    return typeof value === 'number'
        ? new Date(value).toISOString()
        : value;
}

const EMPTY_BRIDGE_RANGE: RangeExpressionInput = { start: '', end: '' };

/**
 * The window as the board's range input.
 *
 * The `absent` defaults differ per axis and that asymmetry is real, not an oversight: `now-1h ~ now`
 * is the sensible opening window for a time board, and there is no numeric equivalent — a distance
 * axis has no "now" to count back from, and inventing `0 ~ 1` would be a claim about the data. A
 * numeric board with no stated window opens blank and waits, exactly as `createDefaultTazBoard`
 * leaves it when the range it was handed is not usable.
 */
function resolveBridgeRangeInput(range: NormalizedRange, isNumericBase: boolean): RangeExpressionInput {
    if (range.kind === 'absent') {
        return isNumericBase ? EMPTY_BRIDGE_RANGE : { start: 'now-1h', end: 'now' };
    }
    if (range.kind === 'numeric') {
        return { start: String(range.min), end: String(range.max) };
    }
    return {
        start: formatBridgeRangeInputValue(range.min),
        end: formatBridgeRangeInputValue(range.max),
    };
}

const isOpenTagAnalyzerMessage = (aData: unknown, aAppName = TAG_ANALYZER_BRIDGE_APP_NAME): aData is TagAnalyzerBridgeMessage => {
    if (!isPlainObject(aData)) return false;
    return (
        aData.source === NEO_PACKAGE_MESSAGE_SOURCE &&
        aData.type === OPEN_TAG_ANALYZER_MESSAGE_TYPE &&
        aData.version === OPEN_TAG_ANALYZER_MESSAGE_VERSION &&
        aData.appName === aAppName
    );
};
