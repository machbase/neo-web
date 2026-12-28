import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { Dropdown, Page } from '@/design-system/components';
import { useRefreshTimeOptions } from '@/i18n/refreshOptions';
import { fetchBlockBaseMinMax } from '@/dashboardRuntime/dashboardBaseMinMax';
import { boardDistanceSource, type DashboardVariables } from '@/utils/dashboardExport';
import { isDistanceEdgeSet } from '@/utils/distanceRange';
import DistanceRangeTab, { DistanceQuickWindows } from '@/components/modal/DistanceRangeTab';

interface DistanceRangeBlockProps {
    pPanelOption: any;
    pSetPanelOption: any;
    pVariables?: DashboardVariables;
}

/**
 * The distance (numeric base) counterpart of `TimeRangeBlock`: the per-panel custom range editor for
 * a panel whose base column is a distance rather than a timestamp.
 *
 * `last-1h` has no distance analogue and a date picker cannot express 138,000 m, so the whole time
 * body — pickers, quick time ranges — is replaced by the same `DistanceRangeTab` the Range modal
 * draws, bounded by *this* panel's own data extent. Refresh stays: it is per-panel polling and has
 * nothing to do with which axis the panel is on.
 *
 * Written to `panel.distanceRange` + `panel.useCustomDistance`, kind-separated from
 * `timeRange`/`useCustomTime` exactly as the board separates `dashboard.distanceRange` — a numeric
 * window and a time expression cannot share one field without something downstream reading metres
 * as milliseconds.
 */
export const DistanceRangeBlock = ({ pPanelOption, pSetPanelOption, pVariables }: DistanceRangeBlockProps) => {
    const { t } = useTranslation();
    const refreshTimeOptions = useRefreshTimeOptions();
    const block = pPanelOption?.blockList?.[0];
    const source = useMemo(() => boardDistanceSource({ variables: pVariables }, block), [block, pVariables]);
    const [measurement, setMeasurement] = useState<{ source: typeof source; bounds: { min: number; max: number } }>();
    const sBounds = measurement && measurement.source === source ? measurement.bounds : { min: 0, max: 0 };

    // The panel's own extent, not the board's first distance panel: this editor edits this panel.
    useEffect(() => {
        if (!source) return;
        let sCancelled = false;
        fetchBlockBaseMinMax(source.block, source.keys).then(bounds => {
            if (!sCancelled && bounds) setMeasurement({ source, bounds });
        }).catch(() => undefined);
        return () => {
            sCancelled = true;
        };
    }, [source]);

    const sRange = pPanelOption.distanceRange ?? { start: '', end: '' };
    const sHasStart = isDistanceEdgeSet(sRange.start);
    const sHasEnd = isDistanceEdgeSet(sRange.end);
    // Unset edges show the full extent — which is what the panel actually renders when it falls back
    // to the board — so the editor opens on what is on screen rather than on 0 – 0. A set edge is
    // passed through as stored: a number stays a number, `last-5000` stays an anchor.
    const sFrom = sHasStart ? sRange.start : sBounds.min;
    const sTo = sHasEnd ? sRange.end : sBounds.max;
    // Whether this panel actually owns the window on screen. Both the flag and a stored edge, because
    // the flag alone survives a Clear in older configs and an edge alone can be left by a partial edit.
    const sIsOverride = Boolean(pPanelOption.useCustomDistance) && (sHasStart || sHasEnd);

    const handleChange = (aFrom: number | string, aTo: number | string) => {
        pSetPanelOption((aPrev: any) => ({ ...aPrev, useCustomDistance: true, distanceRange: { start: aFrom, end: aTo } }));
    };

    // Back to following the board's distance range. Both edges cleared together: a half-set panel
    // override reads as "custom" while behaving like the board on one side.
    const handleClear = () => {
        pSetPanelOption((aPrev: any) => ({ ...aPrev, useCustomDistance: false, distanceRange: { start: '', end: '' } }));
    };

    const setRefresh = (aValue: string) => {
        pSetPanelOption((aPrev: any) => ({ ...aPrev, timeRange: { ...aPrev.timeRange, refresh: aValue } }));
    };

    return (
        <>
            <Page.ContentBlock pHoverNone style={{ padding: 0, margin: 0 }}>
                <Page.ContentTitle>{t('range-editor.custom-distance.label')}</Page.ContentTitle>
            </Page.ContentBlock>
            <Page.DpRow style={{ alignItems: 'start', padding: 0 }}>
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        <Dropdown.Root
                            label={t('public-time-range.refresh.label')}
                            labelPosition="left"
                            fullWidth
                            options={refreshTimeOptions}
                            value={pPanelOption.timeRange?.refresh ?? 'Off'}
                            onChange={setRefresh}
                            placeholder={t('public-time-range.refresh.placeholder')}
                        >
                            <Dropdown.Trigger data-testid="refresh" />
                            <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                                <Dropdown.List />
                            </Dropdown.Menu>
                        </Dropdown.Root>
                    </Page.ContentBlock>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        {/* Clear sits at the right of the readout, where the modal keeps its reset:
                            same control, same place, whichever of the two editors you are in. */}
                        <DistanceRangeTab
                            pBounds={sBounds}
                            pFrom={sFrom}
                            pTo={sTo}
                            pOnChange={handleChange}
                            pOnResetToFull={handleClear}
                            pResetLabel={t('range-editor.clear.label')}
                            pResetDisabled={!sIsOverride}
                            pBadge={t(sIsOverride ? 'range-editor.panel.label' : 'range-editor.board.label')}
                            pMuted={!sIsOverride}
                            pHideQuickWindows
                        />
                    </Page.ContentBlock>
                </Page.ContentBlock>
                {/* The quick windows go in the right-hand column, where the time editor keeps its
                    quick ranges — this row is wide, and stacked under the slider they would push
                    Clear off the bottom of the panel. */}
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <DistanceQuickWindows pBounds={sBounds} pOnSelect={handleChange} />
                </Page.ContentBlock>
            </Page.DpRow>
        </>
    );
};
