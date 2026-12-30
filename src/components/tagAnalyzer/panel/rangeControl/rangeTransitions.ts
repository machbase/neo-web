import type { RangeState } from './rangeControlModel';
import {
    createRangeFromCenterAndWidth,
    fitRangeWithinBounds,
    getEnclosingRange,
    getRangeCenter,
    getRangeWidth,
    isRangeWithin,
    shiftRange,
} from '../../rangeExpression/rangeArithmetic';
import type { AxisKind, AxisRange } from '../../rangeExpression/rangeModel';

export type RangeButtonAction =
    | 'zoom-in-small'
    | 'zoom-in-large'
    | 'zoom-out-small'
    | 'zoom-out-large'
    | 'focus'
    | 'shift-main-left'
    | 'shift-main-right'
    | 'shift-navigator-left'
    | 'shift-navigator-right';

export type RangeChange =
    | { type: 'main'; range: AxisRange }
    | { type: 'navigator'; range: AxisRange }
    | { type: 'replace'; range: RangeState };

/** Keep integer-ms time windows on integer ms during ratio/pixel chart interactions
 *  so ordinary zoom/pan never invents sub-ms fractions that disable calendar formatting.
 *  Sub-second windows and sub-ms data keep full floating-point precision. */
export function snapTimeRangeForInteraction(
    next: AxisRange,
    source: AxisRange,
    axisKind?: AxisKind,
): AxisRange {
    if (
        axisKind !== 'time' ||
        !Number.isInteger(source.start) ||
        !Number.isInteger(source.end) ||
        getRangeWidth(next) < TIME_INTERACTION_SNAP_MIN_WIDTH_MS
    ) {
        return next;
    }
    const start = Math.round(next.start);
    const end = Math.round(next.end);
    return start < end ? { start, end } : next;
}

export function enforceNavigatorTrackWidth(
    range: RangeState,
    navigatorTrackWidth: number,
    fixedRange: 'main' | 'navigator',
    axisKind?: AxisKind,
): RangeState {
    const mainRangeWidth = getRangeWidth(range.mainRange);
    const navigatorRangeWidth = getRangeWidth(range.navigatorRange);
    const minimumPixelWidth = Math.min(
        MINIMUM_SELECTION_WIDTH_PX,
        navigatorTrackWidth,
    );

    if (
        (mainRangeWidth * navigatorTrackWidth) / navigatorRangeWidth >=
        minimumPixelWidth
    ) {
        return range;
    }

    if (fixedRange === 'main') {
        const targetPixelWidth = Math.min(
            TARGET_SELECTION_WIDTH_PX,
            navigatorTrackWidth,
        );
        const navigatorWidth = Math.max(
            mainRangeWidth,
            (mainRangeWidth * navigatorTrackWidth) / targetPixelWidth,
        );

        return {
            mainRange: range.mainRange,
            navigatorRange: getEnclosingRange(
                range.mainRange,
                snapTimeRangeForInteraction(
                    createRangeFromCenterAndWidth(
                        getRangeCenter(range.mainRange),
                        navigatorWidth,
                    ),
                    range.navigatorRange,
                    axisKind,
                ),
            ),
        };
    }

    const targetMainRatio = Math.min(
        Math.max(
            INITIAL_MAIN_RANGE_WIDTH_RATIO,
            Math.min(TARGET_SELECTION_WIDTH_PX, navigatorTrackWidth) /
                navigatorTrackWidth,
        ),
        1,
    );
    const mainRange = fitRangeWithinBounds(
        snapTimeRangeForInteraction(
            createRangeFromCenterAndWidth(
                getRangeCenter(range.mainRange),
                navigatorRangeWidth * targetMainRatio,
            ),
            range.mainRange,
            axisKind,
        ),
        range.navigatorRange,
    );

    return {
        mainRange,
        navigatorRange: range.navigatorRange,
    };
}

