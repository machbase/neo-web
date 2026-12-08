import { useTranslation } from 'react-i18next';
import { ChangeEvent, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { ChartCommonOptions } from './option/ChartCommonOptions';
import { CheckCustomChartType, DefaultChartOption, chartTypeConverter, getAvailableChartTypeKeys } from '@/utils/eChartHelper';
import { buildPanelOptionForType } from '@/utils/dashboardPanelTypeChange';
import { PieOptions } from './option/PieOptions';
import { LineOptions } from './option/LineOptions';
import { XAxisOptions } from './option/XAxisOptions';
import { useXAxis, useYAxis } from '@/utils/dashboardUtil';
import { YAxisOptions } from './option/YAxisOptions';
import { BarOptions } from './option/BarOptions';
import { ScatterOptions } from './option/ScatterOptions';
import { GaugeOptions } from './option/GaugeOptions';
import { ChartType, E_CHART_TYPE } from '@/type/eChart';
import { LiquidfillOptions } from './option/LiquidfillOptions';
import { TqlOptions } from './option/TqlOptions';
import { TextOptions } from './option/TextOptions';
import { GeomapOptions } from './option/GeomapOptions';
import { AdvancedScatterOptions } from './option/AdvanceScatter';
import { ConfirmableSelect } from '@/components/inputs/ConfirmableSelect';
import { ChartThemeList } from '@/utils/constants';
import { SelectFileBtn } from '@/components/buttons/SelectFileBtn';
import { OpenFileBtn } from '@/components/buttons/OpenFileBtn';
import { Button, Dropdown, Input, Page } from '@/design-system/components';
import { getRegistryStore } from '@/extensions/registryStore';
import { getExtensions } from '@/extensions/registry';

interface CreatePanelRightProps {
    pPanelOption: any;
    pSetPanelOption: any;
    pType: undefined | 'create' | 'edit';
    onSelectExtension(installName: string, typeId: string): void;
    extensionOptions?: ReactNode;
}

const CreatePanelRight = (props: CreatePanelRightProps) => {
    const { t } = useTranslation();
    const { pPanelOption, pSetPanelOption, pType, onSelectExtension, extensionOptions } = props;
    const store = getRegistryStore('main');
    const registry = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const entries = useMemo(() => getExtensions('dashboard.panels', registry.snapshot), [registry.snapshot]);
    const optionKey = (installName: string, typeId: string) => `extension:${installName}:${typeId}`;
    const labels = new Map(entries.map(({ installName, entry }) => [optionKey(installName, entry.panelType), `${entry.label} (${installName}/${entry.panelType})`]));
    const isExtension = pPanelOption.type === 'Extension';
    const childBoard = typeof pPanelOption.childBoard === 'string' ? pPanelOption.childBoard : '';
    const builtInType = isExtension ? undefined : chartTypeConverter(pPanelOption.type) as ChartType;
    const hasXAxis = useXAxis(builtInType);
    const hasYAxis = useYAxis(builtInType);
    const selected = isExtension ? optionKey(pPanelOption.extension?.installName, pPanelOption.extension?.typeId) : pPanelOption.type;
    const sChartTypeOptions = [...getAvailableChartTypeKeys(), ...labels.keys()];
    if (isExtension && !labels.has(selected)) {
        sChartTypeOptions.push(selected);
        labels.set(selected, `${pPanelOption.extension?.installName}/${pPanelOption.extension?.typeId} (unpublished)`);
    }

    const changeTypeOfSeriesOption = (event: ChangeEvent<HTMLInputElement>) => {
        const key = event.target.value;
        if (selected === key) return;
        const item = entries.find(({ installName, entry }) => optionKey(installName, entry.panelType) === key);
        if (item) { onSelectExtension(item.installName, item.entry.panelType); return; }
        if (!getAvailableChartTypeKeys().includes(key)) return;
        pSetPanelOption((previous: any) => {
            const { id, title, x, y, w, h } = previous;
            const base = isExtension ? { ...structuredClone(DefaultChartOption), id, title, x, y, w, h } : previous;
            return buildPanelOptionForType(base, key, pType);
        });
    };
    const changeHostOption = (field: 'title' | 'theme' | 'childBoard', value: string) => {
        pSetPanelOption((previous: any) => ({ ...previous, [field]: value || undefined }));
    };

    const getHasTrxBlock = useMemo(() => {
        if (pPanelOption?.transformBlockList?.length > 0) return true;
        else return false;
    }, [pPanelOption?.transformBlockList]);

    return (
        <Page style={{ padding: '8px 16px 8px 8px' }}>
            <Page.Body fullHeight style={{ padding: '8px', borderRadius: 'calc(4px * var(--neo-radius-scale, 1))', border: '1px solid var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' }}>
                <ConfirmableSelect
                    pConfirmTrigger="Geomap"
                    pConfirmMessage={t('panel-editor-ui.type-confirm.body')}
                    pUseConfirmRule={getHasTrxBlock}
                    pFontSize={14}
                    pWidth={'100%'}
                    pBorderRadius={4}
                    pValue={selected}
                    pHeight={30}
                    onChange={(aEvent: any) => changeTypeOfSeriesOption(aEvent)}
                    pOptions={sChartTypeOptions}
                    pOptionLabels={sChartTypeOptions.map((option) => labels.get(option) ?? t(`chart-type-choice.${option}.label`))}
                    data-testid="chart-type"
                    menuTestId="dashboard-panel-editor-type-menu"
                    confirmTestId="dashboard-panel-type-confirm"
                />
                {registry.status === 'error' && <>
                    <p role="status">{registry.message}</p>
                    <Button onClick={() => void store.reload()}>{t('extension-ui.retry.label')}</Button>
                </>}
                {isExtension ? <>
                    <Page.Divi />
                    <Page.Collapse pTrigger="Panel option" pInitOpen data-testid="panel-option-section">
                        <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                            <Input label={t('extension-ui.title.label')} fullWidth value={pPanelOption.title ?? ''} data-testid="title"
                                onChange={event => changeHostOption('title', event.target.value)} />
                            <Dropdown.Root label={t('extension-ui.theme.label')} fullWidth value={pPanelOption.theme ?? ''}
                                options={[{ label: t('extension-ui.default.label'), value: '' }, ...ChartThemeList.map(value => ({ label: value, value }))]}
                                onChange={(value: string) => changeHostOption('theme', value)}>
                                <Dropdown.Trigger data-testid="theme" />
                                <Dropdown.Menu><Dropdown.List /></Dropdown.Menu>
                            </Dropdown.Root>
                            <Input label={t('extension-ui.linked.label')} fullWidth placeholder="folder/board.dsh" value={childBoard}
                                data-testid="child-board-path" onChange={event => changeHostOption('childBoard', event.target.value)} />
                            <Page.DpRow style={{ gap: 8 }}>
                                <SelectFileBtn pType="dsh" pCallback={path => changeHostOption('childBoard', path)} />
                                <OpenFileBtn pType="dsh" pFileInfo={{ path: childBoard }} btnHeight="26px" />
                            </Page.DpRow>
                        </Page.ContentBlock>
                    </Page.Collapse>
                    {extensionOptions}
                </> : <>
                    {pPanelOption.type !== 'Tql chart' ? <ChartCommonOptions pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} /> : null}
                    {hasXAxis && pPanelOption?.xAxisOptions && (
                        <XAxisOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                    )}
                    {hasYAxis && pPanelOption?.yAxisOptions && (
                        <YAxisOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                    )}
                    <Page.Divi />
                    {CheckCustomChartType(pPanelOption.type) ? (
                        <>
                            {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.GEOMAP ? <GeomapOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} /> : null}
                            {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.TEXT ? <TextOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} /> : null}
                            {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.TQL ? <TqlOptions /> : null}
                            {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER ? (
                                <AdvancedScatterOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                            ) : null}
                        </>
                    ) : (
                        <Page.Collapse pTrigger={t('dashboard-chart-options.chart-option.label')} data-testid="chart-options">
                            <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                                {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.LINE ? <LineOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} /> : null}
                                {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.BAR ? <BarOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} /> : null}
                                {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.SCATTER ? (
                                    <ScatterOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                                ) : null}
                                {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.PIE ? <PieOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} /> : null}
                                {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.GAUGE ? <GaugeOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} /> : null}
                                {chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.LIQUID_FILL ? (
                                    <LiquidfillOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                                ) : null}
                            </Page.ContentBlock>
                        </Page.Collapse>
                    )}
                </>}
            </Page.Body>
        </Page>
    );
};
export default CreatePanelRight;
