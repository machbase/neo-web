import type { Issue } from '@/utils/domainIssue';
import {
    isValueRangeInvalid,
    type PanelInfo,
    type PanelYAxis,
} from '../panelModel';
import { getSeriesListAxisKind } from '../../seriesModel';
import { resolveRangeInput } from '../../rangeExpression/rangeInput';
import {
    isRangeExpressionEmpty,
    type AxisKind,
    type AxisRange,
    type RangeExpressionInput,
} from '../../rangeExpression/rangeModel';

export const PANEL_EDITOR_TABS = [
    'General',
    'Data',
    'Data Setting',
    'Axes',
    'Display',
    'Range',
] as const;
export type PanelEditorTab = (typeof PANEL_EDITOR_TABS)[number];

type EditorIssue = Issue<'title' | 'series' | 'mixed-axis' | 'axis-change' | 'data-settings' | 'axes' | 'display' | 'range'>;
type NumberIssue = Issue<'number-required' | 'opacity-range' | 'non-negative'>;
export const X_AXIS_KIND_CHANGE_WARNING = { code: 'axis-change' } as const satisfies EditorIssue;

export function validatePanelEditorDraft(
    { title, query, axes, display, time }: PanelInfo,
    context: {
        lockedAxisKind: AxisKind | undefined;
        dataRange: AxisRange;
        mainRange: AxisRange;
        navigatorRange?: AxisRange;
        referenceTimeMs: number;
    },
): Record<PanelEditorTab, EditorIssue | undefined> {
    const axisKind = getSeriesListAxisKind(query.tagSet);
    const dataMessage: EditorIssue | undefined = query.tagSet.length === 0
        ? { code: 'series' }
        : !axisKind
          ? { code: 'mixed-axis' }
          : context.lockedAxisKind && axisKind !== context.lockedAxisKind
            ? X_AXIS_KIND_CHANGE_WARNING
            : undefined;
    const validDensity = Object.values(display.pixelsPerTick).every(
        (value) => value === undefined || isValidPositiveNumber(value),
    );
    const validSampling = [display.mainChartSampling, display.rawNavigatorSampling].every(
        ({ enabled, sampleCount }) => !enabled || isValidPositiveNumber(sampleCount),
    );
    const validDisplay = DISPLAY_NUMBER_FIELDS.every(
        (field) => getDisplayNumberError(field, display[field]) === undefined,
    );
    const validMainRange = isEditorRangeValid(time.rangeInput, axisKind, context.dataRange, context.mainRange, context.referenceTimeMs);
    const validNavigatorRange = isEditorRangeValid(time.navigatorRangeInput, axisKind, context.dataRange, context.navigatorRange ?? context.dataRange, context.referenceTimeMs);

    return {
        General: title.trim() ? undefined : { code: 'title' },
        Data: dataMessage,
        'Data Setting': validDensity && validSampling
            ? undefined
            : { code: 'data-settings' },
        Axes: isYAxisValid(axes.leftY) && (!axes.rightY.enabled || isYAxisValid(axes.rightY))
            ? undefined
            : { code: 'axes' },
        Display: validDisplay ? undefined : { code: 'display' },
        Range: validMainRange && validNavigatorRange ? undefined : { code: 'range' },
    };
}

export function isEditorRangeValid(
    input: RangeExpressionInput | undefined,
    axisKind: AxisKind | undefined,
    dataRange: AxisRange,
    currentRange: AxisRange,
    referenceTimeMs = Date.now(),
): boolean {
    if (!axisKind || !input || isRangeExpressionEmpty(input)) return true;
    if (axisKind === 'numeric' && (!input.start.trim() || !input.end.trim())) return false;
    return resolveRangeInput(input, axisKind, dataRange, currentRange, referenceTimeMs) !== undefined;
}

export type DisplayNumberField = 'pointRadius' | 'fill' | 'stroke';

/** Fill is an opacity; line width and point radius are sizes. A blank field has no value to draw. */
export function getDisplayNumberError(
    field: DisplayNumberField,
    value: number | undefined,
): NumberIssue | undefined {
    if (value === undefined || !Number.isFinite(value)) return { code: 'number-required' };
    if (field === 'fill') return value >= 0 && value <= 1 ? undefined : { code: 'opacity-range' };
    return value >= 0 ? undefined : { code: 'non-negative' };
}

export function isValidPositiveNumber(value: number | undefined): value is number {
    return value !== undefined && Number.isFinite(value) && value > 0;
}

// -------------------- Local --------------------

const DISPLAY_NUMBER_FIELDS: DisplayNumberField[] = ['pointRadius', 'fill', 'stroke'];

function isYAxisValid(axis: PanelYAxis): boolean {
    return (
        !isValueRangeInvalid(axis.valueRange) &&
        !isValueRangeInvalid(axis.rawValueRange) &&
        [axis.lowerControlLimit, axis.upperControlLimit].every(
            ({ enabled, value }) => !enabled || Number.isFinite(value),
        )
    );
}
