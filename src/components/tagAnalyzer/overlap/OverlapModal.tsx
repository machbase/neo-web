import { showTranslatedToast } from '@/i18n/LiveText';
import './OverlapModal.scss';
import { EChart } from '@/components/chart/EChart';
import {
    MdOutlineStackedLineChart,
    Refresh,
    VscChevronLeft,
    VscChevronRight,
} from '@/assets/icons/Icon';
import { useMemo, useState } from 'react';
import { useThemeVersion } from '@/design-system/theme';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/design-system/components/Modal';
import { Button, Dropdown, Input, Page, Toast } from '@/design-system/components';
import { formatAxisRange } from '../format/axisFormat';
import {
    getTimeUnitMilliseconds,
    TimeUnit,
} from '../rangeExpression/intervalResolver';
import type { AxisRange } from '../rangeExpression/rangeModel';
import { shiftRange } from '../rangeExpression/rangeArithmetic';
import {
    buildOverlapChartOption,
    formatOverlapElapsedDurationLabel,
    type OverlapChartSeriesGroup,
    type OverlapPanelInput,
} from './overlapModel';
import { useOverlapData } from './useOverlapData';
import { localizeOverlapLoadError } from './localizeOverlapError';
import { localizeSeriesError } from '../format/localizeSeriesError';
import { recolorTagAnalyzerOption, resolveTagAnalyzerChartColors } from '../chart/chartThemeColors';
import { Inline, Stack, Surface, Text } from '../ui/Presentation';
import controls from '../ui/Controls.module.scss';

