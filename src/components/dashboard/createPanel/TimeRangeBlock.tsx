import { useTranslation } from 'react-i18next';
import { VscTrash } from '@/assets/icons/Icon';
import { Button, DatePicker, Dropdown, Page, QuickTimeRange } from '@/design-system/components';
import { useRefreshTimeOptions } from '@/i18n/refreshOptions';
import { TIME_RANGE, TIME_RANGE_NOW } from '@/utils/constants';

interface TimeRangeBlockProps {
    pPanelOption: any;
    pSetPanelOption: any;
    /**
     * Enable "last" to "now" string conversion for TQL compatibility
     */
    pEnableLastToNowConversion?: boolean;
    /**
     * Use TIME_RANGE_NOW instead of TIME_RANGE for TQL charts
     */
    pUseTqlTimeRange?: boolean;
}

/**
 * Reusable time range configuration component
 * Used in both standard dashboard panels and TQL chart panels
 */
export const TimeRangeBlock = ({ pPanelOption, pSetPanelOption, pEnableLastToNowConversion = false, pUseTqlTimeRange = false }: TimeRangeBlockProps) => {
    const { t } = useTranslation();
    const refreshTimeOptions = useRefreshTimeOptions();
    const setUseTimePicker = (aKey: string, aValue: any) => {
        pSetPanelOption((aPrev: any) => {
            return { ...aPrev, timeRange: { ...aPrev.timeRange, [aKey]: aValue } };
        });
    };

    const handleTime = (aKey: string, aEvent: any) => {
        let sUseCustomTime: boolean = false;
        let sTimeRange: any = null;

        if (aKey === 'start') {
            sUseCustomTime = aEvent !== '' && pPanelOption.timeRange.end !== '';
            sTimeRange = { ...pPanelOption.timeRange, [aKey]: aEvent };
        } else if (aKey === 'end') {
            sUseCustomTime = aEvent !== '' && pPanelOption.timeRange.start !== '';
            sTimeRange = { ...pPanelOption.timeRange, [aKey]: aEvent };
        } else {
            // Clear case
            sTimeRange = { ...pPanelOption.timeRange, start: '', end: '' };
        }

        // TQL compatibility: convert "last" to "now" for backward compatibility
        if (pEnableLastToNowConversion && typeof sTimeRange.start === 'string') {
            if (sTimeRange.start.toLowerCase().includes('last')) {
                sTimeRange.start = sTimeRange.start.toLowerCase().replace('last', 'now');
            }
        }
        if (pEnableLastToNowConversion && typeof sTimeRange.end === 'string') {
            if (sTimeRange.end.toLowerCase().includes('last')) {
                sTimeRange.end = sTimeRange.end.toLowerCase().replace('last', 'now');
            }
        }

        pSetPanelOption((aPrev: any) => {
            return { ...aPrev, useCustomTime: sUseCustomTime, timeRange: sTimeRange };
        });
    };

    const handleQuickTime = (aValue: any) => {
        pSetPanelOption((aPrev: any) => {
            return { ...aPrev, useCustomTime: true, timeRange: { ...aPrev.timeRange, start: aValue.value[0], end: aValue.value[1] } };
        });
    };

    return (
        <>
            <Page.ContentBlock pHoverNone style={{ padding: 0, margin: 0 }}>
                <Page.ContentTitle>{t('range-editor.custom-time.label')}</Page.ContentTitle>
            </Page.ContentBlock>
            <Page.DpRow style={{ alignItems: 'start', padding: 0 }}>
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        <Dropdown.Root
                            label={t('public-time-range.refresh.label')}
                            labelPosition="left"
                            fullWidth
                            options={refreshTimeOptions}
                            value={pPanelOption.timeRange.refresh}
                            onChange={(value: string) => setUseTimePicker('refresh', value)}
                            placeholder={t('public-time-range.refresh.placeholder')}
                        >
                            <Dropdown.Trigger data-testid="refresh" />
                            <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                <Dropdown.List />
                            </Dropdown.Menu>
                        </Dropdown.Root>
                    </Page.ContentBlock>
                    <Page.Space />
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        <DatePicker
                            pLabel={t('range-editor.from.label')}
                            pTestId="from"
                            pTopPixel={32}
                            pTimeValue={pPanelOption.timeRange.start ?? ''}
                            onChange={(date: any) => handleTime('start', date.target.value)}
                            pSetApply={(date: any) => handleTime('start', date)}
                        />
                    </Page.ContentBlock>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        <DatePicker
                            pLabel={t('range-editor.to.label')}
                            pTestId="to"
                            pTopPixel={32}
                            pTimeValue={pPanelOption.timeRange.end ?? ''}
                            onChange={(date: any) => handleTime('end', date.target.value)}
                            pSetApply={(date: any) => handleTime('end', date)}
                        />
                    </Page.ContentBlock>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        <Page.DpRow style={{ justifyContent: 'end' }}>
                            <Button variant="ghost" onClick={() => handleTime('', '')} data-testid="clear">
                                <VscTrash size={16} />
                                <span>{t('range-editor.clear.label')}</span>
                            </Button>
                        </Page.DpRow>
                    </Page.ContentBlock>
                </Page.ContentBlock>
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <QuickTimeRange translatePresets options={pUseTqlTimeRange ? [TIME_RANGE_NOW] : TIME_RANGE} onSelect={handleQuickTime} title="" />
                </Page.ContentBlock>
            </Page.DpRow>
        </>
    );
};
