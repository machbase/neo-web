import type { EditorDraftSession } from '../editorSession';
import { useChartUnits } from './useChartUnits';
import { useTranslation } from 'react-i18next';
import { Dropdown, Input, Page, Button, ColorPicker, BadgeSelect, type BadgeSelectItem, HierarchicalCombobox } from '@/design-system/components';
import { useEffect, useMemo } from 'react';
import { MultiColorPkr } from './MultiColorPkr';
import { PlusCircle } from '@/assets/icons/Icon';
import { getChartSeriesName } from '@/utils/dashboardUtil';
import { E_BLOCK_TYPE } from '@/utils/Chart/TransformDataParser';
import { ChartThemeTextColor } from '@/utils/constants';
import { findUnitById } from '@/utils/Chart/AxisConstants';

interface ChartOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
    session?: EditorDraftSession;
}

export const TextOptions = (props: ChartOptionProps) => {
    const { t } = useTranslation();
    const units = useChartUnits();
    const { pPanelOption, pSetPanelOption } = props;

    const sync = props.session?.sync ?? pSetPanelOption;
    // Apply theme color to text option and chart option when theme changes or panel type changes to text
    useEffect(() => {
        if (pPanelOption.type === 'Text') {
            const sThemeColor = ChartThemeTextColor[pPanelOption.theme as keyof typeof ChartThemeTextColor] || ChartThemeTextColor.white;
            sync((aPrev: any) => {
                return {
                    ...aPrev,
                    chartOptions: {
                        ...aPrev.chartOptions,
                        color: [[aPrev.chartOptions?.color?.[0]?.[0] ?? 0, sThemeColor]],
                        chartColor: sThemeColor,
                    },
                };
            });
        }
    }, [pPanelOption.theme, pPanelOption.type, sync]);

    const getBlockList = useMemo((): any[] => {
        const sTmpBlockList = JSON.parse(JSON.stringify(pPanelOption?.blockList));
        const sTmpTrxBlockList = JSON.parse(JSON.stringify(pPanelOption?.transformBlockList ?? []));

        const sBlockResult =
            sTmpBlockList?.slice(0, 100).map((block: any, idx: number) => {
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
                };
            }) ?? [];

        const sTrxBlockResult = sTmpTrxBlockList?.map((trxB: any, idx: number) => {
            return {
                name: trxB?.alias ? trxB?.alias : `TRANSFORM_VALUE(${idx})`,
                color: trxB?.color,
                idx: idx + 100,
                type: E_BLOCK_TYPE.TRX,
            };
        });

        return sBlockResult?.concat(sTrxBlockResult ?? []);
    }, [pPanelOption?.blockList, pPanelOption?.transformBlockList, t]);

    const handleSeriesOption = (aKey: string, aItem: BadgeSelectItem) => {
        let sTargetItem: undefined | number = aItem.idx;

        if (sTargetItem === pPanelOption?.chartOptions?.[aKey]?.[0]) sTargetItem = undefined;

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                chartOptions: {
                    ...aPrev.chartOptions,
                    [aKey]: sTargetItem === undefined ? [] : [sTargetItem],
                },
            };
        });
    };

    const HandleOption = (aEvent: any, aKey: any) => {
        let sValue: any = '';
        if (aKey === 'unit') {
            const sTargetUnit = findUnitById(aEvent);
            sValue = sTargetUnit;
        } else sValue = aEvent.target.value;

        pSetPanelOption((prev: any) => {
            return {
                ...prev,
                chartOptions: {
                    ...prev.chartOptions,
                    [aKey]: sValue,
                },
            };
        });
    };

    const HandleItem = (key: string, idx: number) => {
        const sNewList = JSON.parse(JSON.stringify(pPanelOption.chartOptions.color));
        if (key === 'add') sNewList.push([0, sNewList.at(-1)[1]]);
        else sNewList.splice(idx, 1);

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                chartOptions: {
                    ...aPrev.chartOptions,
                    color: sNewList,
                },
            };
        });
    };

    const HandleItemColor = (key: string, target: any, idx: number) => {
        const sTmpColorList = pPanelOption.chartOptions.color.map((aColorItem: any, aIdx: number) => {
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
                    color: sTmpColorList,
                },
            };
        });
    };

    return (
        <>
            <Page.Collapse title={t('dashboard-chart-options.text-option.label')} data-testid="text-option-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <HierarchicalCombobox.Root label={t('dashboard-chart-options.unit.label')} value={pPanelOption?.chartOptions?.unit?.id ?? ''} categories={units} onChange={(value) => HandleOption(value, 'unit')}>
                        <HierarchicalCombobox.Input />
                        <HierarchicalCombobox.Menu>
                            <HierarchicalCombobox.List emptyMessage={t('dashboard-chart-options.no-units-available.label')} />
                        </HierarchicalCombobox.Menu>
                    </HierarchicalCombobox.Root>
                    <Input label={t('dashboard-chart-options.decimals.label')} type="number" fullWidth value={pPanelOption.chartOptions?.digit ?? 0} onChange={(aEvent: any) => HandleOption(aEvent, 'digit')} data-testid="decimals" />
                    <Input
                        label={t('dashboard-chart-options.font-size.label')}
                        type="number"
                        fullWidth
                        value={pPanelOption.chartOptions?.fontSize ?? 50}
                        onChange={(aEvent: any) => HandleOption(aEvent, 'fontSize')}
                        data-testid="font-size"
                    />
                    <Page.Divi />
                    <Page.Collapse title={t('dashboard-chart-options.color.label')} size="sm" data-testid="color-section">
                        <Page.ContentBlock style={{ padding: 0, display: 'flex', flexDirection: 'column', gap: '4px' }} pHoverNone>
                            {pPanelOption.chartOptions?.color.map((aAxisColor: any, aIdx: number) => {
                                if (aIdx === 0)
                                    return (
                                        <Page.DpRow key={aIdx} style={{ gap: '8px' }}>
                                            <Page.ContentDesc>{t('dashboard-chart-options.default.label')}</Page.ContentDesc>
                                            <ColorPicker color={pPanelOption.chartOptions?.color[0][1] as string} onChange={(color: string) => HandleItemColor('r', color, 0)} />
                                            {pPanelOption.chartOptions?.color.length === 1 && (
                                                <Button size="side" variant="ghost" icon={<PlusCircle size={16} />} onClick={() => HandleItem('add', 1)} />
                                            )}
                                        </Page.DpRow>
                                    );

                                return (
                                    <MultiColorPkr
                                        alwayRmBtn
                                        prefix={t('dashboard-chart-options.over.label')}
                                        aIdx={aIdx}
                                        aAxisColor={aAxisColor}
                                        HandleItemColor={HandleItemColor}
                                        HandleItem={HandleItem}
                                        itemLen={pPanelOption.chartOptions?.color.length}
                                    />
                                );
                            })}
                        </Page.ContentBlock>
                    </Page.Collapse>
                    <Page.Divi />
                    <BadgeSelect
                        label={t('dashboard-chart-options.series.label')}
                        selectedList={pPanelOption?.chartOptions?.textSeries}
                        list={getBlockList}
                        onChange={(item) => handleSeriesOption('textSeries', item)}
                    />
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.chart-option.label')} data-testid="chart-option-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0, gap: '8px', display: 'flex', flexDirection: 'column' }}>
                    <Dropdown.Root
                        label={t('dashboard-chart-options.type.label')}
                        options={['line', 'bar', 'scatter'].map((option) => ({ label: t(`dashboard-chart-options.${option}.label`), value: option }))}
                        value={pPanelOption.chartOptions?.chartType}
                        onChange={(value: string) => HandleOption({ target: { value } }, 'chartType')}
                        fullWidth
                    >
                        <Dropdown.Trigger data-testid="type" />
                        <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    {pPanelOption.chartOptions?.chartType === 'line' && (
                        <Input
                            label={t('dashboard-chart-options.opacity-0-1.label')}
                            type="number"
                            fullWidth
                            min={0}
                            max={1}
                            value={pPanelOption.chartOptions?.fillOpacity}
                            onChange={(aEvent: any) => HandleOption(aEvent, 'fillOpacity')}
                            data-testid="chart-opacity"
                        />
                    )}
                    {pPanelOption.chartOptions?.chartType !== 'bar' && (
                        <Input
                            label={t('dashboard-chart-options.symbol-size.label')}
                            type="number"
                            fullWidth
                            value={pPanelOption.chartOptions?.symbolSize}
                            onChange={(aEvent: any) => HandleOption(aEvent, 'symbolSize')}
                            data-testid="symbol-size"
                        />
                    )}
                    <Page.DpRow style={{ gap: '8px' }}>
                        <Page.ContentDesc>{t('dashboard-chart-options.color.label')}</Page.ContentDesc>
                        <ColorPicker color={pPanelOption.chartOptions?.chartColor} onChange={(color: string) => HandleOption({ target: { value: color } }, 'chartColor')} />
                    </Page.DpRow>
                    <Page.Divi />
                    <BadgeSelect
                        label={t('dashboard-chart-options.series.label')}
                        selectedList={pPanelOption?.chartOptions?.chartSeries}
                        list={getBlockList}
                        onChange={(item) => handleSeriesOption('chartSeries', item)}
                    />
                </Page.ContentBlock>
            </Page.Collapse>
        </>
    );
};
