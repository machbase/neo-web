import type { Issue, ExternalError } from '@/utils/domainIssue';
import { getId } from '@/utils';
import { createEmptyTazDocument } from '@/features/tabs/codecs/tazCodec';
import {
    createNewPanelInfo,
    DEFAULT_NEW_PANEL_TITLE,
    type PanelEChartType,
    type PanelInfo,
} from '../panel/panelModel';
import { formatAbsoluteTime } from '../format/timeFormat';
import { formatNumericValue } from '../rangeExpression/expressionFormat';
import {
    type RangeExpressionInput,
    type AxisRange,
} from '../rangeExpression/rangeModel';
import {
    assertValidPanelSeriesIdentifiers,
    createPanelSeriesDefinition,
    isNumericBaseTimeSourceColumns,
    PanelSeriesCalculationMode,
    type PanelSeriesDefinition,
    type PanelSeriesSourceColumns,
} from '../seriesModel';

export type BoardInfo = {
    /** Runtime tab ID. The file's id lives in documentId, even after Save As. */
    id: string;
    /** The shared New tab can supply a blank board before its first mount. */
    documentId?: string;
    versionFloor?: '2.1.0' | '2.2.0';
    type: string;
    name: string;
    path: string;
    code: unknown;
    panels: PanelInfo[];
    boardTimeRange: RangeExpressionInput;
    boardNumericRange: RangeExpressionInput;
    savedCode: string | false;
    version?: string;
    loadWarning?: Issue<'outdated-format', { version: string }> | ExternalError;
    /** Panels in the file that could not be read (#1547): shown as error cards, written back unchanged on save. */
    unreadablePanels?: UnreadableTazPanel[];
};

/** A saved panel the loader could not decode, kept exactly as it was in the file. */
export type UnreadableTazPanel = {
    /** Its position in the file's panel list, where it is written back. */
    index: number;
    raw: unknown;
    error: string;
    localError?: import('../persistence/tazPanelError').TazPanelErrorInfo;
};

export function createDefaultTazBoard(
    options: TagAnalyzerDefaultBoardOptions,
): BoardInfo {
    const sIsNumericRange = isNumericBaseTimeSourceColumns(
        options.sourceColumns,
    );
    const sMainRange = resolveDefaultMainRange(
        options.timeRange,
        options.sourceColumns,
    );

    return createTazBoardFromSeries({
        id: getId(),
        path: '',
        name: 'TAG ANALYZER',
        chartTitle: DEFAULT_NEW_PANEL_TITLE,
        seriesList: [
            createPanelSeriesDefinition({
                key: getId(),
                table: options.table,
                tagName: options.tag,
                calculationMode: PanelSeriesCalculationMode.Average,
                columns: options.sourceColumns,
            }),
        ],
        boardTimeRange: sIsNumericRange
            ? { start: '', end: '' }
            : { ...sMainRange },
        boardNumericRange: sIsNumericRange
            ? { ...sMainRange }
            : { start: '', end: '' },
        mainRange: sMainRange,
    });
}

export function createTazBoardFromTimeRange(
    options: CreateTazBoardFromTimeRangeOptions,
): BoardInfo {
    const { timeRange, ...boardOptions } = options;

    return createTazBoardFromSeries({
        ...boardOptions,
        boardTimeRange: { ...timeRange },
        boardNumericRange: { start: '', end: '' },
        mainRange: { ...timeRange },
    });
}

export function createTazBoardFromSeries(
    options: CreateTazBoardFromSeriesOptions,
): BoardInfo {
    const {
        seriesList,
        chartTitle,
        chartType = 'Line',
        boardTimeRange,
        boardNumericRange,
        mainRange,
        ...boardIdentity
    } = options;

    seriesList.forEach(assertValidPanelSeriesIdentifiers);

    return {
        ...createEmptyTazDocument(),
        ...boardIdentity,
        type: 'taz',
        boardTimeRange,
        boardNumericRange,
        panels: [
            {
                ...createNewPanelInfo(seriesList, chartTitle, chartType),
                time: {
                    rangeInput: mainRange,
                    useLastViewedRange: false,
                    lastViewedRange: undefined,
                },
            },
        ],
        code: '',
        savedCode: false,
    };
}

// -------------------- Local --------------------

type TagAnalyzerDefaultBoardOptions = {
    tag: string;
    timeRange: AxisRange;
    table: string;
    sourceColumns: PanelSeriesSourceColumns;
};

type TazBoardCreationOptions = {
    id: string;
    name: string;
    path: string;
    chartTitle: string;
    chartType?: PanelEChartType;
    seriesList: PanelSeriesDefinition[];
};

type CreateTazBoardFromTimeRangeOptions = TazBoardCreationOptions & {
    timeRange: RangeExpressionInput;
};

type CreateTazBoardFromSeriesOptions = TazBoardCreationOptions & {
    boardTimeRange: RangeExpressionInput;
    boardNumericRange: RangeExpressionInput;
    mainRange: RangeExpressionInput;
};

function resolveDefaultMainRange(
    timeRange: AxisRange,
    sourceColumns: PanelSeriesSourceColumns,
): RangeExpressionInput {
    const sFormatValue = isNumericBaseTimeSourceColumns(sourceColumns)
        ? formatNumericValue
        : formatAbsoluteTime;
    return {
        start: sFormatValue(timeRange.start),
        end: sFormatValue(timeRange.end),
    };
}
