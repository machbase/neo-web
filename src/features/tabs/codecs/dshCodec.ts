import type { VARIABLE_TYPE } from '@/components/dashboard/variable/defaultVariables';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { repairDshPanel } from './dshPanel';

type Range = Readonly<{ start: string | number; end: string | number }>;

// Only the contents of the "dashboard" field belong to the document. Unknown panel shapes
// and additional dashboard settings must survive a round trip.
export interface DashboardDocument {
    readonly title?: string;
    readonly timeRange: Range & { readonly refresh: string };
    readonly distanceRange: Range;
    readonly variables: readonly VARIABLE_TYPE[];
    readonly panels: readonly unknown[];
    readonly [key: string]: unknown;
}

export function createEmptyDshDocument(): DashboardDocument {
    return {
        timeRange: { start: 'now-3h', end: 'now', refresh: 'Off' },
        distanceRange: { start: '', end: '' },
        panels: [],
        variables: [],
    };
}

// A legacy caller can spread a tab into a document. Only filter this level, since
// panels and variables have real id, name and type fields of their own.
const tabFields = new Set([
    'id', 'name', 'path', 'type', 'code', 'savedCode', 'savedBaseline', 'isSaved', 'panelHeader', 'shell', 'sheet',
    'range_bgn', 'range_end', 'autoRun', 'refreshKey', 'mode', 'hasUnsavedTazChanges', '_CHEAT_SHEET', 'templateKey',
    'template', 'documentId', 'versionFloor', 'boardTimeRange', 'boardNumericRange', 'unreadablePanels', 'loadWarning',
]);

function dashboardContent(document: Readonly<Record<string, unknown>>) {
    return Object.fromEntries(Object.entries(document).filter(([key]) => !tabFields.has(key)));
}

export type DshFormatErrorCode = 'missing-dashboard' | 'invalid-panels';

export class DshFormatError extends Error {
    constructor(readonly code: DshFormatErrorCode, message: string) {
        super(message);
        this.name = 'DshFormatError';
    }
}

export function decodeDsh(raw: unknown): { document: DashboardDocument; rawDashboardJson: string } {
    const file: unknown = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
    if (!isPlainObject(file) || !isPlainObject(file.dashboard)) {
        throw new DshFormatError('missing-dashboard', 'Not a dashboard file: "dashboard" is missing.');
    }
    const dashboard = file.dashboard;
    if (dashboard.panels != null && !Array.isArray(dashboard.panels)) {
        throw new DshFormatError('invalid-panels', 'Not a dashboard file: "panels" is not a list.');
    }
    const rawDashboardJson = JSON.stringify(dashboard);
    const defaults = createEmptyDshDocument();
    dashboard.variables ||= defaults.variables;
    dashboard.timeRange ||= defaults.timeRange;
    dashboard.panels = (dashboard.panels ?? []).map(repairDshPanel);
    dashboard.distanceRange ||= defaults.distanceRange;
    return { document: dashboard as DashboardDocument, rawDashboardJson };
}

export function encodeDsh(document: DashboardDocument): string {
    return JSON.stringify({ dashboard: dashboardContent(document) });
}

export function isDshContentEqual(document: { readonly panels: readonly unknown[]; readonly [key: string]: unknown }, baseline: string): boolean {
    const current = JSON.stringify(dashboardContent(document));
    if (current === baseline) return true;
    // Older panels omit empty distance controls, the label offset and the
    // typing flag, and legacy files may contain mixed-in tab fields. Strip tab
    // keys symmetrically and compare panel defaults on a private copy only.
    let saved: unknown;
    try { saved = JSON.parse(baseline); } catch { return false; }
    if (!isPlainObject(saved)) return false;
    const cleanSaved = dashboardContent(saved);
    if (current === JSON.stringify(cleanSaved)) return true;
    if (!document.panels?.length || !Array.isArray(cleanSaved.panels) || cleanSaved.panels.length !== document.panels.length) return false;
    for (const [index, panel] of cleanSaved.panels.entries()) {
        const live = document.panels[index];
        if (!isPlainObject(panel) || !isPlainObject(live)) continue;
        if (!('distanceRange' in panel) && 'distanceRange' in live) panel.distanceRange = { start: '', end: '' };
        if (!('useCustomDistance' in panel) && 'useCustomDistance' in live) panel.useCustomDistance = false;
        if (Array.isArray(panel.blockList)) {
            for (const block of panel.blockList) {
                const typing = block?.customFullTyping;
                if (isPlainObject(typing) && !('dirty' in typing) && typing.text === '') typing.dirty = false;
            }
        }
        if (Array.isArray(panel.yAxisOptions)) {
            for (const axis of panel.yAxisOptions) {
                if (isPlainObject(axis) && !('axisLabel' in axis)) axis.axisLabel = { offset: '' };
            }
        }
    }
    return current === JSON.stringify(cleanSaved);
}
