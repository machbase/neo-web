import { useTranslation } from 'react-i18next';
import { Dropdown, Input, Checkbox, Page } from '@/design-system/components';
import { ChartXAxisTypeList } from '@/utils/constants';

interface BarOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const BarOptions = (props: BarOptionProps) => {
    const { t } = useTranslation();
    const { pPanelOption, pSetPanelOption } = props;

    const handleBarOption = (aEvent: any, aKey: any, aIsCheckbox: boolean) => {
        const sValue = aIsCheckbox ? aEvent.target.checked : isNaN(Number(aEvent.target.value)) ? aEvent.target.value : Number(aEvent.target.value);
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

    return (
        <div>
            <Checkbox size="sm" label={t('dashboard-chart-options.stack-mode.label')} defaultChecked={pPanelOption.chartOptions?.isStack ?? false} onChange={(aEvent: any) => handleBarOption(aEvent, 'isStack', true)} data-testid="stack-mode" />
            <div style={{ height: '10px' }} />
            <Checkbox size="sm" label={t('dashboard-chart-options.large-data-mode.label')} defaultChecked={pPanelOption.chartOptions?.isLarge ?? false} onChange={(aEvent: any) => handleBarOption(aEvent, 'isLarge', true)} data-testid="large-data-mode" />
            <Page.Divi />
            <Checkbox size="sm" label={t('dashboard-chart-options.polar-mode.label')} defaultChecked={pPanelOption.chartOptions?.isPolar ?? false} onChange={(aEvent: any) => handleBarOption(aEvent, 'isPolar', true)} data-testid="polar-mode" />
            <div style={{ height: '10px' }} />
            <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                <Input
                    label={t('dashboard-chart-options.max.label')}
                    type="number"
                    fullWidth
                    disabled={!pPanelOption.chartOptions?.isPolar}
                    value={pPanelOption.chartOptions?.maxValue}
                    onChange={(aEvent: any) => handleBarOption(aEvent, 'maxValue', false)}
                    data-testid="max"
                />
                <Input
                    label={t('dashboard-chart-options.start-angle.label')}
                    type="number"
                    fullWidth
                    disabled={!pPanelOption.chartOptions?.isPolar}
                    value={pPanelOption.chartOptions?.startAngle}
                    onChange={(aEvent: any) => handleBarOption(aEvent, 'startAngle', false)}
                    data-testid="start-angle"
                />
                <Input
                    label={t('dashboard-chart-options.radius.label')}
                    type="number"
                    fullWidth
                    disabled={!pPanelOption.chartOptions?.isPolar}
                    value={pPanelOption.chartOptions?.polarRadius}
                    onChange={(aEvent: any) => handleBarOption(aEvent, 'polarRadius', false)}
                    data-testid="radius"
                />
                <Input
                    label={t('dashboard-chart-options.polar-size.label')}
                    type="number"
                    fullWidth
                    disabled={!pPanelOption.chartOptions?.isPolar}
                    value={pPanelOption.chartOptions?.polarSize}
                    onChange={(aEvent: any) => handleBarOption(aEvent, 'polarSize', false)}
                    data-testid="polar-size"
                />
                <Dropdown.Root
                    label={t('dashboard-chart-options.polar-axis.label')}
                    options={ChartXAxisTypeList.map((option) => ({ label: t(`chart-choice.axis-type.${option}.label`), value: option }))}
                    value={pPanelOption.chartOptions?.polarAxis}
                    onChange={(value: string) => handleBarOption({ target: { value } }, 'polarAxis', false)}
                    fullWidth
                    disabled={!pPanelOption.chartOptions?.isPolar}
                >
                    <Dropdown.Trigger data-testid="polar-axis" />
                    <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
            </Page.ContentBlock>
        </div>
    );
};
