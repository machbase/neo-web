import type en from '@/i18n/locales/en.json';
import { useTranslation } from 'react-i18next';
import { Checkbox, Input } from '@/design-system/components';
import {
    PANEL_DISPLAY_PRESETS,
    type PanelDisplay,
    type PanelEChartType,
} from '../../panelModel';
import { Inline, Section } from '../../../ui/Presentation';
import { PANEL_CHART_TYPES } from '../../chartTypeOptions';
import styles from '../PanelEditorTab.module.scss';
import controls from '../../../ui/Controls.module.scss';
import { getDisplayNumberError } from '../editorValidation';

export default function EditorDisplayTab({
    pDisplayConfig,
    pOnChangeDisplayConfig,
    pIsActive,
}: {
    pDisplayConfig: PanelDisplay;
    pOnChangeDisplayConfig: (config: PanelDisplay) => void;
    pIsActive: boolean;
}) {
    const { t } = useTranslation();
    if (!pIsActive) return null;
    const updateDisplayConfig = (patch: Partial<PanelDisplay>) => {
        pOnChangeDisplayConfig({ ...pDisplayConfig, ...patch });
    };

    const updateCustomStyle = (patch: Partial<PanelDisplay>) => {
        updateDisplayConfig({ ...patch, chartType: 'Custom' });
    };

    const changeChartType = (chartType: PanelEChartType) => {
        updateDisplayConfig({
            chartType,
            ...(chartType === 'Custom' ? {} : PANEL_DISPLAY_PRESETS[chartType]),
        });
    };

    return (
        <Inline gap={12} align="stretch" wrap>
            <Section
                title={t('tag-editor.preset.label')}
                className={styles.displayColumn}
                testId="editor-display-preset"
            >
                <Inline gap={8} wrap>
                    {CHART_TYPE_OPTIONS.map((option) => (
                        <button
                            key={option.type}
                            data-testid={`chart-type-${option.type}`}
                            type="button"
                            onClick={() => changeChartType(option.type)}
                            className={`${controls.selectable} ${styles.chartTypeOption} ${pDisplayConfig.chartType === option.type ? 'chartTypeOptionActive' : ''}`}
                            aria-pressed={pDisplayConfig.chartType === option.type}
                        >
                            {option.src ? (
                                <img
                                    className={pDisplayConfig.chartType === option.type ? 'chartTypeOptionActive' : undefined}
                                    src={option.src}
                                    alt={t(`tag-editor.${option.type}.label`)}
                                />
                            ) : t('tag-editor.custom.label')}
                        </button>
                    ))}
                </Inline>
            </Section>
            <Section
                title={t('tag-editor.chart-config.label')}
                className={styles.displayColumn}
                testId="editor-display-chart-config"
            >
                {DISPLAY_CHECKBOXES.map(({ field, forceCustom }) => (
                    <Checkbox
                        key={field}
                        data-testid={field}
                        checked={pDisplayConfig[field]}
                        onChange={(event) =>
                            (forceCustom ? updateCustomStyle : updateDisplayConfig)({
                                [field]: event.target.checked,
                            })
                        }
                        label={t(`tag-editor.${field}.label`)}
                        size="sm"
                    />
                ))}
                {DISPLAY_NUMBER_INPUTS.map(({ field }) => {
                    const key: keyof (typeof en)['tag-editor'] | undefined = getDisplayNumberError(field, pDisplayConfig[field])?.code;
                    return (
                        <Input
                            key={field}
                            data-testid={field}
                            label={t(`tag-editor.${field}.label`)}
                            labelPosition="left"
                            type="number"
                            value={
                                Number.isFinite(pDisplayConfig[field] ?? NaN)
                                    ? pDisplayConfig[field]
                                    : ''
                            }
                            onChange={(event) =>
                                updateCustomStyle({
                                    [field]:
                                        event.target.value === ''
                                            ? undefined
                                            : Number(event.target.value),
                                })
                            }
                            error={key && t(`tag-editor.${key}.error`)}
                            aria-invalid={key ? true : undefined}
                            size="md"
                            fullWidth
                        />
                    );
                })}
            </Section>
        </Inline>
    );
}

// -------------------- Local --------------------

const CHART_TYPE_OPTIONS = [
    ...PANEL_CHART_TYPES,
    { type: 'Custom', src: undefined, alt: 'Custom Chart' },
] as const;

const DISPLAY_CHECKBOXES = [
    { field: 'showPoint', forceCustom: true },
    { field: 'showLegend', forceCustom: false },
    { field: 'connectNulls', forceCustom: false },
] as const;

const DISPLAY_NUMBER_INPUTS = [
    { field: 'pointRadius' },
    { field: 'fill' },
    { field: 'stroke' },
] as const;
