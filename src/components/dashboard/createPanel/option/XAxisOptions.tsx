import { useChartUnits } from './useChartUnits';
import { useTranslation } from 'react-i18next';
import { HierarchicalCombobox, Dropdown, Input, Checkbox, Page, BadgeSelect, type BadgeSelectItem } from '@/design-system/components';
import { E_CHART_TYPE } from '@/type/eChart';
import { ChartAxisUnits, findUnitById } from '@/utils/Chart/AxisConstants';
import { getChartSeriesName } from '@/utils/dashboardUtil';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { useMemo } from 'react';

interface XAxisOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const XAxisOptions = (props: XAxisOptionProps) => {
    const { t } = useTranslation();
    const units = useChartUnits();
    const { pPanelOption, pSetPanelOption } = props;
    // distance (numeric base) panels render a value x-axis: expose unit/decimals/min/max and use a
    // raw numeric interval ('value') instead of time units.
    const sIsValueXAxis = isNumericBaseTimeBlock(pPanelOption?.blockList?.[0]);
    const sIsAdvScatter = chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER;
    const sShowValueAxisOptions = sIsAdvScatter || sIsValueXAxis;
    const sIntervalTypeList = sIsValueXAxis ? ['none', 'value'] : ['none', 'sec', 'min', 'hour'];

    const handleAxisInterval = (aType: string, aValue: number | string) => {
        pSetPanelOption((aPrev: any) => {
            const sResult = {
                ...aPrev,
                axisInterval: {
                    IntervalType: aType === 'none' ? '' : aType,
                    IntervalValue: aValue,
                },
            };
            return sResult;
        });
    };

