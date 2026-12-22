import { panelDiagnostic, PanelValidationError, type PanelValidationIssue, type PanelValidationResult, type RequiredKeyDef } from './types';
import { TYPE_ALIASES, VALID_TYPES, BLOCK_CHART_TYPES, BASE_REQUIRED, TYPE_SPECIFIC_KEYS, TYPE_DEEP_VALIDATORS, validateBlockItem } from './dashboardSchema';
import { VALID_TAZ_CHART_TYPES, TAZ_PANEL_REQUIRED, validateTagSetItem } from './tazSchema';

function getDefault(def: RequiredKeyDef): any {
    if (def.defaultFactory) return def.defaultFactory();
    if (def.default !== undefined) return structuredClone(def.default);
    return undefined;
}

const shapeOf = (aValue: unknown): 'array' | 'object' | 'other' => (Array.isArray(aValue) ? 'array' : aValue !== null && typeof aValue === 'object' ? 'object' : 'other');

function repairKeys(target: any, defs: RequiredKeyDef[], repairedKeys: string[], issues: PanelValidationIssue[]): void {
    for (const def of defs) {
        const value = target[def.key];
        if (value === undefined || value === null) {
            const defaultVal = getDefault(def);
            if (defaultVal === undefined) {
                issues.push({ code: 'missing-field', params: { value: def.key } });
            } else {
                target[def.key] = defaultVal;
                repairedKeys.push(def.key);
            }
            continue;
        }
        // A value of the wrong shape is no value at all to the code that reads it (`timeRange: "Off"`,
        // `blockList: {}`): it crashed the panel, and editing the panel never touched it (#1547). Primitive
        // keys are left alone — a string where a number belongs can still work and is not ours to judge.
        const defaultVal = getDefault(def);
        const defaultShape = shapeOf(defaultVal);
        if (defaultShape === 'other') continue;
        if (shapeOf(value) !== defaultShape) {
            target[def.key] = defaultVal;
            repairedKeys.push(`${def.key} (shape)`);
        } else if (defaultShape === 'object' && def.default !== undefined) {
            // Fixed-shape records (time/distance range, TQL info) also need every field they are read by.
            // Option bags built by a factory are not filled: a missing option there has a meaning today.
            for (const subKey of Object.keys(defaultVal)) {
                if (value[subKey] === undefined || value[subKey] === null) {
                    value[subKey] = defaultVal[subKey];
                    repairedKeys.push(`${def.key}.${subKey}`);
                }
            }
        }
    }
}

function validationResult(panel: any, repairedKeys: string[], issues: PanelValidationIssue[]): PanelValidationResult {
    return { panel, repaired: repairedKeys.length > 0, repairedKeys, issues, errors: issues.map(panelDiagnostic), valid: issues.length === 0 };
}

export function requireDashboardPanel(panel: any) {
    const result = validateAndRepairDashboardPanel(panel);
    if (!result.valid) throw new PanelValidationError(result.issues);
    return result.panel;
}

export function validateAndRepairDashboardPanel(panel: any): PanelValidationResult {
    const repairedKeys: string[] = [];
    const issues: PanelValidationIssue[] = [];

    // Step 1: Validate & normalize type
    if (!panel?.type) {
        issues.push({ code: 'missing-type' });
        return validationResult(panel, repairedKeys, issues);
    }
    if (Object.prototype.hasOwnProperty.call(TYPE_ALIASES, panel.type)) {
        panel.type = TYPE_ALIASES[panel.type];
        repairedKeys.push('type (normalized)');
    }
    if (!VALID_TYPES.includes(panel.type)) {
        issues.push({ code: 'unknown-chart', params: { value: String(panel.type) } });
        return validationResult(panel, repairedKeys, issues);
    }

    // Step 2: Repair base required keys
    repairKeys(panel, BASE_REQUIRED, repairedKeys, issues);

    // Step 3: Repair type-specific required keys
    const typeKeys = TYPE_SPECIFIC_KEYS[panel.type];
    if (typeKeys) {
        repairKeys(panel, typeKeys, repairedKeys, issues);
    }

    // Step 4: Validate blockList items (only for types that use blocks)
    if (BLOCK_CHART_TYPES.has(panel.type) && Array.isArray(panel.blockList)) {
        panel.blockList.forEach((block: any, idx: number) => {
            const blockRepairs = validateBlockItem(block);
            blockRepairs.forEach((e) => repairedKeys.push(`blockList[${idx}].${e}`));
        });
    }

    // Step 5: Deep type-specific validators
    const deepValidator = TYPE_DEEP_VALIDATORS[panel.type];
    if (deepValidator) {
        const deepRepairs = deepValidator(panel);
        repairedKeys.push(...deepRepairs);
    }

    // Step 6: Conditional key validation
    if (panel.useCustomTime && !panel.timeRange) {
        panel.timeRange = { start: '', end: '', refresh: 'Off' };
        repairedKeys.push('timeRange (conditional)');
    }

    return validationResult(panel, repairedKeys, issues);
}

export function validateAndRepairTazPanel(panel: any): PanelValidationResult {
    const repairedKeys: string[] = [];
    const issues: PanelValidationIssue[] = [];

    // Step 1: Validate chart_type
    if (panel.chart_type && !VALID_TAZ_CHART_TYPES.includes(panel.chart_type)) {
        panel.chart_type = 'Line';
        repairedKeys.push('chart_type (invalid → Line)');
    }

    // Step 2: Repair required keys
    repairKeys(panel, TAZ_PANEL_REQUIRED, repairedKeys, issues);

    // Step 3: Validate tag_set items
    if (Array.isArray(panel.tag_set)) {
        panel.tag_set.forEach((tag: any, idx: number) => {
            const tagRepairs = validateTagSetItem(tag);
            tagRepairs.forEach((e) => repairedKeys.push(`tag_set[${idx}].${e}`));
        });
    }

    // Step 4: Conditional validation
    if (panel.use_time_keeper === 'Y' && (!panel.time_keeper || typeof panel.time_keeper !== 'object')) {
        panel.time_keeper = { startPanelTime: 0, endPanelTime: 0, startNaviTime: 0, endNaviTime: 0 };
        repairedKeys.push('time_keeper (conditional)');
    }

    return validationResult(panel, repairedKeys, issues);
}
