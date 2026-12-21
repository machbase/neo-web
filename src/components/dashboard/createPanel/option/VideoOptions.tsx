import { useTranslation } from 'react-i18next';
import { Page, Input, ColorPicker, Dropdown, Button } from '@/design-system/components';
import { generateUUID } from '@/utils';
import { ChartThemeList } from '@/utils/constants';
import { VscClose } from 'react-icons/vsc';
import { SelectFileBtn } from '@/components/buttons/SelectFileBtn';
import { OpenFileBtn } from '@/components/buttons/OpenFileBtn';

export interface DependentType {
    panels: string[];
    color: string;
}

interface PanelInfo {
    id: string;
    title: string;
    typeLabel: string;
}

interface VideoOptionsProps {
    pPanelOption: any;
    pSetPanelOption: any;
    pBoardInfo?: any;
}

const CHART_TYPES = ['Line', 'Bar', 'Scatter', 'Liquid fill', 'Pie', 'Gauge', 'Geomap'];

export const VideoOptions = ({ pPanelOption, pSetPanelOption, pBoardInfo }: VideoOptionsProps) => {
    const { t } = useTranslation();
    const dependentInfo: DependentType = { ...pPanelOption.chartOptions.dependent };

    // Get available chart panels from dashboard (exclude current panel and non-chart types)
    const availablePanels: PanelInfo[] = (pBoardInfo?.dashboard?.panels ?? [])
        .flatMap((panel: any) => {
            const type = /^liquid ?fill$/i.test(panel.type) ? 'Liquid fill' : panel.type;
            if (panel.id === pPanelOption.id || !CHART_TYPES.includes(type)) return [];
            const typeLabel = t(`chart-type-choice.${type}.label`);
            return [{ id: panel.id, title: panel.title || t('video-options.default-panel.label', { type: typeLabel }), typeLabel }];
        });

    const selectedPanels = availablePanels.filter((panel) => dependentInfo.panels?.includes(panel.id));

    const handleAddPanel = (panelId: string) => {
        if (dependentInfo.panels.includes(panelId)) return;
        pSetPanelOption((prev: any) => ({
            ...prev,
            chartOptions: {
                ...prev.chartOptions,
                dependent: {
                    ...prev.chartOptions.dependent,
                    panels: [...(prev.chartOptions.dependent?.panels ?? []), panelId],
                },
            },
        }));
    };

    const handleRemovePanel = (panelId: string) => {
        pSetPanelOption((prev: any) => ({
            ...prev,
            chartOptions: {
                ...prev.chartOptions,
                dependent: {
                    ...prev.chartOptions.dependent,
                    panels: (prev.chartOptions.dependent?.panels ?? []).filter((id: string) => id !== panelId),
                },
            },
        }));
    };

    const handleDependentColor = (color: string) => {
        pSetPanelOption((prev: any) => ({
            ...prev,
            chartOptions: {
                ...prev.chartOptions,
                dependent: {
                    ...prev.chartOptions.dependent,
                    color: color,
                },
            },
        }));
    };

    const handleChildBoard = (path: string) => {
        pSetPanelOption((prev: any) => ({
            ...prev,
            chartOptions: {
                ...prev.chartOptions,
                childBoard: path,
            },
        }));
    };

    const handleCustomOption = (aValue: string | boolean, aKey: string) => {
        pSetPanelOption((aPrev: any) => ({
            ...aPrev,
            id: generateUUID(),
            [aKey]: aValue,
        }));
    };

    const handleCommonOption = (aValue: string | boolean, aKey: string) => {
        pSetPanelOption((aPrev: any) => ({
            ...aPrev,
            id: generateUUID(),
            commonOptions: {
                ...aPrev.commonOptions,
                [aKey]: aValue,
                isInsideTitle: true,
            },
        }));
    };

    const handleTitle = (aEvent: any) => {
        handleCustomOption(aEvent.target.value, 'title');
        handleCommonOption(aEvent.target.value, 'title');
    };

    // Filter out already selected panels from dropdown options
    const dropdownOptions = availablePanels
        .filter((panel) => !dependentInfo.panels.includes(panel.id))
        .map((panel) => ({
            label: `[${panel.typeLabel}] ${panel.title}`,
            value: panel.id,
        }));

    return (
        <>
            <Page.Collapse pTrigger={t('dashboard-chart-options.panel-option.label')} pInitOpen data-testid="panel-option-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Input label={t('dashboard-chart-options.header.title')} type="text" fullWidth value={pPanelOption.title} onChange={(aEvent: any) => handleTitle(aEvent)} data-testid="title" />
                    <Page.Space />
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
            <Page.Divi />

            {/* DEPENDENT */}
            <Page.Collapse title={t('video-options.dependent.label')} data-testid="dependent-option-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.ContentDesc>{t('video-options.linked.label')}</Page.ContentDesc>
                    <Page.Space />

                    {/* Selected panels list */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '8px' }}>
                        {selectedPanels?.map((panel) => (
                            <div
                                key={panel.id}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '8px 12px',
                                    backgroundColor: 'var(--neo-bg-elevated, #2c2c2c)',
                                    borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                                    border: '1px solid var(--neo-border-color-default, rgba(255, 255, 255, 0.13))',
                                    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.15)',
                                }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '12px', color: 'var(--text-secondary, var(--neo-text-tertiary, #a3a3a3))' }}>{panel.typeLabel}</span>
                                    <span style={{ fontSize: '13px' }}>{panel.title}</span>
                                </div>
                                <Button size="xsm" variant="ghost" icon={<VscClose />} style={{ cursor: 'pointer', opacity: 0.6 }} onClick={() => handleRemovePanel(panel.id)} aria-label={t('video-options.remove.label', { title: panel.title })} />
                            </div>
                        ))}
                    </div>

                    {/* Add panel dropdown or empty message */}
                    {availablePanels.length === 0 ? (
                        <Page.ContentDesc style={{ color: 'var(--neo-text-tertiary, #a3a3a3)', fontStyle: 'italic' }}>{t('video-options.none.label')}</Page.ContentDesc>
                    ) : dropdownOptions.length > 0 ? (
                        <Dropdown.Root label="" options={dropdownOptions} value="" onChange={(val) => handleAddPanel(val)} placeholder={t('video-options.add.label')} fullWidth>
                            <Dropdown.Trigger />
                            <Dropdown.Menu>
                                <Dropdown.List />
                            </Dropdown.Menu>
                        </Dropdown.Root>
                    ) : null}
                    <Page.Space />
                    <Page.Divi />
                    <Page.Space />
                    <Page.DpRow style={{ gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Page.ContentDesc>{t('video-options.color.label')}</Page.ContentDesc>
                        <ColorPicker color={pPanelOption?.chartOptions.dependent.color ?? '#009CE0'} onChange={handleDependentColor} />
                    </Page.DpRow>
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />

            {/* CHILD BOARD */}
            <Page.Collapse title={t('video-options.child.label')} data-testid="child-dashboard-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.DpRow style={{ gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <Input
                            label={t('video-options.path.label')}
                            labelPosition="top"
                            fullWidth
                            type="text"
                            value={pPanelOption.chartOptions?.childBoard ?? ''}
                            onChange={(aEvent: any) => handleChildBoard(aEvent.target.value)}
                            size="md"
                            data-testid="path"
                        />
                        <SelectFileBtn pType="dsh" pCallback={(aPath: string) => handleChildBoard(aPath)} />
                        <OpenFileBtn pType="dsh" pFileInfo={{ path: pPanelOption.chartOptions?.childBoard ?? '' }} />
                    </Page.DpRow>
                </Page.ContentBlock>
            </Page.Collapse>
        </>
    );
};