    const handleSeries = (aItem: BadgeSelectItem) => {
        const sTmpUseSecondXAxis = JSON.parse(JSON.stringify(pPanelOption.xAxisOptions[0]));
        if (sTmpUseSecondXAxis.useBlockList.includes(aItem.idx)) return;
        else sTmpUseSecondXAxis.useBlockList = [aItem.idx];

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                xAxisOptions: [sTmpUseSecondXAxis],
            };
        });
    };

    const getBlockList = useMemo((): any[] => {
        return (
            pPanelOption?.blockList?.slice(0, 100).map((block: any, idx: number) => ({
                name: block.customFullTyping.use
                    ? t('panel-block.custom.label')
                    : getChartSeriesName({
                          alias: block?.useCustom ? block?.values[0]?.alias : block?.alias,
                          table: block?.table,
                          column: block?.useCustom ? block?.values[0]?.value : block?.value,
                          aggregator: block?.useCustom ? block?.values[0]?.aggregator : block?.aggregator,
                      }),
                color: block.color,
                idx: idx,
            })) ?? []
        );
    }, [pPanelOption.blockList, t]);

    const HandleMinMax = (aTarget: string, aValue: number | string) => {
        const sCurrentXAxis = JSON.parse(JSON.stringify(pPanelOption.xAxisOptions));
        sCurrentXAxis[0][aTarget] = aValue;
        if (sCurrentXAxis[0]['min'] && sCurrentXAxis[0]['min'] !== '' && sCurrentXAxis[0]['max'] && sCurrentXAxis[0]['max'] !== '') sCurrentXAxis[0]['useMinMax'] = true;
        else sCurrentXAxis[0]['useMinMax'] = false;
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                xAxisOptions: sCurrentXAxis,
            };
        });
    };

    const handleXAxisOption = (aKey: string, aEvent: any) => {
        const sCurrentXAxis = JSON.parse(JSON.stringify(pPanelOption.xAxisOptions));
        if (aKey === 'unit') {
            const sTargetUnit = findUnitById(aEvent);
            sCurrentXAxis[0].unit = sTargetUnit;
        } else if (aKey === 'key') {
            const sTargetLabel = ChartAxisUnits.find((unit) => unit[aKey] === aEvent.target.value);
            sCurrentXAxis[0].label = sTargetLabel;
        } else if (aKey === 'decimals') sCurrentXAxis[0].label[aKey] = aEvent.target.value;
        else sCurrentXAxis[0][aKey] = !aEvent.target.checked;

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                xAxisOptions: sCurrentXAxis,
            };
        });
    };

    return (
        <>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.x-axis.label')} data-testid="xaxis-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Dropdown.Root
                        label={t('dashboard-chart-options.interval-type.label')}
                        options={sIntervalTypeList.map((option) => ({ label: t(`chart-choice.interval.${option}.label`), value: option }))}
                        value={pPanelOption.axisInterval.IntervalType || 'none'}
                        onChange={(value: string) => handleAxisInterval(value, pPanelOption.axisInterval.IntervalValue)}
                        fullWidth
                    >
                        <Dropdown.Trigger data-testid="interval-type" />
                        <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <Input
                        label={t('dashboard-chart-options.interval-value.label')}
                        type="number"
                        fullWidth
                        placeholder={t('dashboard-chart-options.auto.label')}
                        value={pPanelOption.axisInterval.IntervalValue.toString() ?? ''}
                        onChange={(aEvent) => handleAxisInterval(pPanelOption.axisInterval.IntervalType, aEvent.target.value)}
                        data-testid="interval-value"
                    />
                    {sShowValueAxisOptions && (
                        <>
                            <Page.Divi />
                            <Page.Collapse title={t('dashboard-chart-options.options.label')} data-testid="options-section">
                                <Page.ContentBlock pHoverNone style={{ padding: 0, gap: '8px', display: 'flex', flexDirection: 'column' }}>
                                    <HierarchicalCombobox.Root
                                        label={t('dashboard-chart-options.unit.label')}
                                        value={pPanelOption?.xAxisOptions[0]?.unit?.id ?? ''}
                                        categories={units}
                                        onChange={(value) => handleXAxisOption('unit', value)}
                                    >
                                        <HierarchicalCombobox.Input />
                                        <HierarchicalCombobox.Menu>
                                            <HierarchicalCombobox.List emptyMessage={t('dashboard-chart-options.no-units-available.label')} />
                                        </HierarchicalCombobox.Menu>
                                    </HierarchicalCombobox.Root>
                                    <Input
                                        label={t('dashboard-chart-options.decimals.label')}
                                        type="number"
                                        fullWidth
                                        placeholder={t('dashboard-chart-options.auto.label')}
                                        value={pPanelOption?.xAxisOptions[0]?.label?.decimals ?? ''}
                                        onChange={(aEvent) => handleXAxisOption('decimals', aEvent)}
                                        data-testid="decimals"
                                    />
                                    <Input
                                        label={t('dashboard-chart-options.min.label')}
                                        type="number"
                                        fullWidth
                                        placeholder={t('dashboard-chart-options.auto.label')}
                                        value={pPanelOption?.xAxisOptions[0]?.min ?? ''}
                                        onChange={(aEvent: any) => HandleMinMax('min', aEvent.target.value)}
                                        data-testid="min"
                                    />
                                    <Input
                                        label={t('dashboard-chart-options.max.label')}
                                        type="number"
                                        fullWidth
                                        placeholder={t('dashboard-chart-options.auto.label')}
                                        value={pPanelOption?.xAxisOptions[0]?.max ?? ''}
                                        onChange={(aEvent: any) => HandleMinMax('max', aEvent.target.value)}
                                        data-testid="max"
                                    />
                                    <Checkbox
                                        size="sm"
                                        label={t('dashboard-chart-options.start-at-zero.label')}
                                        defaultChecked={!pPanelOption?.xAxisOptions[0]?.scale}
                                        onChange={(aEvent: any) => handleXAxisOption('scale', aEvent)}
                                        data-testid="start-at-zero"
                                    />
                                </Page.ContentBlock>
                            </Page.Collapse>
                        </>
                    )}
                    {sIsAdvScatter && (
                        <>
                            <Page.Divi />
                            <BadgeSelect label={t('dashboard-chart-options.series.label')} selectedList={pPanelOption?.xAxisOptions[0]?.useBlockList || [0]} list={getBlockList} onChange={handleSeries} />
                        </>
                    )}
                </Page.ContentBlock>
            </Page.Collapse>
        </>
    );
};
