import { useTranslation } from 'react-i18next';
import { Duplicate } from '@/assets/icons/Icon';
import { Button, Checkbox, Dropdown } from '@/design-system/components';
import {
    clonePanelYAxis,
    isValueRangeInvalid,
    type PanelAxes,
    type PanelYAxis,
} from '../../panelModel';
import {
    getPanelSeriesDisplayColor,
    getPanelSeriesDisplayName,
    type PanelSeriesDefinition,
} from '../../../seriesModel';

import { NumberInput } from './TabControls';
import { Inline, Section, Stack, Text } from '../../../ui/Presentation';
import styles from '../PanelEditorTab.module.scss';
import controls from '../../../ui/Controls.module.scss';

export default function EditorAxesTab({
    pAxesConfig,
    pTagSet,
    pOnChangeAxesConfig,
    pOnChangeTagSet,
    pIsActive,
}: {
    pAxesConfig: PanelAxes;
    pTagSet: PanelSeriesDefinition[];
    pOnChangeAxesConfig: (config: PanelAxes) => void;
    pOnChangeTagSet: (tagSet: PanelSeriesDefinition[]) => void;
    pIsActive: boolean;
}) {
    const { t } = useTranslation();
    if (!pIsActive) return null;
    const patchAxis = <K extends AxisKey>(key: K, patch: Partial<PanelAxes[K]>) =>
        pOnChangeAxesConfig({ ...pAxesConfig, [key]: { ...pAxesConfig[key], ...patch } });
    const patchYAxis = (key: YAxisKey, patch: Partial<PanelYAxis>) =>
        patchAxis(key, patch);
    const setRightEnabled = (checked: boolean) => {
        if (!checked) {
            pOnChangeTagSet(pTagSet.map((tag) => ({ ...tag, useSecondaryAxis: false })));
        }
        patchAxis('rightY', { enabled: checked });
    };
    const copyLeftYAxisToRight = () =>
        patchYAxis('rightY', clonePanelYAxis(pAxesConfig.leftY));
    const setSeriesAxis = (seriesKey: string, useSecondaryAxis: boolean) =>
        pOnChangeTagSet(
            pTagSet.map((item) =>
                item.key === seriesKey ? { ...item, useSecondaryAxis } : item,
            ),
        );
    const renderRange = (
        axisKey: YAxisKey,
        axis: PanelYAxis,
        rangeKey: RangeKey,
        label: string,
    ) => {
        const error = isValueRangeInvalid(axis[rangeKey]);
        const setEdge = (edge: 'min' | 'max', value: number | undefined) =>
            patchYAxis(axisKey, { [rangeKey]: { ...axis[rangeKey], [edge]: value } });

        return (
            <Stack key={rangeKey} gap={4} data-testid={rangeKey}>
                <Inline>
                    <Text variant="label" tone="muted" weight="medium">{label}</Text>
                    <NumberInput
                        data-testid="min"
                        value={axis[rangeKey].min}
                        error={error}
                        placeholder={t('tag-editor.auto.label')}
                        onChange={(value) => setEdge('min', value)}
                        width="compact"
                    />
                    <Text variant="label" tone="muted">~</Text>
                    <NumberInput
                        data-testid="max"
                        value={axis[rangeKey].max}
                        error={error}
                        placeholder={t('tag-editor.auto.label')}
                        onChange={(value) => setEdge('max', value)}
                        width="compact"
                    />
                </Inline>
                {error && (
                    <Text variant="caption" tone="danger">
                        {t('tag-editor.range-error.label')}
                    </Text>
                )}
            </Stack>
        );
    };
    const renderThreshold = (
        axisKey: YAxisKey,
        axis: PanelYAxis,
        thresholdKey: ThresholdKey,
        label: string,
    ) => {
        const threshold = axis[thresholdKey];

        return (
            <Inline key={thresholdKey} wrap data-testid={thresholdKey}>
                <Checkbox
                    data-testid="enabled"
                    checked={threshold.enabled}
                    onChange={(event) =>
                        patchYAxis(axisKey, {
                            [thresholdKey]: { ...threshold, enabled: event.target.checked },
                        })
                    }
                    label={label}
                    size="sm"
                />
                <NumberInput
                    data-testid="value"
                    disabled={!threshold.enabled}
                    value={threshold.value}
                    onChange={(value) =>
                        patchYAxis(axisKey, { [thresholdKey]: { ...threshold, value } })
                    }
                    width="threshold"
                />
            </Inline>
        );
    };
    const renderRightAxisSeries = () => (
        <Stack gap={8}>
            <Dropdown.Root
                options={pTagSet
                    .filter((item) => !item.useSecondaryAxis)
                    .map((item) => ({
                        value: item.key,
                        testId: `right-axis-series-option-${encodeURIComponent(item.key)}`,
                        label: getPanelSeriesDisplayName(item),
                    }))}
                value="none"
                onChange={(value) => value !== 'none' && setSeriesAxis(value, true)}
            >
                <Dropdown.Trigger data-testid="add-series" className={`${controls.control} ${styles.rightAxisTrigger}`} />
                <Dropdown.Menu>
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
            <Stack gap={8}>
                {pTagSet.filter((item) => item.useSecondaryAxis).map((item) => (
                    <button
                        key={item.key}
                        data-testid={`series-${encodeURIComponent(item.key)}`}
                        type="button"
                        onClick={() => setSeriesAxis(item.key, false)}
                        className={`${controls.chip} ${controls.selectable}`}
                        style={{
                            borderLeft: `solid 2px ${getPanelSeriesDisplayColor(
                                item,
                                Math.max(pTagSet.findIndex((series) => series.key === item.key), 0),
                            )}`,
                        }}
                    >
                        <span>{getPanelSeriesDisplayName(item)}</span>
                    </button>
                ))}
            </Stack>
        </Stack>
    );
    const renderYAxis = (title: string, axisKey: YAxisKey) => {
        const axis = pAxesConfig[axisKey];
        const disabled = axisKey === 'rightY' && !pAxesConfig.rightY.enabled;

        return (
            <Section
                testId={`axis-${axisKey}`}
                title={title}
                density="compact"
                className={styles.axisSubgroup}
                headerAddon={axisKey === 'rightY' ? (
                    <Inline gap={4}>
                        <Checkbox
                            data-testid="enable-axis"
                            checked={pAxesConfig.rightY.enabled}
                            onChange={(event) => setRightEnabled(event.target.checked)}
                            label={t('tag-editor.enable.label')}
                            aria-label={t('tag-editor.enable-right.label')}
                            size="sm"
                        />
                        {pAxesConfig.rightY.enabled && (
                            <Button
                                data-testid="copy-left-axis"
                                type="button"
                                variant="ghost"
                                size="xsm"
                                isToolTip
                                toolTipContent={t('tag-editor.copy-left.label')}
                                aria-label={t('tag-editor.copy-left.label')}
                                icon={<Duplicate size={14} />}
                                onClick={copyLeftYAxisToRight}
                            />
                        )}
                    </Inline>
                ) : undefined}
            >
                {disabled ? (
                    <Text as="p" variant="caption" tone="muted">
                        {t('tag-editor.enable-hint.label')}
                    </Text>
                ) : (
                    <>
                        {AXIS_FLAGS.map((field) => (
                            <Checkbox
                                key={field}
                                data-testid={field}
                                checked={axis[field]}
                                onChange={(event) =>
                                    patchYAxis(axisKey, {
                                        [field]: event.target.checked,
                                    })
                                }
                                label={t(field === 'showTickline' ? 'tag-editor.y-tick.label' : `tag-editor.${field}.label`)}
                                size="sm"
                            />
                        ))}
                        {RANGES.map((rangeKey) =>
                            renderRange(axisKey, axis, rangeKey, t(`tag-editor.${rangeKey}.label`)),
                        )}
                        <Inline wrap>
                            {THRESHOLDS.map((thresholdKey) =>
                                renderThreshold(
                                    axisKey,
                                    axis,
                                    thresholdKey,
                                    t(`tag-editor.${thresholdKey}.label`),
                                ),
                            )}
                        </Inline>
                        {axisKey === 'rightY' && renderRightAxisSeries()}
                    </>
                )}
            </Section>
        );
    };

    return (
        <div className={styles.axesGrid}>
            <Section
                title={t('tag-editor.y-axes.label')}
                gap={8}
            >
                <div className={`${controls.twoColumns} ${styles.yAxesGroup}`}>
                    {renderYAxis(t('tag-editor.left-y.label'), 'leftY')}
                    {renderYAxis(t('tag-editor.right-y.label'), 'rightY')}
                </div>
            </Section>
            <Section title={t('tag-editor.x-axis.label')} gap={8} testId="axis-x">
                <Checkbox
                    data-testid="showTickline"
                    checked={pAxesConfig.x.showTickline}
                    onChange={(event) =>
                        patchAxis('x', { showTickline: event.target.checked })
                    }
                    label={t('tag-editor.x-tick.label')}
                    size="sm"
                />
            </Section>
        </div>
    );
}

// -------------------- Local --------------------

type AxisKey = keyof Pick<PanelAxes, 'x' | 'leftY' | 'rightY'>;
type YAxisKey = 'leftY' | 'rightY';
type RangeKey = 'valueRange' | 'rawValueRange';
type ThresholdKey = 'upperControlLimit' | 'lowerControlLimit';

const AXIS_FLAGS = [
    'zeroBase',
    'showTickline',
] as const;
const RANGES = [
    'valueRange',
    'rawValueRange',
] as const;
const THRESHOLDS = [
    'lowerControlLimit',
    'upperControlLimit',
] as const;
