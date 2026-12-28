import { useTranslation } from 'react-i18next';
import { Dropdown, Input, Checkbox, Page } from '@/design-system/components';
import { useEffect, useState } from 'react';

import type { EditorDraftSession } from '../editorSession';
import fieldStyles from '../fields.module.scss';

interface LiquidfillOptionProps {
    session?: EditorDraftSession;
    pPanelOption: any;
    pSetPanelOption: any;
}

export const GeomapOptions = (props: LiquidfillOptionProps) => {
    const { t } = useTranslation();
    const { session, pPanelOption, pSetPanelOption } = props;
    const [sValueList, setValueList] = useState<any>(undefined);
    const sIntervalTypeList = ['none', 'sec', 'min', 'hour'];
    const sMarkerShapeList = ['marker', 'circleMarker', 'circle'];

    const HandleOption = (aEvent: any, aKey: any, idx?: number) => {
        let sApplyValue = undefined;
        if (Object.prototype.hasOwnProperty.call(aEvent.target, 'checked')) sApplyValue = aEvent.target.checked;
        else sApplyValue = aEvent.target.value;

        const key = idx === undefined ? undefined : session?.rows.keys[idx]?.rowKey;
        pSetPanelOption((prev: any) => {
            const position = key && session ? session.rowIndex(key) : idx;
            if (position !== undefined) {
                if (position < 0 || position >= prev.blockList.length) return prev;
                const list = [...prev.chartOptions[aKey]];
                list[position] = aKey === 'marker'
                    ? { ...list[position], [aEvent.target?.name === 'customSelect' ? 'shape' : 'radius']: sApplyValue }
                    : aEvent.target.idx;
                return { ...prev, chartOptions: { ...prev.chartOptions, [aKey]: list } };
            }
            return {
                ...prev,
                chartOptions: {
                    ...prev.chartOptions,
                    [aKey]: sApplyValue,
                },
            };
        });
    };

    useEffect(() => {
        const sTmpValueList: any = [];
        pPanelOption.blockList.map((block: any) => {
            sTmpValueList.push(
                block.values.map((value: any) => {
                    return value.alias !== '' ? value.alias : value.aggregator + '(' + value.value + ')';
                })
            );
        });
        setValueList(sTmpValueList);
    }, [pPanelOption.blockList]);

    return (
        <div className="text-options-wrap">
            <Page.Collapse title={t('dashboard-chart-options.tooltip.label')} data-testid="tooltip-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0, gap: '8px', display: 'flex', flexDirection: 'column' }}>
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.time.label')}
                        defaultChecked={pPanelOption.chartOptions?.tooltipTime ?? false}
                        onChange={(aEvent: any) => HandleOption(aEvent, 'tooltipTime')}
                        data-testid="time"
                    />
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.latitude-longitude.label')}
                        defaultChecked={pPanelOption.chartOptions?.tooltipCoor ?? false}
                        onChange={(aEvent: any) => HandleOption(aEvent, 'tooltipCoor')}
                        data-testid="latitude-longitude"
                    />
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.interval.label')} data-testid="interval-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Dropdown.Root
                        label={t('dashboard-chart-options.type.label')}
                        options={sIntervalTypeList.map((option) => ({ label: t(`chart-choice.interval.${option}.label`), value: option }))}
                        value={pPanelOption.chartOptions.intervalType || 'none'}
                        onChange={(value: string) => HandleOption({ target: { value } }, 'intervalType')}
                        fullWidth
                    >
                        <Dropdown.Trigger data-testid="type" />
                        <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <Input
                        label={t('dashboard-chart-options.value.label')}
                        type="number"
                        fullWidth
                        placeholder={t('dashboard-chart-options.auto.label')}
                        value={pPanelOption.chartOptions.intervalValue ?? ''}
                        onChange={(aEvent) => HandleOption(aEvent, 'intervalValue')}
                        data-testid="value"
                    />
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('dashboard-chart-options.map-option.label')} data-testid="map-option-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Checkbox
                        size="sm"
                        label={t('dashboard-chart-options.use-zoom-control.label')}
                        defaultChecked={pPanelOption.chartOptions?.useZoomControl ?? false}
                        onChange={(aEvent: any) => HandleOption(aEvent, 'useZoomControl')}
                        data-testid="use-zoom-control"
                    />
                    <Page.Divi />
                    <Page.Collapse pTrigger={t('dashboard-chart-options.series.label')} data-testid="series-section">
                        <Page.ContentBlock pHoverNone style={{ display: 'flex', padding: 0, gap: '4px', flexFlow: 'wrap' }}>
                            {pPanelOption.blockList.map((block: any, idx: number) => {
                                return (
                                    <div key={session?.rows.keys[idx].rowKey ?? block.id + 'opt-coor'} className={fieldStyles['marker-card']} data-testid={`marker-${encodeURIComponent(block.id)}`}>
                                        <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                                            <Dropdown.Root
                                                label={t('dashboard-chart-options.latitude.label')}
                                                options={(sValueList?.[idx] ?? []).map((option: string) => ({ label: option, value: option }))}
                                                value={pPanelOption.chartOptions?.coorLat?.[idx] >= 0 ? sValueList?.[idx]?.[pPanelOption.chartOptions?.coorLat?.[idx]] : ''}
                                                onChange={(value: string) => {
                                                    const targetIdx = sValueList?.[idx]?.indexOf(value);
                                                    HandleOption({ target: { idx: targetIdx } }, 'coorLat', idx);
                                                }}
                                                fullWidth
                                            >
                                                <Dropdown.Trigger data-testid="latitude" />
                                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                                    <Dropdown.List />
                                                </Dropdown.Menu>
                                            </Dropdown.Root>
                                            <Dropdown.Root
                                                label={t('dashboard-chart-options.longitude.label')}
                                                options={(sValueList?.[idx] ?? []).map((option: string) => ({ label: option, value: option }))}
                                                value={pPanelOption.chartOptions?.coorLon?.[idx] >= 0 ? sValueList?.[idx]?.[pPanelOption.chartOptions?.coorLon?.[idx]] : ''}
                                                onChange={(value: string) => {
                                                    const targetIdx = sValueList?.[idx]?.indexOf(value);
                                                    HandleOption({ target: { idx: targetIdx } }, 'coorLon', idx);
                                                }}
                                                fullWidth
                                            >
                                                <Dropdown.Trigger data-testid="longitude" />
                                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                                    <Dropdown.List />
                                                </Dropdown.Menu>
                                            </Dropdown.Root>
                                            <Dropdown.Root
                                                label={t(pPanelOption.chartOptions.marker?.[idx]?.shape === 'circleMarker' ? 'dashboard-chart-options.marker-shape-pixel.label' : pPanelOption.chartOptions.marker?.[idx]?.shape === 'circle' ? 'dashboard-chart-options.marker-shape-meter.label' : 'dashboard-chart-options.marker-shape.label')}
                                                options={sMarkerShapeList.map((option) => ({ label: t(`chart-choice.symbol.${option}.label`), value: option }))}
                                                value={pPanelOption.chartOptions.marker?.[idx]?.shape ?? 'circle'}
                                                onChange={(value: string) => HandleOption({ target: { value, name: 'customSelect' } }, 'marker', idx)}
                                                fullWidth
                                            >
                                                <Dropdown.Trigger data-testid="marker-shape" />
                                                <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                                    <Dropdown.List />
                                                </Dropdown.Menu>
                                            </Dropdown.Root>
                                            {pPanelOption.chartOptions.marker?.[idx]?.shape !== 'marker' && (
                                                <Input
                                                    label={t('dashboard-chart-options.marker-radius.label')}
                                                    type="number"
                                                    fullWidth
                                                    value={pPanelOption.chartOptions.marker?.[idx]?.radius ?? 30}
                                                    onChange={(aEvent) => HandleOption(aEvent, 'marker', idx)}
                                                    data-testid="marker-radius"
                                                />
                                            )}
                                        </Page.ContentBlock>
                                    </div>
                                );
                            })}
                        </Page.ContentBlock>
                    </Page.Collapse>
                </Page.ContentBlock>
            </Page.Collapse>
        </div>
    );
};
