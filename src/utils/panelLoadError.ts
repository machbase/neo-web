import { SqlResDataType } from './dashboardTypes/sqlTypes';
import { VARIABLE_REGEX } from './dashboardVariableText';
import { CheckObjectKey } from './dashboardTypes/objectKey';
import {
    DIFF_LIST, SEPARATE_DIFF, GEOMAP_AGGREGATOR_LIST as geomapAggregatorList, LOG_AGGREGATOR_LIST as logAggregatorList,
    NAME_VALUE_AGGREGATOR_LIST as nameValueAggregatorList, NAME_VALUE_VIRTUAL_AGG_LIST as nameValueVirtualAggList,
    TAG_AGGREGATOR_LIST as tagAggregatorList,
} from './aggregatorConstants';
import { chartTypeConverter } from './eChartHelper';
import type { TransformBlockType } from './dashboardTypes/transformTypes';
import { getVersionByKey } from './version/utils';
import { requireDashboardPanel, PanelValidationError, type PanelValidationIssue, BLOCK_CHART_TYPES, AXIS_CHART_TYPES } from './panelValidator';
import type { ExternalError } from './domainIssue';
import { getDefaultTimeFieldColumn } from './timeFieldColumns';
import { findUnitById } from './Chart/AxisConstants';

// A unit is persisted into a saved dashboard as the whole UnitItem snapshot (`{ id, label, suffix,
// sourceScale, outFormat }`), not as its id, so a panel keeps whatever UNITS carried on the day it
// was saved. When a unit definition is corrected — the Data group's suffix was 'B/s' where it should
// have been 'B', so `bytes (SI)` axis labels read '6.5 GB/s' — the fix reaches new panels only, and
// every already-saved dashboard keeps rendering the old label forever. So re-read each persisted
// snapshot from UNITS by id on load. `outFormat` is what identifies a snapshot: no other persisted
// dashboard object carries it.
const IsUnitSnapshot = (aValue: any): boolean =>
    !!aValue && typeof aValue === 'object' && !Array.isArray(aValue) && typeof aValue.id === 'string' && CheckObjectKey(aValue, 'outFormat');

export const RefreshUnitSnapshots = (aValue: any): any => {
    if (Array.isArray(aValue)) return aValue.map(RefreshUnitSnapshots);
    if (!aValue || typeof aValue !== 'object') return aValue;
    // The extension owns its payload. Even a nested {id, outFormat} can be user data.
    if (aValue.type === 'Extension' && aValue.extension) {
        const { extension, ...panel } = aValue;
        return { ...RefreshUnitSnapshots(panel), extension };
    }
    // An id no longer in UNITS is left as it is — a snapshot we cannot resolve still formats.
    if (IsUnitSnapshot(aValue)) return findUnitById(aValue.id) ?? aValue;
    const sResult: any = {};
    for (const sKey of Object.keys(aValue)) sResult[sKey] = RefreshUnitSnapshots(aValue[sKey]);
    return sResult;
};

/**
 * Repairs one dashboard panel in place and returns it. Throws when the panel cannot be repaired
 * (unknown type, a list field that is not a list, …) — the caller decides what a failure means.
 */