export function resolveButtonPress(
    range: RangeState,
    action: RangeButtonAction,
    axisKind?: AxisKind,
): RangeState {
    switch (action) {
        case 'shift-main-left':
        case 'shift-main-right': {
            const mainRange = snapTimeRangeForInteraction(
                shiftRange(
                    range.mainRange,
                    getRangeWidth(range.mainRange) *
                        MAIN_RANGE_SHIFT_RATIO *
                        (action === 'shift-main-left' ? -1 : 1),
                ),
                range.mainRange,
                axisKind,
            );
            let navigatorRange = range.navigatorRange;

            if (mainRange.start < navigatorRange.start) {
                navigatorRange = shiftRange(
                    navigatorRange,
                    mainRange.start - navigatorRange.start,
                );
            } else if (mainRange.end > navigatorRange.end) {
                navigatorRange = shiftRange(
                    navigatorRange,
                    mainRange.end - navigatorRange.end,
                );
            }

            return resolveRangeChange(range, {
                type: 'replace',
                range: { mainRange, navigatorRange },
            });
        }
        case 'shift-navigator-left':
        case 'shift-navigator-right':
            return resolveRangeChange(range, {
                type: 'navigator',
                range: snapTimeRangeForInteraction(
                    shiftRange(
                        range.navigatorRange,
                        getRangeWidth(range.navigatorRange) *
                            NAVIGATOR_RANGE_SHIFT_RATIO *
                            (action === 'shift-navigator-left' ? -1 : 1),
                    ),
                    range.navigatorRange,
                    axisKind,
                ),
            });
        case 'zoom-in-small':
        case 'zoom-in-large':
        case 'zoom-out-small':
        case 'zoom-out-large': {
            const widthRatio = action === 'zoom-in-small'
                ? 0.5
                : action === 'zoom-in-large'
                  ? 0.25
                  : action === 'zoom-out-small'
                    ? 2
                    : 4;
            const nextMainRange = snapTimeRangeForInteraction(
                createRangeFromCenterAndWidth(
                    getRangeCenter(range.mainRange),
                    getRangeWidth(range.mainRange) * widthRatio,
                ),
                range.mainRange,
                axisKind,
            );
            if (
                !Number.isFinite(nextMainRange.start) ||
                !Number.isFinite(nextMainRange.end) ||
                nextMainRange.start >= nextMainRange.end
            ) {
                return range;
            }

            return resolveRangeChange(range, {
                type: 'main',
                range: nextMainRange,
            });
        }
        case 'focus':
            return resolveRangeChange(range, {
                type: 'replace',
                range: {
                    mainRange: snapTimeRangeForInteraction(
                        createRangeFromCenterAndWidth(
                            getRangeCenter(range.mainRange),
                            getRangeWidth(range.mainRange) *
                                FOCUS_MAIN_RANGE_WIDTH_RATIO,
                        ),
                        range.mainRange,
                        axisKind,
                    ),
                    navigatorRange: range.mainRange,
                },
            });
    }
}

export function resolveRangeChange(
    current: RangeState,
    change: RangeChange,
): RangeState {
    switch (change.type) {
        case 'main':
            return {
                mainRange: change.range,
                navigatorRange: isRangeWithin(
                    change.range,
                    current.navigatorRange,
                )
                    ? current.navigatorRange
                    : getEnclosingRange(
                          change.range,
                          current.navigatorRange,
                      ),
            };
        case 'navigator':
            return {
                mainRange: fitRangeWithinBounds(
                    current.mainRange,
                    change.range,
                ),
                navigatorRange: change.range,
            };
        case 'replace': {
            const { mainRange, navigatorRange } = change.range;

            return {
                mainRange,
                navigatorRange: isRangeWithin(mainRange, navigatorRange)
                    ? navigatorRange
                    : getEnclosingRange(mainRange, navigatorRange),
            };
        }
    }
}

// -------------------- Local --------------------

const MAIN_RANGE_SHIFT_RATIO = 0.3;
const NAVIGATOR_RANGE_SHIFT_RATIO = 0.1;
const FOCUS_MAIN_RANGE_WIDTH_RATIO = 0.2;
const INITIAL_MAIN_RANGE_WIDTH_RATIO = 0.25;
const MINIMUM_SELECTION_WIDTH_PX = 36;
const TARGET_SELECTION_WIDTH_PX = 40;
const TIME_INTERACTION_SNAP_MIN_WIDTH_MS = 1_000;
