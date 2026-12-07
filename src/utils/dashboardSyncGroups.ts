export interface DashboardSyncGroup {
    id: string;
    name: string;
    panelIds: string[];
}

/** The file contains membership only. For conflicting memberships the first group wins. */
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
        groups.push({ id: group.id, name: group.name, panelIds });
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
