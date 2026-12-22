import { useChartUnits } from './useChartUnits';
import { useTranslation } from 'react-i18next';
import { HierarchicalCombobox, Input, Checkbox, Page } from '@/design-system/components';
import { MultiColorPkr } from './MultiColorPkr';
import { findUnitById } from '@/utils/Chart/AxisConstants';

interface GaugeOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const GaugeOptions = (props: GaugeOptionProps) => {
    const { t } = useTranslation();
    const units = useChartUnits();
    const { pPanelOption, pSetPanelOption } = props;

    const handleGaugeOption = (aValue: string | boolean, aKey: string) => {
        let sValue: any = aValue;
        if (aKey === 'unit') {
            const sTargetUnit = findUnitById(aValue as string);
            sValue = sTargetUnit;
        }
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                chartOptions: {
                    ...aPrev.chartOptions,
                    [aKey]: sValue,
                },
            };
        });
    };

    const HandleItem = (key: string, idx: number) => {
        const sNewList = JSON.parse(JSON.stringify(pPanelOption.chartOptions.axisLineStyleColor));
        if (key === 'add') sNewList.push(sNewList.at(-1));
        else sNewList.splice(idx, 1);

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                chartOptions: {
                    ...aPrev.chartOptions,
                    axisLineStyleColor: sNewList,
                },
            };
        });
    };

    const HandleItemColor = (key: string, target: any, idx: number) => {
        const sTmpColorList = pPanelOption.chartOptions.axisLineStyleColor.map((aColorItem: any, aIdx: number) => {
            if (aIdx === idx) {
                if (key === 'l') return [target, aColorItem[1]];
                else return [aColorItem[0], target];
            } else return aColorItem;
        });

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                chartOptions: {
                    ...aPrev.chartOptions,
                    axisLineStyleColor: sTmpColorList,
                },
            };
        });
    };

    return (
        <>
            <HierarchicalCombobox.Root label={t('dashboard-chart-options.unit.label')} value={pPanelOption?.chartOptions?.unit?.id ?? ''} categories={units} onChange={(value) => handleGaugeOption(value, 'unit')}>
                <HierarchicalCombobox.Input />
                <HierarchicalCombobox.Menu>
                    <HierarchicalCombobox.List emptyMessage={t('dashboard-chart-options.no-units-available.label')} />
                </HierarchicalCombobox.Menu>
            </HierarchicalCombobox.Root>
            <Input label={t('dashboard-chart-options.decimal.label')} type="number" fullWidth value={pPanelOption.chartOptions?.digit} onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'digit')} data-testid="decimal" />
            <Input label={t('dashboard-chart-options.min.label')} type="number" fullWidth value={pPanelOption.chartOptions?.min} onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'min')} data-testid="min" />
            <Input label={t('dashboard-chart-options.max.label')} type="number" fullWidth value={pPanelOption.chartOptions?.max} onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'max')} data-testid="max" />
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.axis.label')} data-testid="axis-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <Input
                        label={t('dashboard-chart-options.label-distance.label')}
                        type="number"
                        fullWidth
                        value={pPanelOption.chartOptions?.axisLabelDistance}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'axisLabelDistance')}
                        data-testid="label-distance"
                    />
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.show-axis-tick.label')}
                        defaultChecked={pPanelOption.chartOptions?.isAxisTick ?? false}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.checked, 'isAxisTick')}
                        data-testid="show-axis-tick"
                    />
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.setting-line-colors-0-1.label')}
                        defaultChecked={pPanelOption.chartOptions?.isAxisLineStyleColor ?? false}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.checked, 'isAxisLineStyleColor')}
                        data-testid="line-colors"
                    />
                    {pPanelOption.chartOptions?.isAxisLineStyleColor && (
                        <>
                            <div style={{ height: '10px', marginRight: '0 !important' }} />
                            {pPanelOption.chartOptions?.axisLineStyleColor.map((aAxisColor: any, aIdx: number) => {
                                return (
                                    <MultiColorPkr
                                        key={aIdx}
                                        aIdx={aIdx}
                                        aAxisColor={aAxisColor}
                                        HandleItemColor={HandleItemColor}
                                        HandleItem={HandleItem}
                                        itemLen={pPanelOption.chartOptions?.axisLineStyleColor.length}
                                        min={0}
                                        max={1}
                                    />
                                );
                            })}
                        </>
                    )}
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.anchor.label')} data-testid="anchor-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.show-anchor.label')}
                        defaultChecked={pPanelOption.chartOptions?.isAnchor ?? false}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.checked, 'isAnchor')}
                        data-testid="show-anchor"
                    />
                    <Input
                        label={t('dashboard-chart-options.size.label')}
                        type="number"
                        fullWidth
                        disabled={!pPanelOption.chartOptions?.isAnchor}
                        value={pPanelOption.chartOptions?.anchorSize}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'anchorSize')}
                        data-testid="size"
                    />
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.display-value.label')} data-testid="display-value-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <Input
                        label={t('dashboard-chart-options.font-size.label')}
                        type="number"
                        fullWidth
                        value={pPanelOption.chartOptions?.valueFontSize}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'valueFontSize')}
                        data-testid="font-size"
                    />
                    <Input
                        label={t('dashboard-chart-options.offset-form-center.label')}
                        type="number"
                        fullWidth
                        value={pPanelOption.chartOptions?.alignCenter}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.value, 'alignCenter')}
                        data-testid="value-offset"
                    />
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.active-animation.label')}
                        defaultChecked={pPanelOption.chartOptions?.valueAnimation ?? false}
                        onChange={(aEvent: any) => handleGaugeOption(aEvent.target.checked, 'valueAnimation')}
                        data-testid="active-animation"
                    />
                </Page.ContentBlock>
            </Page.Collapse>
        </>
    );
};
