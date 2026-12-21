import { useTranslation } from 'react-i18next';
import { Dropdown, Input, Checkbox, Page } from '@/design-system/components';
import { ChartSymbolList } from '@/utils/constants';

interface LineOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const LineOptions = (props: LineOptionProps) => {
    const { t } = useTranslation();
    const { pPanelOption, pSetPanelOption } = props;

    const handleLineOption = (aEvent: any, aKey: any, aIsCheckbox: boolean) => {
        pSetPanelOption((prev: any) => {
            return {
                ...prev,
                chartOptions: {
                    ...prev.chartOptions,
                    [aKey]: aIsCheckbox ? aEvent.target.checked : aEvent.target.value,
                },
            };
        });
    };

    return (
        <div>
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.fill-area.label')}
                defaultChecked={pPanelOption.chartOptions?.areaStyle ?? false}
                onChange={(aEvent: any) => handleLineOption(aEvent, 'areaStyle', true)}
                data-testid="fill-area"
            />
            <div style={{ height: '10px' }} />
            {pPanelOption.chartOptions?.areaStyle ? (
                <>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        <Input
                            label={t('dashboard-chart-options.opacity-0-1.label')}
                            type="number"
                            fullWidth
                            min={0}
                            max={1}
                            value={pPanelOption.chartOptions?.fillOpacity}
                            onChange={(aEvent: any) => handleLineOption(aEvent, 'fillOpacity', false)}
                            data-testid="fill-opacity"
                        />
                    </Page.ContentBlock>
                    <div style={{ height: '10px' }} />
                </>
            ) : (
                <></>
            )}
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.smooth-line.label')}
                defaultChecked={pPanelOption.chartOptions?.smooth ?? false}
                onChange={(aEvent: any) => handleLineOption(aEvent, 'smooth', true)}
                data-testid="smooth-line"
            />
            <div style={{ height: '10px' }} />
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.step-line.label')}
                defaultChecked={pPanelOption.chartOptions?.isStep ?? false}
                onChange={(aEvent: any) => handleLineOption(aEvent, 'isStep', true)}
                data-testid="step-line"
            />
            <div style={{ height: '10px' }} />
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.stack-mode.label')}
                defaultChecked={pPanelOption.chartOptions?.isStack ?? false}
                onChange={(aEvent: any) => handleLineOption(aEvent, 'isStack', true)}
                data-testid="stack-mode"
            />
            <div style={{ height: '10px' }} />
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.large-data-mode.label')}
                defaultChecked={pPanelOption.chartOptions?.isSampling ?? false}
                onChange={(aEvent: any) => handleLineOption(aEvent, 'isSampling', true)}
                data-testid="large-data-mode"
            />
            <Page.Divi />
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.symbol.label')}
                defaultChecked={pPanelOption.chartOptions?.isSymbol ?? true}
                onChange={(aEvent: any) => handleLineOption(aEvent, 'isSymbol', true)}
                data-testid="symbol"
            />
            <div style={{ height: '10px' }} />
            <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                <Dropdown.Root
                    label={t('dashboard-chart-options.type.label')}
                    options={ChartSymbolList.map((option) => ({ label: t(`chart-choice.symbol.${option}.label`), value: option }))}
                    value={pPanelOption.chartOptions?.symbol}
                    onChange={(value: string) => handleLineOption({ target: { value } }, 'symbol', false)}
                    fullWidth
                    disabled={!pPanelOption.chartOptions?.isSymbol}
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
                    disabled={pPanelOption.chartOptions?.symbol === 'none' || !pPanelOption.chartOptions?.isSymbol}
                    value={pPanelOption.chartOptions?.symbolSize}
                    onChange={(aEvent: any) => handleLineOption(aEvent, 'symbolSize', false)}
                    data-testid="size"
                />
            </Page.ContentBlock>
        </div>
    );
};
