import { useTranslation } from 'react-i18next';
import { Input, Checkbox, Page } from '@/design-system/components';

interface PieOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const PieOptions = (props: PieOptionProps) => {
    const { t } = useTranslation();
    const { pPanelOption, pSetPanelOption } = props;

    const handlePieOption = (aEvent: any, aKey: any, aIsCheckbox: boolean) => {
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
        <Page.DpRow style={{ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: '8px' }}>
            <Input
                label={t('dashboard-chart-options.doughnut-ratio.label')}
                type="number"
                fullWidth
                value={pPanelOption.chartOptions?.doughnutRatio ?? 0}
                onChange={(aEvent: any) => handlePieOption(aEvent, 'doughnutRatio', false)}
                data-testid="doughnut-ratio"
            />
            <Checkbox
                size="sm"
                label={t('dashboard-chart-options.nightingale-mode.label')}
                defaultChecked={pPanelOption.chartOptions?.roseType ?? false}
                onChange={(aEvent: any) => handlePieOption(aEvent, 'roseType', true)}
                data-testid="nightingale-mode"
            />
        </Page.DpRow>
    );
};
