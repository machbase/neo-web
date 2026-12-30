import { useTranslation } from 'react-i18next';
import { ChangeEvent, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChartCommonOptions } from './option/ChartCommonOptions';
import { CheckCustomChartType, chartTypeConverter, getAvailableChartTypeKeys } from '@/utils/eChartHelper';
import { exactBoardLink, readBoardFilePath } from '@/utils/filePath';
import type { EditorDraftSession } from './editorSession';
import { editorFor } from './editorDefinition';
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
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import { getExtensions } from '@/extensions/registry';

const optionsByCode = {
    [E_CHART_TYPE.LINE]: LineOptions, [E_CHART_TYPE.BAR]: BarOptions, [E_CHART_TYPE.SCATTER]: ScatterOptions,
    [E_CHART_TYPE.PIE]: PieOptions, [E_CHART_TYPE.GAUGE]: GaugeOptions, [E_CHART_TYPE.LIQUID_FILL]: LiquidfillOptions,
    [E_CHART_TYPE.TEXT]: TextOptions, [E_CHART_TYPE.TQL]: TqlOptions, [E_CHART_TYPE.GEOMAP]: GeomapOptions,
    [E_CHART_TYPE.ADV_SCATTER]: AdvancedScatterOptions,
};

interface CreatePanelRightProps {
    session: EditorDraftSession;
    pPanelOption: any;
    pSetPanelOption: any;
    pType: undefined | 'create' | 'edit';
    onSelectExtension(installName: string, typeId: string): void;
    extensionOptions?: ReactNode;
}

function BoardLinkField({ path, onChange }: { path: string; onChange: (value: string) => void }) {
    const { t } = useTranslation();
    // Preserve spaces while typing, including the one between two words. Only
    // typed text uses the SDK's whitespace rule. Existing paths are filenames.
    const [text, setText] = useState<string>();
    return <>
        <Input label={t('extension-ui.linked.label')} fullWidth placeholder="folder/board.dsh" value={text ?? path}
            data-testid="child-board-path" onBlur={() => setText(undefined)} onChange={event => {
                const input = event.target.value;
                setText(input);
                onChange(readBoardFilePath(input) ?? input);
            }} />
        <Page.DpRow style={{ gap: 8 }}>
            <SelectFileBtn pType="dsh" pCallback={file => {
                setText(undefined);
                onChange(exactBoardLink(file));
            }} />
            <OpenFileBtn pType="dsh" pFileInfo={{ path: exactBoardLink(path) }} btnHeight="26px" />
        </Page.DpRow>
    </>;
}

const CreatePanelRight = (props: CreatePanelRightProps) => {
    const { t } = useTranslation();
    const { session, pPanelOption, pSetPanelOption, pType, onSelectExtension, extensionOptions } = props;
    const store = getRegistryStore('main');
    const registry = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const entries = useMemo(() => getExtensions('dashboard.panels', registry.snapshot), [registry.snapshot]);
    const optionKey = (installName: string, typeId: string) => `extension:${installName}:${typeId}`;
    const labels = new Map(entries.map(({ installName, entry }) => [optionKey(installName, entry.panelType), `${entry.label} (${installName}/${entry.panelType})`]));
    const editor = editorFor(pPanelOption.type);
    const isExtension = editor.editor === 'module';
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
        if (item) {
            onSelectExtension(item.installName, item.entry.panelType);
            return;
        }
        if (!getAvailableChartTypeKeys().includes(key)) return;
        session.selectBuiltIn(key, pType);
    };
    const changeHostOption = (field: 'title' | 'theme' | 'childBoard', value: string) => {
        pSetPanelOption((previous: any) => ({ ...previous, [field]: value || undefined }));
    };

    const source = isExtension ? session.builtInDraft : pPanelOption;
    const getHasTrxBlock = editorFor(source?.type).family !== 'geomap' && !!source?.transformBlockList?.length;

    const Options = builtInType && optionsByCode[builtInType as keyof typeof optionsByCode];
    const optionProps = { pPanelOption, pSetPanelOption, session };
    const options = Options && <Options {...optionProps} />;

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
                            <BoardLinkField path={childBoard} onChange={value => changeHostOption('childBoard', value)} />
                        </Page.ContentBlock>
                    </Page.Collapse>
                    {extensionOptions}
                </> : <>
                    {editor.editor !== 'query' ? <ChartCommonOptions pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} /> : null}
                    {hasXAxis && pPanelOption?.xAxisOptions && (
                        <XAxisOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                    )}
                    {hasYAxis && pPanelOption?.yAxisOptions && (
                        <YAxisOptions pSetPanelOption={pSetPanelOption} pPanelOption={pPanelOption} />
                    )}
                    <Page.Divi />
                    {CheckCustomChartType(pPanelOption.type) ? options : (
                        <Page.Collapse pTrigger={t('dashboard-chart-options.chart-option.label')} data-testid="chart-options">
                            <Page.ContentBlock pHoverNone style={{ padding: 0 }}>{options}</Page.ContentBlock>
                        </Page.Collapse>
                    )}
                </>}
            </Page.Body>
        </Page>
    );
};
export default CreatePanelRight;
