import { isJsonObject, type ExtensionPoint } from '@/extensions/types';
import { isSafeModulePath } from '@/extensions/assets';

export { isSafeModulePath };

export interface DashboardPanelEntry {
    panelType: string;
    label: string;
    module: string;
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;

export const dashboardPanels = {
    id: 'dashboard.panels',
    featurePath: ['dashboard', 'panels'],
    readEntries(value: unknown): readonly DashboardPanelEntry[] {
        if (!Array.isArray(value)) throw new Error('Expected a list of dashboard panels.');
        const seen = new Set<string>();
        return value.map((entry) => {
            if (!isJsonObject(entry)) throw new Error('Invalid dashboard panel declaration.');
            const { panelType, label, module } = entry;
            if (typeof panelType !== 'string' || !ID_PATTERN.test(panelType) || typeof label !== 'string' || !label.trim() || typeof module !== 'string' || !isSafeModulePath(module)) {
                throw new Error('Invalid dashboard panel declaration.');
            }
            if (seen.has(panelType)) throw new Error(`Duplicate panelType: ${panelType}`);
            seen.add(panelType);
            return { panelType, label, module };
        });
    },
    getModulePaths(entries: readonly DashboardPanelEntry[]) {
        return entries.map((entry) => entry.module);
    },
} as const satisfies ExtensionPoint<DashboardPanelEntry>;
