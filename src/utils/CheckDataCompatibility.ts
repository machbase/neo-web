import { readSyncGroups } from './dashboardSyncGroups';
import { useExperiment } from '@/hooks/useExperiment';
import { repairDashboardPanel } from './panelLoadError';

export { VARIABLE_REGEX, VARIABLE_RM_REGEX } from './dashboardVariableText';
export { RefreshUnitSnapshots, getPanelLoadError, type PanelLoadError } from './panelLoadError';

export class DashboardShapeError extends Error {
    constructor(readonly code: 'missing-dashboard' | 'invalid-panels') {
        super(code === 'missing-dashboard' ? 'Not a dashboard file: "dashboard" is missing.' : 'Not a dashboard file: "panels" is not a list.');
        this.name = 'DashboardShapeError';
    }
}

/**
 * Why a parsed `.dsh` is not a dashboard, or null when it is one. The repair below fills keys a
 * dashboard is missing; it cannot turn `[]`, `{}` or `{"dashboard": null}` into one, and those used to
 * open as an empty board with no notice, or (panels not a list) fail further in (#1563).
 */
const checkDashboardShape = (aParsed: unknown): DashboardShapeError | null => {
    const sDashboard = (aParsed as any)?.dashboard;
    if (!sDashboard || typeof sDashboard !== 'object' || Array.isArray(sDashboard)) return new DashboardShapeError('missing-dashboard');
    if (sDashboard.panels != null && !Array.isArray(sDashboard.panels)) return new DashboardShapeError('invalid-panels');
    return null;
};

export const dashboardShapeError = (aParsed: unknown): string | null => checkDashboardShape(aParsed)?.message ?? null;

const DashboardCompatibility = (aData: any) => {
    const sDashboardInfo = JSON.parse(aData);
    const sShapeError = checkDashboardShape(sDashboardInfo);
    if (sShapeError) throw sShapeError;

    if ('syncGroups' in sDashboardInfo.dashboard) {
        sDashboardInfo.dashboard.syncGroups = readSyncGroups(sDashboardInfo.dashboard.syncGroups);
    }

    // Check variables
    if (!sDashboardInfo?.dashboard?.variables) {
        sDashboardInfo.dashboard = {
            ...sDashboardInfo.dashboard,
            variables: [],
        };
    }

    // Backfill the board time range. Every reader dereferences `dashboard.timeRange.refresh` directly,
    // so a board saved without it took the whole app down on open (#1547). Same value a new dashboard gets.
    if (!sDashboardInfo?.dashboard?.timeRange) {
        sDashboardInfo.dashboard = {
            ...sDashboardInfo.dashboard,
            timeRange: { start: 'now-3h', end: 'now', refresh: 'Off' },
        };
    }

    // Backfill the panel list. A board saved without one opened as a blank tab, toolbar and all,
    // because the board reads `dashboard.panels.length` on open (#1561). Same value a new dashboard gets.
    if (sDashboardInfo?.dashboard?.panels == null) {
        sDashboardInfo.dashboard = {
            ...sDashboardInfo.dashboard,
            panels: [],
        };
    }

    // Backfill distance (numeric base) range for pre-distance dashboards. '' = full [first, last].
    if (!sDashboardInfo?.dashboard?.distanceRange) {
        sDashboardInfo.dashboard = {
            ...sDashboardInfo.dashboard,
            distanceRange: { start: '', end: '' },
        };
    }

    if (Array.isArray(sDashboardInfo?.dashboard?.panels)) {
        sDashboardInfo.dashboard.panels = sDashboardInfo.dashboard.panels.map((aRawPanel: any) => {
            const sOriginal = JSON.parse(JSON.stringify(aRawPanel ?? null));
            try {
                return repairDashboardPanel(aRawPanel);
            } catch (aError) {
                console.error('[DashboardLoad]', `panel "${aRawPanel?.title || aRawPanel?.id}" kept as saved: ${aError instanceof Error ? aError.message : aError}`);
                return sOriginal;
            }
        });
    }
    return sDashboardInfo;
};

const WorkSheetCompatibility = (aData: any) => {
    const { getExperiment } = useExperiment();
    const sInfo = JSON.parse(aData);

    if (!getExperiment()) {
        if (sInfo?.data?.length > 0) {
            const sSectionList = sInfo?.data?.map((aSection: any) => {
                if (aSection?.type === 'chat') aSection.type = 'markdown';
                return aSection;
            });
            return sSectionList;
        }
    } else return sInfo;
};

export const CheckDataCompatibility = (aData: any, sFileExtension: string) => {
    if (sFileExtension === 'dsh') return DashboardCompatibility(aData);
    if (sFileExtension === 'wrk') return WorkSheetCompatibility(aData);
};