export default function OverlapModal({
    initialPanels,
    isNumericXAxis,
    includeZeroInYAxisRange,
    onClose,
}: OverlapModalProps): JSX.Element {
    const { t, i18n } = useTranslation();
    const {
        seriesGroups,
        isLoading,
        loadError,
        refreshOverlapData,
        shiftPanelRange,
    } = useOverlapData(initialPanels, {
        onSeriesErrors: (errors) => {
            const seen = new Set<string>();
            for (const error of errors) {
                const message = localizeSeriesError(error, i18n.t.bind(i18n));
                if (seen.has(message)) continue;
                seen.add(message);
                showTranslatedToast(Toast.error, t => localizeSeriesError(error, t));
            }
        },
        onLoadError: (error) => {
            showTranslatedToast(Toast.error, t => localizeOverlapLoadError(error, t));
        },
    });

    // the panel charts' colours under the theme, as the panels themselves get them (chartThemeColors)
    const themeVersion = useThemeVersion();
    const themeColors = useMemo(() => resolveTagAnalyzerChartColors(), [themeVersion]);
    const option = recolorTagAnalyzerOption(
        buildOverlapChartOption(seriesGroups, includeZeroInYAxisRange, isNumericXAxis),
        themeColors,
    );

    return (
        <Modal.Root
            data-testid="tag-analyzer-overlap-dialog"
            isOpen={true}
            onClose={onClose}
            size="lg"
            style={{ height: 'auto', maxHeight: '80vh' }}
        >
            <Modal.Header>
                <Modal.Title>
                    <MdOutlineStackedLineChart size={16} />
                    <span>{t('overlap.header.title')}</span>
                </Modal.Title>
                <Modal.Close data-testid="tag-analyzer-overlap-close" />
            </Modal.Header>
            <Modal.Body>
                <Page.ContentBlock pHoverNone>
                    <Button
                        data-testid="tag-analyzer-overlap-refresh"
                        variant="secondary"
                        size="xsm"
                        icon={<Refresh size={12} />}
                        disabled={isLoading}
                        onClick={refreshOverlapData}
                        isToolTip
                        toolTipContent={t('overlap.refresh.label')}
                        aria-label={t('overlap.refresh.label')}
                    />
                    <div
                        data-testid="tag-analyzer-overlap-chart"
                        role="region"
                        aria-label={t('overlap.chart.label')}
                        aria-busy={isLoading}
                    >
                        {isLoading ? (
                            <Page.ContentText pContent={t('overlap.loading.label')} />
                        ) : loadError ? (
                            <Page.ContentText pContent={localizeOverlapLoadError(loadError, t)} />
                        ) : !option ? (
                            <Page.ContentText pContent={t('overlap.empty.label')} />
                        ) : (
                            <EChart
                                data-testid="viewport-surface"
                                option={option}
                                notMerge
                                lazyUpdate
                                style={{ width: '100%', height: 300 }}
                                opts={{ renderer: 'canvas' }}
                            />
                        )}
                    </div>
                    <Stack gap={8} className="overlap-modal__shift-list">
                        {seriesGroups.map((seriesGroup) => (
                            <OverlapPanelRow
                                key={seriesGroup.panelKey}
                                seriesGroup={seriesGroup}
                                isNumericXAxis={isNumericXAxis}
                                onShiftRange={shiftPanelRange}
                            />
                        ))}
                    </Stack>
                </Page.ContentBlock>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel data-testid="close-button">{t('overlap.close.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
}

// -------------------- Local --------------------

const OVERLAP_SHIFT_UNIT_OPTIONS = [
    { value: TimeUnit.Millisecond, testId: 'tag-analyzer-overlap-shift-unit-millisecond' },
    { value: TimeUnit.Second, testId: 'tag-analyzer-overlap-shift-unit-sec' },
    { value: TimeUnit.Minute, testId: 'tag-analyzer-overlap-shift-unit-min' },
    { value: TimeUnit.Hour, testId: 'tag-analyzer-overlap-shift-unit-hour' },
    { value: TimeUnit.Day, testId: 'tag-analyzer-overlap-shift-unit-day' },
] as const;

type OverlapShiftUnit = (typeof OVERLAP_SHIFT_UNIT_OPTIONS)[number]['value'];

function localizeOverlapUnit(unit: OverlapShiftUnit, t: TFunction): string {
    switch (unit) {
        case TimeUnit.Millisecond:
            return t('overlap.unit.millisecond.label');
        case TimeUnit.Second:
            return t('overlap.unit.sec.label');
        case TimeUnit.Minute:
            return t('overlap.unit.min.label');
        case TimeUnit.Hour:
            return t('overlap.unit.hour.label');
        case TimeUnit.Day:
            return t('overlap.unit.day.label');
    }
}

type OverlapModalProps = {
    initialPanels: OverlapPanelInput[];
    isNumericXAxis: boolean;
    includeZeroInYAxisRange: boolean;
    onClose: () => void;
};

function OverlapPanelRow({
    seriesGroup,
    isNumericXAxis,
    onShiftRange,
}: {
    seriesGroup: OverlapChartSeriesGroup;
    isNumericXAxis: boolean;
    onShiftRange: (panelKey: string, delta: number) => void;
}): JSX.Element {
    const { t } = useTranslation();
    const [shiftAmount, setShiftAmount] = useState('1');
    const [shiftUnit, setShiftUnit] = useState(TimeUnit.Second);

    function shiftPanelRange(direction: -1 | 1): void {
        const amount = Number(shiftAmount);
        const delta = (isNumericXAxis
            ? amount
            : getTimeUnitMilliseconds(shiftUnit, amount)) * direction;
        if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(delta)) {
            showTranslatedToast(Toast.error, t => t('overlap.shift-error.error'));
            return;
        }
        if (delta === 0) return;

        if (!Number.isFinite(seriesGroup.shiftValue + delta)) {
            showTranslatedToast(Toast.error, t => t('overlap.shift-error.error'));
            return;
        }
        onShiftRange(seriesGroup.panelKey, delta);
    }

    return (
        <Surface variant="inset" density="compact"
            className="overlap-modal__shift-row"
            data-testid={`tag-analyzer-overlap-panel-${encodeURIComponent(seriesGroup.panelKey)}`}
        >
            <div className="overlap-modal__shift-text">
                <Text variant="caption" tone="default" weight="semibold" truncate>
                    {seriesGroup.name}
                </Text>
                <Text variant="caption" tone="secondary">{t('overlap.original.label')}</Text>
                <Text variant="caption" tone="secondary" truncate
                    data-testid="original-range"
                >
                    {formatOverlapRange(
                        seriesGroup.sourceRange,
                        isNumericXAxis,
                        false,
                    )}
                </Text>
                <Text variant="caption" tone="secondary">{t('overlap.altered.label')}</Text>
                <Text variant="caption" tone="secondary" truncate
                    data-testid="altered-range"
                >
                    {formatOverlapRange(
                        shiftRange(seriesGroup.alignedRange, seriesGroup.shiftValue),
                        isNumericXAxis,
                        true,
                    )}
                </Text>
            </div>
            <Inline gap={4}>
                <Button
                    data-testid="shift-left"
                    variant="secondary"
                    size="xsm"
                    icon={<VscChevronLeft size={14} />}
                    onClick={() => shiftPanelRange(-1)}
                    isToolTip
                    toolTipContent={t('overlap.shift-left.label')}
                    aria-label={t('overlap.shift-left-aria.aria-label', { name: seriesGroup.name })}
                />
                <Input
                    data-testid="shift-amount"
                    aria-label={t('overlap.amount-aria.aria-label', { name: seriesGroup.name })}
                    type="number"
                    min={0}
                    step="any"
                    size="sm"
                    value={shiftAmount}
                    onChange={(event) => setShiftAmount(event.target.value)}
                    style={{ width: 88 }}
                />
                {!isNumericXAxis && (
                    <Dropdown.Root
                        options={OVERLAP_SHIFT_UNIT_OPTIONS.map((option) => ({ ...option, label: localizeOverlapUnit(option.value, t) }))}
                        value={shiftUnit}
                        onChange={(unit) => setShiftUnit(unit as TimeUnit)}
                        style={{ width: 72 }}
                    >
                        <Dropdown.Trigger data-testid="shift-unit" className={controls.control} />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                )}
                <Button
                    data-testid="shift-right"
                    variant="secondary"
                    size="xsm"
                    icon={<VscChevronRight size={14} />}
                    onClick={() => shiftPanelRange(1)}
                    isToolTip
                    toolTipContent={t('overlap.shift-right.label')}
                    aria-label={t('overlap.shift-right-aria.aria-label', { name: seriesGroup.name })}
                />
            </Inline>
        </Surface>
    );
}

function formatOverlapRange(
    range: AxisRange,
    isNumericXAxis: boolean,
    useElapsedTime: boolean,
): string {
    if (useElapsedTime && !isNumericXAxis) {
        return `${formatOverlapElapsedDurationLabel(
            range.start,
        )} ~ ${formatOverlapElapsedDurationLabel(range.end)}`;
    }

    const { start, end } = formatAxisRange(range, isNumericXAxis);
    return `${start} ~ ${end}`;
}
