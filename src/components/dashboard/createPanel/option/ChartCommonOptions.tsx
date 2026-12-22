import { useChartUnits } from './useChartUnits';
import { useTranslation } from 'react-i18next';
import { ChartThemeList, ChartTooltipTriggerList, ChartLegendLeftList, ChartLegendTopList, ChartLegendOrientList } from '@/utils/constants';
import { generateUUID } from '@/utils';
import { HierarchicalCombobox, ColorPicker, Dropdown, Input, Page, Checkbox } from '@/design-system/components';
import { findUnitById } from '@/utils/Chart/AxisConstants';

interface ChartCommonOptionsProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const ChartCommonOptions = (props: ChartCommonOptionsProps) => {
    const { t } = useTranslation();
    const units = useChartUnits();
    const { pPanelOption, pSetPanelOption } = props;

    const handleCustomOption = (aValue: string | boolean, aKey: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                id: generateUUID(),
                [aKey]: aValue,
            };
        });
    };
    const handleCommonOption = (aValue: string | boolean, aKey: string) => {
        let sValue: any = aValue;
        if (aKey === 'tooltipUnit') sValue = findUnitById(aValue as string);
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                id: generateUUID(),
                commonOptions: {
                    ...aPrev.commonOptions,
                    [aKey]: sValue,
                    isInsideTitle: true,
                },
            };
        });
    };
    const handleTitle = (aEvent: any) => {
        handleCustomOption(aEvent.target.value, 'title');
        handleCommonOption(aEvent.target.value, 'title');
    };

    return (
        <>
            <Page.Divi />
            <Page.Collapse pTrigger={t('dashboard-chart-options.panel-option.label')} pInitOpen data-testid="panel-option-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Input
                        label={
                            <Page.DpRowBetween>
                                <span>{t('dashboard-chart-options.header.title')}</span>
                                {pPanelOption.type === 'Geomap' && (
                                    <ColorPicker color={(pPanelOption?.titleColor as string) ?? '#000000'} onChange={(color: string) => handleCustomOption(color, 'titleColor')} />
                                )}
                            </Page.DpRowBetween>
                        }
                        type="text"
                        fullWidth
                        value={pPanelOption.title}
                        onChange={(aEvent: any) => handleTitle(aEvent)}
                        data-testid="title"
                    />
                    <Dropdown.Root
                        label={t('dashboard-chart-options.theme.label')}
                        options={ChartThemeList.map((option) => ({ label: t(`chart-choice.theme.${option}.label`), value: option }))}
                        value={pPanelOption.theme}
                        onChange={(value: string) => handleCustomOption(value, 'theme')}
                        fullWidth
                    >
                        <Dropdown.Trigger data-testid="theme" />
                        <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                </Page.ContentBlock>
            </Page.Collapse>

            {pPanelOption?.type !== 'Text' && pPanelOption?.type !== 'Geomap' && (
                <>
                    <Page.Divi />
                    <Page.Collapse pTrigger={t('dashboard-chart-options.legend.label')} data-testid="legend-section">
                        <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                            <Checkbox
                                size="sm"
                                label={t('dashboard-chart-options.show-legend.label')}
                                defaultChecked={pPanelOption.commonOptions.isLegend}
                                onChange={(aEvent: any) => handleCommonOption(aEvent.target.checked, 'isLegend')}
                                data-testid="show-legend"
                            />
                            <Dropdown.Root
                                label={t('dashboard-chart-options.vertical.label')}
                                options={ChartLegendTopList.map((option) => ({ label: t(`chart-choice.position.${option}.label`), value: option }))}
                                value={pPanelOption.commonOptions.legendTop}
                                onChange={(value: string) => handleCommonOption(value, 'legendTop')}
                                disabled={!pPanelOption.commonOptions.isLegend}
                                fullWidth
                            >
                                <Dropdown.Trigger data-testid="vertical" />
                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <Dropdown.Root
                                label={t('dashboard-chart-options.horizontal.label')}
                                options={ChartLegendLeftList.map((option) => ({ label: t(`chart-choice.position.${option}.label`), value: option }))}
                                value={pPanelOption.commonOptions.legendLeft}
                                onChange={(value: string) => handleCommonOption(value, 'legendLeft')}
                                disabled={!pPanelOption.commonOptions.isLegend}
                                fullWidth
                            >
                                <Dropdown.Trigger data-testid="horizontal" />
                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <Dropdown.Root
                                label={t('dashboard-chart-options.alignment-type.label')}
                                options={ChartLegendOrientList.map((option) => ({ label: t(`chart-choice.orientation.${option}.label`), value: option }))}
                                value={pPanelOption.commonOptions.legendOrient}
                                onChange={(value: string) => handleCommonOption(value, 'legendOrient')}
                                disabled={!pPanelOption.commonOptions.isLegend}
                                fullWidth
                            >
                                <Dropdown.Trigger data-testid="alignment-type" />
                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        </Page.ContentBlock>
                    </Page.Collapse>
                    <Page.Divi />
                    <Page.Collapse pTrigger={t('dashboard-chart-options.panel-padding.label')} data-testid="panel-padding-section">
                        <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                            <Input
                                label={t('dashboard-chart-options.top.label')}
                                type="number"
                                fullWidth
                                value={pPanelOption.commonOptions.gridTop}
                                onChange={(aEvent: any) => handleCommonOption(aEvent.target.value, 'gridTop')}
                                data-testid="top"
                            />
                            <Input
                                label={t('dashboard-chart-options.bottom.label')}
                                type="number"
                                fullWidth
                                value={pPanelOption.commonOptions.gridBottom}
                                onChange={(aEvent: any) => handleCommonOption(aEvent.target.value, 'gridBottom')}
                                data-testid="bottom"
                            />
                            <Input
                                label={t('dashboard-chart-options.left.label')}
                                type="number"
                                fullWidth
                                value={pPanelOption.commonOptions.gridLeft}
                                onChange={(aEvent: any) => handleCommonOption(aEvent.target.value, 'gridLeft')}
                                data-testid="left"
                            />
                            <Input
                                label={t('dashboard-chart-options.right.label')}
                                type="number"
                                fullWidth
                                value={pPanelOption.commonOptions.gridRight}
                                onChange={(aEvent: any) => handleCommonOption(aEvent.target.value, 'gridRight')}
                                data-testid="right"
                            />
                        </Page.ContentBlock>
                    </Page.Collapse>
                    <Page.Divi />
                    <Page.Collapse pTrigger={t('dashboard-chart-options.tooltip.label')} data-testid="tooltip-section">
                        <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                            <Checkbox
                                size="sm"
                                label={t('dashboard-chart-options.show-tooltip.tooltip')}
                                defaultChecked={pPanelOption.commonOptions.isTooltip}
                                onChange={(aEvent: any) => handleCommonOption(aEvent.target.checked, 'isTooltip')}
                                data-testid="show-tooltip"
                            />
                            <Dropdown.Root
                                label={t('dashboard-chart-options.type.label')}
                                options={ChartTooltipTriggerList.map((option) => ({ label: t(`chart-choice.trigger.${option}.label`), value: option }))}
                                value={pPanelOption.commonOptions.tooltipTrigger}
                                onChange={(value: string) => handleCommonOption(value, 'tooltipTrigger')}
                                disabled={!pPanelOption.commonOptions.isTooltip}
                                fullWidth
                            >
                                <Dropdown.Trigger data-testid="type" />
                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <HierarchicalCombobox.Root
                                label={t('dashboard-chart-options.unit.label')}
                                value={pPanelOption?.commonOptions?.tooltipUnit?.id ?? ''}
                                categories={units}
                                onChange={(value) => handleCommonOption(value, 'tooltipUnit')}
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
                                disabled={!pPanelOption.commonOptions.isTooltip}
                                value={pPanelOption.commonOptions?.tooltipDecimals ?? ''}
                                onChange={(aEvent) => handleCommonOption(aEvent.target.value, 'tooltipDecimals')}
                                data-testid="decimals"
                            />
                        </Page.ContentBlock>
                    </Page.Collapse>
                </>
            )}
        </>
    );
};
