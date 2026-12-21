import { useTranslation } from 'react-i18next';
import { Dropdown, Input, Page } from '@/design-system/components';
import { ChartSymbolList } from '@/utils/constants';

interface ScatterOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const AdvancedScatterOptions = (props: ScatterOptionProps) => {
    const { t } = useTranslation();
    const { pPanelOption, pSetPanelOption } = props;

    const handleScatterOption = (aEvent: any, aKey: any, aIsCheckbox: boolean) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                chartOptions: {
                    ...aPrev.chartOptions,
                    [aKey]: aIsCheckbox ? aEvent.target.checked : aEvent.target.value,
                },
            };
        });
    };

    return (
        <Page.Collapse title={t('dashboard-chart-options.chart-option.label')} data-testid="chart-option-section">
            {/* <Checkbox
                size="sm"
                label={t('dashboard-chart-options.large-data-mode.label')}
                defaultChecked={pPanelOption.chartOptions?.isLarge ?? false}
                onChange={(aEvent: any) => handleScatterOption(aEvent, 'isLarge', true)}
                data-testid="large-data-mode"
            />
            <Page.Divi /> */}
            <Page.ContentBlock pHoverNone style={{ padding: 0, gap: '8px', display: 'flex', flexDirection: 'column' }}>
                <Page.ContentDesc>{t('dashboard-chart-options.symbol.label')}</Page.ContentDesc>
                <Dropdown.Root
                    label={t('dashboard-chart-options.type.label')}
                    options={ChartSymbolList.map((option) => ({ label: t(`chart-choice.symbol.${option}.label`), value: option }))}
                    value={pPanelOption.chartOptions?.symbol}
                    onChange={(value: string) => handleScatterOption({ target: { value } }, 'symbol', false)}
                    fullWidth
                >
                    <Dropdown.Trigger data-testid="type" />
                    <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
                <Input
                    label={t('dashboard-chart-options.size.label')}
                    type="text"
                    fullWidth
                    value={pPanelOption.chartOptions?.symbolSize}
                    onChange={(aEvent: any) => handleScatterOption(aEvent, 'symbolSize', false)}
                    data-testid="size"
                />
            </Page.ContentBlock>
        </Page.Collapse>
    );
};