export const repairDashboardPanel = (aRawPanel: any) => {
    // Saved extension panels are opaque to chart migrations.
    if (aRawPanel?.type === 'Extension') return aRawPanel;

    // Phase 1: Validate and repair (structural integrity)
    const sValidated = requireDashboardPanel(aRawPanel);

    // Phase 2: Semantic compatibility patches (type-aware)
    // Re-read every persisted unit snapshot from UNITS before anything reads a suffix off it.
    const aPanel = RefreshUnitSnapshots(sValidated);

    // Version stamp (all types)
    aPanel.version = getVersionByKey(aPanel);

    // Axis patches: only for types that use axes
    if (AXIS_CHART_TYPES.has(aPanel.type)) {
        if (aPanel.xAxisOptions?.[0]?.type === 'category') aPanel.xAxisOptions[0].type = 'time';

        // X-Axis opt
        aPanel.xAxisOptions = aPanel.xAxisOptions.map((xAxisOpt: any) => {
            const sTmpXAxis = JSON.parse(JSON.stringify(xAxisOpt));
            if (!xAxisOpt?.axisLabel) sTmpXAxis.axisLabel = { hideOverlap: true };
            if (!xAxisOpt?.useBlockList) sTmpXAxis.useBlockList = [0];
            if (!xAxisOpt?.axisLine) sTmpXAxis.axisLine = { show: true, onZero: false };
            if (!xAxisOpt?.label) sTmpXAxis.label = { name: 'value', key: 'value', title: '', unit: '', decimals: undefined, squared: 0 };
            return sTmpXAxis;
        });
        // Y-Axis opt
        aPanel.yAxisOptions = aPanel.yAxisOptions.map((yAxisOpt: any) => {
            const sTmpYAxis = JSON.parse(JSON.stringify(yAxisOpt));
            if (!yAxisOpt?.axisLabel) sTmpYAxis.axisLabel = { offset: '' };
            if (!yAxisOpt?.axisLine) sTmpYAxis.axisLine = { show: true, onZero: false };
            return sTmpYAxis;
        });
    }

    // Block patches: only for types that use blocks
    if (BLOCK_CHART_TYPES.has(aPanel.type)) {
        const sResultPanel = aPanel;
        const sBlockList: any = aPanel.blockList;
        const sTrxBlockList: TransformBlockType[] = aPanel.transformBlockList;
        const sChartType: string = chartTypeConverter(aPanel.type);
        const sResDataType: string = SqlResDataType(sChartType);

        const sValidBlockList = sBlockList.map((aBlock: any) => {
            // Set block formula valid
            if (!CheckObjectKey(aBlock, 'isValidMath')) aBlock.isValidMath = true;
            // Set block visibility
            if (!CheckObjectKey(aBlock, 'isVisible')) aBlock.isVisible = true;
            // Skip validate variableBlock
            const sIsVariableBlock = aBlock.table.match(VARIABLE_REGEX);
            if (sIsVariableBlock) return aBlock;
            // Check full query
            const sHasKeyFullQuery = CheckObjectKey(aBlock, 'customFullTyping');
            const sResult: any = sHasKeyFullQuery
                ? {
                      ...aBlock,
                      customFullTyping: {
                          ...aBlock.customFullTyping,
                          dirty: aBlock.customFullTyping.dirty ?? aBlock.customFullTyping.text?.trim() !== '',
                      },
                  }
                : { ...aBlock, customFullTyping: { use: false, text: '', dirty: false } };
            let DEFAULT_AGGREGATOR: string = 'count';
            let sAggList: string[] = [];
            if (sResDataType === 'TIME_VALUE') {
                const sAggregatorList = aBlock.type === 'tag' ? tagAggregatorList : logAggregatorList;
                sAggList = SEPARATE_DIFF ? sAggregatorList : [...sAggregatorList, ...DIFF_LIST];
            }
            if (sResDataType === 'NAME_VALUE') {
                if (aBlock.table.includes('V$')) {
                    DEFAULT_AGGREGATOR = 'sum';
                    sAggList = nameValueVirtualAggList;
                } else {
                    DEFAULT_AGGREGATOR = 'last value';
                    sAggList = nameValueAggregatorList;
                }
            }
            if (aPanel.type === 'Geomap') {
                DEFAULT_AGGREGATOR = 'value';
                sAggList = geomapAggregatorList;
            }

            if (aBlock.useCustom) {
                // Values
                const sValueList = aBlock.values;
                const sValidValueList = sValueList.map((aValue: any) => {
                    if (sAggList.includes(aValue.aggregator)) return aValue;
                    else {
                        return {
                            ...aValue,
                            aggregator: DEFAULT_AGGREGATOR,
                        };
                    }
                });
                sResult.values = sValidValueList;
                // Duration
                sResult.duration = sResult?.duration ?? { from: '', to: '' };
            } else {
                // NAME column
                if (aBlock.name === '' || typeof aBlock.name !== 'string') sResult.name = aBlock.tableInfo?.[0]?.[0] ?? '';
                // TIME column
                if (aBlock.time === '' || typeof aBlock.time !== 'string') sResult.time = getDefaultTimeFieldColumn(aBlock.tableInfo) || (aBlock.tableInfo?.[1]?.[0] ?? 'TIME');
                // VALUE column
                if (aBlock.value === '' || typeof aBlock.value !== 'string') sResult.value = aBlock.tableInfo?.[2]?.[0] ?? 'VALUE';
                // AGG
                if (!sAggList.includes(aBlock.aggregator)) sResult.aggregator = DEFAULT_AGGREGATOR;
            }

            return sResult;
        });
        const sValidTrxBlockList = sTrxBlockList.map((aTrxBlock: TransformBlockType) => {
            if (!CheckObjectKey(aTrxBlock, 'isVisible')) aTrxBlock.isVisible = true;
            return aTrxBlock;
        });
        sResultPanel.blockList = sValidBlockList;
        sResultPanel.transformBlockList = sValidTrxBlockList;
        return sResultPanel;
    }

    return aPanel;
};

export type PanelLoadError = { kind: 'validation'; issues: PanelValidationIssue[] } | ExternalError;

/**
 * Why this panel cannot be shown, or undefined when it can — the loader's own repair, run on a copy.
 * The loader keeps a panel it cannot repair exactly as it was in the file (#1547): dropping it lost it
 * on the next save, and throwing lost the whole board. The panel renders through this check so it
 * shows as an error card in its own grid cell. Nothing is stored on the panel, so nothing extra
 * reaches the saved file.
 */
const sPanelLoadErrors = new WeakMap<object, PanelLoadError | undefined>();
export const getPanelLoadError = (aPanel: any): PanelLoadError | undefined => {
    // Panels in state are replaced, never mutated, so the answer for one object never changes.
    if (aPanel !== null && typeof aPanel === 'object' && sPanelLoadErrors.has(aPanel)) return sPanelLoadErrors.get(aPanel);
    let sError: PanelLoadError | undefined;
    try {
        repairDashboardPanel(JSON.parse(JSON.stringify(aPanel ?? null)));
    } catch (aError) {
        sError = aError instanceof PanelValidationError
            ? { kind: 'validation', issues: aError.issues }
            : { kind: 'external', message: aError instanceof Error ? aError.message : String(aError) };
    }
    if (aPanel !== null && typeof aPanel === 'object') sPanelLoadErrors.set(aPanel, sError);
    return sError;
};
