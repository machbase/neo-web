import { useChartUnits } from './useChartUnits';
import { useTranslation } from 'react-i18next';
import { Close, PlusCircle } from '@/assets/icons/Icon';
import { HierarchicalCombobox, Dropdown, Input, Checkbox, Page, Button, BadgeSelect, type BadgeSelectItem, ColorPicker } from '@/design-system/components';
import { E_CHART_TYPE } from '@/type/eChart';
import { findUnitById } from '@/utils/Chart/AxisConstants';
import { E_BLOCK_TYPE } from '@/utils/Chart/TransformDataParser';
import { getChartSeriesName } from '@/utils/dashboardUtil';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { useMemo } from 'react';

interface XAxisOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}
const AllowedThresholdType = ['line', 'bar', 'scatter'];

export const YAxisOptions = (props: XAxisOptionProps) => {
    const { t } = useTranslation();
    const units = useChartUnits();
    const { pPanelOption, pSetPanelOption } = props;
    const sPositionList = ['left', 'right'];
    const sUseThreshold = AllowedThresholdType.includes((pPanelOption?.type as string)?.toLowerCase());

    const handleYAxisPosition = (value: string, aIndex: number) => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        sCurrentYAxis[aIndex].position = value;
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                yAxisOptions: sCurrentYAxis,
            };
        });
    };

    const handleYAxisOption = (aKey: string, aEvent: any, aIdx: number) => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        if (aKey === 'unit') {
            const sTargetUnit = findUnitById(aEvent);
            sCurrentYAxis[aIdx].unit = sTargetUnit;
        } else if (aKey === 'scale') sCurrentYAxis[aIdx][aKey] = !aEvent.target.checked;
        else if (aKey === 'offset') sCurrentYAxis[aIdx][aKey] = aEvent.target.value;
        else sCurrentYAxis[aIdx].label[aKey] = aEvent.target.value;

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                yAxisOptions: sCurrentYAxis,
            };
        });
    };

    const handleUseSecondYAxis = (aItem: BadgeSelectItem) => {
        const sTmpUseSecondYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions[1]));
        if (sTmpUseSecondYAxis.useBlockList.includes(aItem.idx)) {
            sTmpUseSecondYAxis.useBlockList = sTmpUseSecondYAxis.useBlockList.filter((useNum: number) => useNum !== aItem.idx);
        } else {
            sTmpUseSecondYAxis.useBlockList.push(aItem.idx);
        }
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                yAxisOptions: [aPrev.yAxisOptions[0], sTmpUseSecondYAxis],
            };
        });
    };

    const addRemoveYAixs = () => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        if (sCurrentYAxis.length < 2) {
            const sTmpDualYAxis = JSON.parse(JSON.stringify(sCurrentYAxis[0]));
            if (sCurrentYAxis[0].position === 'left') sTmpDualYAxis.position = 'right';
            else sTmpDualYAxis.position = 'left';
            sTmpDualYAxis.useBlockList = [];
            sCurrentYAxis.push(sTmpDualYAxis);
        } else {
            sCurrentYAxis.pop();
        }
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                yAxisOptions: sCurrentYAxis,
            };
        });
    };
    const getBlockList = useMemo((): any[] => {
        const sBaseXAxis = pPanelOption?.xAxisOptions?.[0]?.useBlockList?.[0] ?? 0;
        const sTmpTrxBlockList = JSON.parse(JSON.stringify(pPanelOption?.transformBlockList ?? []));
        // `idx` is what handleUseSecondYAxis writes into useBlockList, so it has to stay the block's
        // position in the panel's own blockList. Hiding the Adv scatter x-axis row by splicing the copy
        // and then numbering the survivors renumbered everything after it, sending each dual-axis
        // assignment to the neighbouring series. Carry the original index through the filter instead.
        const sIsAdvScatter = chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER;
        const sTmpBlockList = JSON.parse(JSON.stringify(pPanelOption?.blockList ?? [])).slice(0, 100)
            .map((block: any, idx: number) => ({ block, idx }))
            .filter((aEntry: any) => !(sIsAdvScatter && aEntry.idx === sBaseXAxis));

        const sBlockResult =
            sTmpBlockList.map(({ block, idx }: any) => {
                return {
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
                    type: E_BLOCK_TYPE.STD,
                    testId: `series-${encodeURIComponent(block.id)}`,
                };
            }) ?? [];

        const sTrxBlockResult = sTmpTrxBlockList?.map((trxB: any, idx: number) => {
            return {
                name: trxB?.alias ? trxB?.alias : `TRANSFORM_VALUE(${idx})`,
                color: trxB?.color,
                idx: idx + 100,
                type: E_BLOCK_TYPE.TRX,
                testId: `transform-${encodeURIComponent(trxB?.id ?? '')}`,
            };
        });

        return sBlockResult?.concat(sTrxBlockResult ?? []);
    }, [pPanelOption.blockList, pPanelOption?.transformBlockList, pPanelOption.xAxisOptions, pPanelOption.type, t]);

    const HandleMinMax = (aTarget: string, aValue: number | string, aIndex: number) => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        sCurrentYAxis[aIndex][aTarget] = aValue;
        if (sCurrentYAxis[aIndex]['min'] && sCurrentYAxis[aIndex]['min'] !== '' && sCurrentYAxis[aIndex]['max'] && sCurrentYAxis[aIndex]['max'] !== '')
            sCurrentYAxis[aIndex]['useMinMax'] = true;
        else sCurrentYAxis[aIndex]['useMinMax'] = false;
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                yAxisOptions: sCurrentYAxis,
            };
        });
    };

    const addThreshold = (aIndex: number) => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        if (!sCurrentYAxis[aIndex].thresholds) {
            sCurrentYAxis[aIndex].thresholds = [];
        }
        sCurrentYAxis[aIndex].thresholds.push({ color: '#FF0000', value: 0 });
        pSetPanelOption((aPrev: any) => ({
            ...aPrev,
            yAxisOptions: sCurrentYAxis,
        }));
    };

    const removeThreshold = (aIndex: number, thresholdIndex: number) => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        sCurrentYAxis[aIndex].thresholds.splice(thresholdIndex, 1);
        pSetPanelOption((aPrev: any) => ({
            ...aPrev,
            yAxisOptions: sCurrentYAxis,
        }));
    };

    const handleThresholdChange = (aIndex: number, thresholdIndex: number, key: 'color' | 'value', value: string | number) => {
        const sCurrentYAxis = JSON.parse(JSON.stringify(pPanelOption.yAxisOptions));
        sCurrentYAxis[aIndex].thresholds[thresholdIndex][key] = value;
        pSetPanelOption((aPrev: any) => ({
            ...aPrev,
            yAxisOptions: sCurrentYAxis,
        }));
    };

    return (
        <>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.y-axis.label')} data-testid="yaxis-section">
                {pPanelOption.yAxisOptions.map((aItem: any, aIndex: number) => (
                    <Page.ContentBlock
                        pHoverNone
                        key={aIndex}
                        style={{ flex: 1, border: 'solid 1px var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', borderRadius: 'calc(4px * var(--neo-radius-scale, 1))' }}
                        data-testid={aIndex === 0 ? 'y-axis-primary' : 'y-axis-secondary'}
                    >
                        {aIndex === 1 && <Button size="icon" variant="ghost" icon={<Close />} onClick={addRemoveYAixs} data-testid="remove-y-axis" />}
                        <Input
                            label={t('dashboard-chart-options.name.label')}
                            type="text"
                            fullWidth
                            placeholder={t('dashboard-chart-options.none.label')}
                            value={aItem?.label?.title ?? ''}
                            onChange={(aEvent) => handleYAxisOption('title', aEvent, aIndex)}
                            data-testid="name"
                        />
                        <Page.Space />
                        <Dropdown.Root
                            label={t('dashboard-chart-options.position.label')}
                            options={sPositionList.map((option) => ({ label: t(`chart-choice.position.${option}.label`), value: option }))}
                            value={aItem.position}
                            onChange={(value: string) => handleYAxisPosition(value, aIndex)}
                            fullWidth
                        >
                            <Dropdown.Trigger data-testid="position" />
                            <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                <Dropdown.List />
                            </Dropdown.Menu>
                        </Dropdown.Root>
                        <Page.Space />
                        <Input
                            label={t('dashboard-chart-options.offset.label')}
                            type="number"
                            fullWidth
                            placeholder={t('dashboard-chart-options.auto.label')}
                            value={aItem?.offset ?? ''}
                            onChange={(aEvent) => handleYAxisOption('offset', aEvent, aIndex)}
                            data-testid="offset"
                        />
                        <Page.Divi />
                        {/* TICK  */}
                        <Page.Collapse title={t('dashboard-chart-options.tick-options.label')} size="sm" data-testid="tick-options-section">
                            <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                                <HierarchicalCombobox.Root
                                    label={t('dashboard-chart-options.unit.label')}
                                    value={aItem?.unit?.id ?? ''}
                                    categories={units}
                                    onChange={(value) => handleYAxisOption('unit', value, aIndex)}
                                >
                                    <HierarchicalCombobox.Input />
                                    <HierarchicalCombobox.Menu>
                                        <HierarchicalCombobox.List emptyMessage={t('dashboard-chart-options.no-units-available.label')} />
                                    </HierarchicalCombobox.Menu>
                                </HierarchicalCombobox.Root>
                                <Page.Space />
                                <Input
                                    label={t('dashboard-chart-options.decimals.label')}
                                    type="number"
                                    fullWidth
                                    placeholder={t('dashboard-chart-options.auto.label')}
                                    value={aItem?.label?.decimals ?? ''}
                                    onChange={(aEvent) => handleYAxisOption('decimals', aEvent, aIndex)}
                                    data-testid="decimals"
                                />
                                <Page.Space />
                                <Input
                                    label={t('dashboard-chart-options.min.label')}
                                    type="number"
                                    fullWidth
                                    placeholder={t('dashboard-chart-options.auto.label')}
                                    value={aItem?.min ?? ''}
                                    onChange={(aEvent: any) => HandleMinMax('min', aEvent.target.value, aIndex)}
                                    data-testid="min"
                                />
                                <Page.Space />
                                <Input
                                    label={t('dashboard-chart-options.max.label')}
                                    type="number"
                                    fullWidth
                                    placeholder={t('dashboard-chart-options.auto.label')}
                                    value={aItem?.max ?? ''}
                                    onChange={(aEvent: any) => HandleMinMax('max', aEvent.target.value, aIndex)}
                                    data-testid="max"
                                />
                                <Page.Space />
                                <Checkbox size="sm" label={t('dashboard-chart-options.start-at-zero.label')} defaultChecked={!aItem?.scale} onChange={(aEvent: any) => handleYAxisOption('scale', aEvent, aIndex)} data-testid="start-at-zero" />
                            </Page.ContentBlock>
                        </Page.Collapse>
                        {/* Threshold  */}
                        {sUseThreshold ? (
                            <>
                                <Page.Divi />
                                <Page.Collapse title={t('dashboard-chart-options.thresholds.label')} size="sm" data-testid="thresholds-section">
                                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                                        <Button fullWidth variant="secondary" icon={<PlusCircle size={16} />} onClick={() => addThreshold(aIndex)} data-testid="add-threshold">
                                            {t('dashboard-chart-options.add-threshold.label')}
                                        </Button>
                                        {aItem.thresholds?.map((threshold: { color: string; value: number }, tIdx: number) => (
                                            // Thresholds carry no key of their own; rows are told apart by order.
                                            <div key={tIdx} style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' }} data-testid="threshold">
                                                <Input
                                                    type="number"
                                                    fullWidth
                                                    value={threshold.value}
                                                    onChange={(e) => handleThresholdChange(aIndex, tIdx, 'value', Number(e.target.value))}
                                                    data-testid="value"
                                                />
                                                <ColorPicker color={threshold.color} onChange={(color) => handleThresholdChange(aIndex, tIdx, 'color', color)} data-testid="color" />
                                                <Button size="icon" variant="ghost" icon={<Close />} onClick={() => removeThreshold(aIndex, tIdx)} data-testid="remove" />
                                            </div>
                                        ))}
                                    </Page.ContentBlock>
                                </Page.Collapse>
                            </>
                        ) : null}
                        {aIndex === 1 && (
                            <>
                                <Page.Divi />
                                <BadgeSelect
                                    label={t('dashboard-chart-options.series.label')}
                                    selectedList={pPanelOption.yAxisOptions[1]?.useBlockList || [0]}
                                    list={getBlockList}
                                    onChange={handleUseSecondYAxis}
                                    data-testid="series-select"
                                    menuTestId="dashboard-panel-editor-series-menu"
                                />
                            </>
                        )}
                        <Page.Space />
                    </Page.ContentBlock>
                ))}
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    {pPanelOption.yAxisOptions.length < 2 && <Button size="icon" variant="ghost" icon={<PlusCircle size={16} />} onClick={addRemoveYAixs} data-testid="add-y-axis" />}
                </Page.ContentBlock>
            </Page.Collapse>
        </>
    );
};
