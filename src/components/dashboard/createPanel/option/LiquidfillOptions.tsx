import { useChartUnits } from './useChartUnits';
import { useTranslation } from 'react-i18next';
import { HierarchicalCombobox, Dropdown, Input, Checkbox, Page, ColorPicker } from '@/design-system/components';
import useOutsideClick from '@/hooks/useOutsideClick';
import { useRef } from 'react';
// import './options.scss';
import { findUnitById } from '@/utils/Chart/AxisConstants';

interface LiquidfillOptionProps {
    pPanelOption: any;
    pSetPanelOption: any;
}

export const LiquidfillOptions = (props: LiquidfillOptionProps) => {
    const { t } = useTranslation();
    const units = useChartUnits();
    const { pPanelOption, pSetPanelOption } = props;
    const sShapeList = ['container', 'circle', 'rect', 'roundRect', 'triangle', 'diamond', 'pin', 'arrow'];
    const sColorPickerRef = useRef<any>(null);

    useOutsideClick(sColorPickerRef, () => {});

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

    return (
        <>
            <HierarchicalCombobox.Root label={t('dashboard-chart-options.unit.label')} value={pPanelOption?.chartOptions?.unit?.id ?? ''} categories={units} onChange={(value) => HandleOption(value, 'unit')}>
                <HierarchicalCombobox.Input />
                <HierarchicalCombobox.Menu>
                    <HierarchicalCombobox.List emptyMessage={t('dashboard-chart-options.no-units-available.label')} />
                </HierarchicalCombobox.Menu>
            </HierarchicalCombobox.Root>
            <Input label={t('dashboard-chart-options.decimals.label')} type="number" fullWidth value={pPanelOption.chartOptions?.digit ?? 0} onChange={(aEvent: any) => HandleOption(aEvent, 'digit')} data-testid="decimals" />
            <Input label={t('dashboard-chart-options.min.label')} type="number" fullWidth value={pPanelOption.chartOptions?.minData ?? 0} onChange={(aEvent: any) => HandleOption(aEvent, 'minData')} data-testid="min" />
            <Input label={t('dashboard-chart-options.max.label')} type="number" fullWidth value={pPanelOption.chartOptions?.maxData ?? 100} onChange={(aEvent: any) => HandleOption(aEvent, 'maxData')} data-testid="max" />
            <Page.Divi />
            <Dropdown.Root
                label={t('dashboard-chart-options.shape.label')}
                options={sShapeList.map((option) => ({ label: t(`chart-choice.symbol.${option}.label`), value: option }))}
                value={pPanelOption.chartOptions?.shape}
                onChange={(value: string) => HandleOption({ target: { value } }, 'shape')}
                fullWidth
            >
                <Dropdown.Trigger data-testid="shape" />
                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
            <Input label={t('dashboard-chart-options.font-size.label')} type="number" fullWidth value={pPanelOption.chartOptions?.fontSize ?? 50} onChange={(aEvent: any) => HandleOption(aEvent, 'fontSize')} data-testid="font-size" />
            <Input label={t('dashboard-chart-options.wave-amplitude.label')} type="number" fullWidth value={pPanelOption.chartOptions?.amplitude ?? 0} onChange={(aEvent: any) => HandleOption(aEvent, 'amplitude')} data-testid="wave-amplitude" />
            <Page.Divi />
            <Page.DpRow style={{ display: 'flex', flexDirection: 'column', gap: '8px', justifyContent: 'start', alignItems: 'start', flex: 1, width: '100%' }}>
                <Page.DpRow style={{ gap: '8px' }}>
                    <ColorPicker
                        color={(pPanelOption.chartOptions?.backgroundColor as string) ?? '#000000'}
                        onChange={(color: string) => HandleOption({ target: { value: color } }, 'backgroundColor')}
                    />
                    <Page.ContentDesc>{t('dashboard-chart-options.background-color.label')}</Page.ContentDesc>
                </Page.DpRow>
                <Checkbox
                    size="sm"
                    label={t('dashboard-chart-options.wave-animation.label')}
                    defaultChecked={pPanelOption.chartOptions?.waveAnimation ?? false}
                    onChange={(aEvent: any) => HandleOption({ target: { value: aEvent.target.checked } }, 'waveAnimation')}
                    data-testid="wave-animation"
                />
                <Checkbox
                    size="sm"
                    label={t('dashboard-chart-options.outline.label')}
                    defaultChecked={pPanelOption.chartOptions?.isOutline ?? false}
                    onChange={(aEvent: any) => HandleOption({ target: { value: aEvent.target.checked } }, 'isOutline')}
                    data-testid="outline"
                />
            </Page.DpRow>
        </>
    );
};
