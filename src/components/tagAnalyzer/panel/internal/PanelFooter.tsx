import './PanelFooter.scss';
import {
    MdCenterFocusStrong,
    VscChevronLeft,
    VscChevronRight,
} from '@/assets/icons/Icon';
import ZoomInTwo from '@/assets/image/btn_zoom in x2@3x.png';
import ZoomInFour from '@/assets/image/btn_zoom in x4@3x.png';
import ZoomOutTwo from '@/assets/image/btn_zoom out x2@3x.png';
import ZoomOutFour from '@/assets/image/btn_zoom out x4@3x.png';
import GlyphImage from '@/components/common/GlyphImage';
import { Button } from '@/design-system/components';
import { useTranslation } from 'react-i18next';
import {
    PANEL_CHART_LAYOUTS,
    PANEL_NAVIGATOR_GRID_SIDE,
} from '../../chart/chartLayout';
import { formatAxisRange } from '../../format/axisFormat';
import type { AxisRange } from '../../rangeExpression/rangeModel';
import type { RangeButtonAction } from '../rangeControl/rangeTransitions';
import { Inline, Text } from '../../ui/Presentation';
import controls from '../../ui/Controls.module.scss';

export function PanelFooter({
    pShowLegend,
    pNavigatorRange,
    pIsLoading,
    pOnRangeButtonPress,
    pIsNumericXAxis,
    pOnOpenNavigatorRangeModal,
}: {
    pShowLegend: boolean;
    pNavigatorRange: AxisRange | undefined;
    pIsLoading: boolean;
    pOnRangeButtonPress: (action: RangeButtonAction) => void;
    pIsNumericXAxis: boolean;
    pOnOpenNavigatorRangeModal: () => void;
}) {
    const { t } = useTranslation();
    const sLayout = PANEL_CHART_LAYOUTS[pShowLegend ? 'withLegend' : 'withoutLegend'];
    const sNavigatorSide = `${PANEL_NAVIGATOR_GRID_SIDE}px`;
    const sRangeUnavailable = pIsLoading || !pNavigatorRange;
    const sFormattedNavigatorRange = pNavigatorRange
        ? formatAxisRange(pNavigatorRange, pIsNumericXAxis)
        : { start: '', end: '' };
    const navigatorControls = [
        { key: 'zoom-in-large', tooltip: t('data-chart.zoom-in.label'), icon: <GlyphImage src={ZoomInFour} />, action: () => pOnRangeButtonPress('zoom-in-large') },
        { key: 'zoom-in-small', tooltip: t('data-chart.zoom-in.label'), icon: <GlyphImage src={ZoomInTwo} />, action: () => pOnRangeButtonPress('zoom-in-small') },
        { key: 'focus', tooltip: t('data-chart.focus.label'), icon: <MdCenterFocusStrong style={NAVIGATOR_BUTTON_ICON_STYLE} />, action: () => pOnRangeButtonPress('focus') },
        { key: 'zoom-out-small', tooltip: t('data-chart.zoom-out.label'), icon: <GlyphImage src={ZoomOutTwo} />, action: () => pOnRangeButtonPress('zoom-out-small') },
        { key: 'zoom-out-large', tooltip: t('data-chart.zoom-out.label'), icon: <GlyphImage src={ZoomOutFour} />, action: () => pOnRangeButtonPress('zoom-out-large') },
    ];

    return (
        <div
            className={`footer-form${pIsLoading ? ' is-loading' : ''}`}
            data-testid="footer"
        >
            {pIsLoading && (
                <Text variant="caption" tone="warning"
                    className="navigator-loading-indicator"
                    data-testid="navigator-loading"
                >
                    {t('panel-footer.loading.label')}
                </Text>
            )}
            <Inline gap={0} justify="center" style={{ top: `${sLayout.toolbarTop}px` }} className="toolbar-controls">
                <Button.Group className="navigator-toolbar">
                    {navigatorControls.map((control) => (
                        <Button
                            key={control.key}
                            data-testid={`navigator-${control.key}`}
                            size="icon"
                            variant="ghost"
                            isToolTip
                            toolTipContent={control.tooltip}
                            aria-label={control.tooltip}
                            icon={control.icon}
                            disabled={sRangeUnavailable}
                            onClick={control.action}
                        />
                    ))}
                </Button.Group>
            </Inline>
            <Inline gap={0} justify="between"
                style={{
                    top: `${sLayout.sliderTop + 1}px`,
                    left: sNavigatorSide,
                    right: sNavigatorSide,
                }}
                className="navigator-shift-controls"
            >
                <Button
                    data-testid="navigator-shift-backward"
                    size="xsm"
                    variant="ghost"
                    isToolTip
                    toolTipContent={t('panel-footer.backward.label')} aria-label={t('panel-footer.backward.label')}
                    icon={<VscChevronLeft size={16} />}
                    disabled={sRangeUnavailable}
                    onClick={() => pOnRangeButtonPress('shift-navigator-left')}
                />
                <Button
                    data-testid="navigator-shift-forward"
                    size="xsm"
                    variant="ghost"
                    isToolTip
                    toolTipContent={t('panel-footer.forward.label')} aria-label={t('panel-footer.forward.label')}
                    icon={<VscChevronRight size={16} />}
                    disabled={sRangeUnavailable}
                    onClick={() => pOnRangeButtonPress('shift-navigator-right')}
                />
            </Inline>
            <Inline gap={4} justify="between" style={{ top: `${sLayout.sliderTop + sLayout.sliderHeight + 4}px` }} className="range-labels">
                {NAVIGATOR_RANGE_BOUNDARIES.map((boundary) => (
                    <button
                        key={boundary}
                        data-testid={`navigator-range-${boundary}`}
                        type="button"
                        className={`${controls.textAction} range-label`}
                        title={t('panel-footer.range.label')}
                        disabled={sRangeUnavailable}
                        onClick={pOnOpenNavigatorRangeModal}
                    >
                        <Text>{sFormattedNavigatorRange[boundary]}</Text>
                    </button>
                ))}
            </Inline>
        </div>
    );
}

// -------------------- Local --------------------

const NAVIGATOR_BUTTON_ICON_STYLE = { width: '20px', height: '20px' };
const NAVIGATOR_RANGE_BOUNDARIES = ['start', 'end'] as const;
