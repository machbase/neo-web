export interface DashboardSyncGroup {
    id: string;
    name: string;
    panelIds: string[];
    color?: string;
}

export const DEFAULT_CURSOR_COLOR = '#f59e0b';

/** Accept literal colors only. CSS-wide keywords, variables and URLs do not define a cursor color. */
export function readCursorColor(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const color = value.trim();
    if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) return color;
    if (!/^(?:[a-z]+|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([\d+.,%/ a-z-]+\))$/i.test(color)
        || /^(?:inherit|initial|unset|revert|currentcolor)$/i.test(color)
        || /\b(?:from|currentcolor|var|env)\b/i.test(color)) return undefined;
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') return CSS.supports('color', color) ? color : undefined;
    if (typeof document === 'undefined') return undefined;
    const style = document.createElement('span').style;
    style.color = color;
    return style.color ? color : undefined;
}

/** The file contains group metadata and membership. For conflicting memberships the first group wins. */
export function readSyncGroups(value: unknown): DashboardSyncGroup[] {
    const groups: DashboardSyncGroup[] = [];
    const groupIds = new Set<string>();
    const members = new Set<string>();
    if (!Array.isArray(value)) return groups;
    for (const group of value) {
        if (typeof group?.id !== 'string' || !group.id || groupIds.has(group.id) || typeof group.name !== 'string' || !Array.isArray(group.panelIds)) continue;
        groupIds.add(group.id);
        const panelIds = group.panelIds.filter((id: unknown) => {
            if (typeof id !== 'string' || !id || members.has(id)) return false;
            members.add(id);
            return true;
        });
        const color = readCursorColor(group.color);
        groups.push({ id: group.id, name: group.name, panelIds, ...(color && { color }) });
    }
    return groups;
}

export function assignSyncGroup(groups: DashboardSyncGroup[], panelId: string, groupId?: string) {
    return groups.map(group => {
        const panelIds = group.panelIds.filter(id => id !== panelId);
        if (group.id === groupId) panelIds.push(panelId);
        return { ...group, panelIds };
    });
}

export function removeDashboardPanel(dashboard: any, panelId: string) {
    const panels = dashboard.panels.filter((panel: any) => panel?.id !== panelId);
    const hasSavedId = dashboard.panels.some((panel: any) => panel?.id === panelId);
    return {
        ...dashboard,
        panels,
        ...(hasSavedId && dashboard.syncGroups && { syncGroups: assignSyncGroup(dashboard.syncGroups, panelId) }),
    };
}
