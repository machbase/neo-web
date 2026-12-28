import { panelSpec } from './dashboardTypes/panelSpecs';
import { displayGridPanels, uniquePanel } from './dashboardGridPosition';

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
function isValidSyncGroupShape(group: unknown): group is { id: string; name: string; panelIds: unknown[]; [key: string]: unknown } {
    return typeof (group as any)?.id === 'string' && (group as any).id !== '' &&
        typeof (group as any).name === 'string' && Array.isArray((group as any).panelIds);
}

function groupsByPosition(value: unknown) {
    const groups = new Map<number, DashboardSyncGroup>();
    const groupIds = new Set<string>();
    const members = new Set<string>();
    if (!Array.isArray(value)) return groups;
    for (const [index, group] of value.entries()) {
        if (!isValidSyncGroupShape(group) || groupIds.has(group.id)) continue;
        groupIds.add(group.id);
        const panelIds = group.panelIds.filter((id: unknown): id is string => {
            if (typeof id !== 'string' || !id.trim() || members.has(id)) return false;
            members.add(id);
            return true;
        });
        // Preserve file metadata while keeping temporary range and seek commands out of saves.
        const { color: rawColor, ...metadata } = group;
        delete metadata.range;
        delete metadata.seek;
        const color = readCursorColor(rawColor);
        groups.set(index, { ...metadata, panelIds, ...(color && { color }) });
    }
    return groups;
}

export function readSyncGroups(value: unknown): DashboardSyncGroup[] {
    return [...groupsByPosition(value).values()];
}

export function isSyncController(panel: unknown): boolean {
    if (!panel || typeof panel !== 'object') return false;
    const record = panel as { type?: unknown; extension?: { syncController?: unknown } };
    if (record.type === 'Extension') return record.extension?.syncController === true;
    return typeof record.type === 'string' && Boolean(panelSpec(record.type)?.syncController);
}

/** Both time channels and link previews require a controller and at least one real peer. */
export function pruneSyncGroups(groups: DashboardSyncGroup[], panels: unknown): DashboardSyncGroup[] {
    if (!groups.length) return groups;
    const roles = new Map<string, boolean>();
    for (const { panel, readOnly } of displayGridPanels(panels)) {
        if (!readOnly && panel.id.trim()) roles.set(panel.id, isSyncController(panel));
    }
    const result: DashboardSyncGroup[] = [];
    for (const group of groups) {
        const panelIds = [...new Set(group.panelIds.filter(id => roles.has(id)))];
        if (panelIds.length < 2 || !panelIds.some(id => roles.get(id))) continue;
        result.push(panelIds.length === group.panelIds.length ? group : { ...group, panelIds });
    }
    return result.length === groups.length && result.every((item, index) => item === groups[index]) ? groups : result;
}

// Rendering uses the valid groups only. Saving edits must also keep file
// records this version cannot display and fields the user did not change.
export function createSyncGroupDraft(value: unknown) {
    const source = Array.isArray(value) ? value : [];
    const positions = groupsByPosition(source);
    const initial = [...positions.values()];

    function merge(draft: DashboardSyncGroup[], { preserveUnknown = false } = {}) {
        const remaining = new Map(draft.map(group => [group.id, group]));
        const deleted = new Set<string>();
        // A stale duplicate in another group must not reclaim a panel on reopen.
        const moved = new Set<string>();
        for (const group of initial) {
            const after = remaining.get(group.id);
            if (!after) deleted.add(group.id);
            const members = new Set(after?.panelIds);
            for (const id of group.panelIds) if (!members.has(id)) moved.add(id);
        }

        const saved: DashboardSyncGroup[] = [];
        for (const [index, raw] of source.entries()) {
            const before = positions.get(index);
            if (!before) {
                // Only drop a hidden duplicate whose valid shape could re-activate on reopen.
                const shadowDuplicate = isValidSyncGroupShape(raw) && deleted.has(raw.id);
                if ((preserveUnknown || (raw && typeof raw === 'object')) && !shadowDuplicate) saved.push(raw);
                continue;
            }
            const after = remaining.get(before.id);
            if (!after) continue;
            remaining.delete(before.id);
            if (after === before && !raw.panelIds.some((id: string) => moved.has(id))) {
                saved.push(raw);
                continue;
            }
            const record = { ...raw, name: after.name };
            delete record.range;
            delete record.seek;
            if (before.color !== after.color) {
                if (after.color) record.color = after.color;
                else delete record.color;
            }
            // Keep the draft order when a member leaves and rejoins. A malformed list
            // may also contain opaque entries that are absent from the editable snapshot.
            if (raw.panelIds.length === before.panelIds.length) record.panelIds = after.panelIds;
            else if (after === before) {
                // Only remove stale claims in an otherwise untouched record.
                record.panelIds = raw.panelIds.filter((id: string) => !moved.has(id));
            } else {
                const slots = new Set(before.panelIds);
                let cursor = 0;
                record.panelIds = raw.panelIds.flatMap((id: unknown) => {
                    if (typeof id !== 'string' || !id.trim()) return [id];
                    if (!slots.delete(id) || cursor === after.panelIds.length) return [];
                    return [after.panelIds[cursor++]];
                });
                record.panelIds.push(...after.panelIds.slice(cursor));
            }
            saved.push(record);
        }
        return saved.concat([...remaining.values()]);
    }
    return { initial, merge };
}

// The saved role or the panel itself disappeared. Recheck only its live group.
export function prunePanelSyncGroups(value: unknown, panels: unknown, panelId: string) {
    if (!Array.isArray(value)) return;
    const { initial, merge } = createSyncGroupDraft(value);
    const affected = initial.find(group => group.panelIds.includes(panelId));
    if (!affected) return;
    const [after] = pruneSyncGroups([affected], panels);
    if (after === affected) return;
    const next = initial.flatMap(group => group !== affected ? group : after ?? []);
    return merge(next, { preserveUnknown: true });
}

function samePanelIds(a: DashboardSyncGroup, b: DashboardSyncGroup) {
    return a.panelIds.length === b.panelIds.length && a.panelIds.every((id, index) => id === b.panelIds[index]);
}

function sameGroup(a?: DashboardSyncGroup, b?: DashboardSyncGroup) {
    return a === b || (!!a && !!b && a.name === b.name && a.color === b.color && samePanelIds(a, b));
}

// The draft keeps hidden records intact. Only a link that still exists in the
// preview can displace one, even if the hidden group gains a controller later.
export function resolveSyncGroupDraft(original: DashboardSyncGroup[], draft: DashboardSyncGroup[], panels: unknown) {
    const before = new Map(original.map(group => [group.id, group]));
    const after = new Map(draft.map(group => [group.id, group]));
    const changedIds = new Set([...before.keys(), ...after.keys()]);
    for (const id of changedIds) if (sameGroup(before.get(id), after.get(id))) changedIds.delete(id);
    const active = pruneSyncGroups(draft, panels);
    const visibleById = new Map(active.map(group => [group.id, group]));
    const claimed = new Set(active.flatMap(group => changedIds.has(group.id) ? group.panelIds : []));
    const displaced = new Set<string>();
    const changed = draft.flatMap(group => {
        if (changedIds.has(group.id)) {
            // Color changes reuse the member list, including temporarily hidden panels.
            return before.get(group.id)?.panelIds === group.panelIds ? group : visibleById.get(group.id) ?? [];
        }
        if (group.panelIds.some(id => claimed.has(id))) {
            displaced.add(group.id);
            changedIds.add(group.id);
        }
        return [];
    });
    const visible = displaced.size ? active.filter(group => !displaced.has(group.id)) : active;
    return { before, changedIds, changed, visible };
}

export const unsupportedGroups = (groups: unknown) => groups !== undefined && !Array.isArray(groups);

/** Apply the net edits only. Metadata belongs to the latest board, including fields unknown to this editor. */
export function commitSyncGroupChanges(original: DashboardSyncGroup[], draft: DashboardSyncGroup[], liveGroups: unknown, livePanels: unknown) {
    const { before, changedIds, changed } = resolveSyncGroupDraft(original, draft, livePanels);
    if (!changedIds.size) return;
    if (unsupportedGroups(liveGroups)) return 'conflict' as const;

    const { initial, merge } = createSyncGroupDraft(liveGroups);
    const live = new Map(initial.map(group => [group.id, group]));
    for (const id of changedIds) {
        if (!sameGroup(before.get(id), live.get(id))) return 'conflict' as const;
    }
    // A merge can move members between changed groups. Other groups retain their claims.
    const untouched = initial.filter(group => !changedIds.has(group.id));
    const claimed = new Set(untouched.flatMap(group => group.panelIds));
    if (changed.some(group => group.panelIds.some(id => claimed.has(id)))) return 'conflict' as const;
    return merge([...untouched, ...changed], { preserveUnknown: true });
}

export function syncPanelLabel({ id, title }: { id: string; title?: unknown }): string {
    const text = title && typeof title === 'object' && 'text' in title ? title.text : title;
    return typeof text === 'string' && text.trim() ? text.trim() : id;
}

export function readSyncPeerPanels(panels: unknown, selfId: string): readonly { id: string; title: string; type: string }[] {
    return displayGridPanels(panels)
        .filter(row => !row.readOnly && row.panel.id.trim() !== '' && row.panel.id !== selfId)
        .map(({ panel }) => ({ id: panel.id, title: syncPanelLabel(panel), type: typeof panel.type === 'string' ? panel.type : '' }));
}

export function linkSyncPanel(groups: DashboardSyncGroup[], selfId: string, targetId: string, createId: () => string, pendingColor?: string) {
    if (!selfId.trim() || !targetId.trim() || selfId === targetId) return groups;
    const mine = groups.find(group => group.panelIds.includes(selfId));
    const target = groups.find(group => group.panelIds.includes(targetId));
    const keep = mine ?? target;
    if (!keep) {
        return [...groups, { id: createId(), name: '', panelIds: [selfId, targetId], ...(pendingColor && { color: pendingColor }) }];
    }
    if (mine === target) return groups;
    const merged = mine && target;
    const added = merged ? merged.panelIds : [mine ? targetId : selfId];
    const color = merged ? keep.color ?? merged.color ?? pendingColor : keep.color || pendingColor;
    const next = {
        ...keep, name: keep.name || merged?.name || '',
        panelIds: [...new Set([...keep.panelIds, ...added])],
        ...(color && { color }),
    };
    return groups.filter(group => group !== merged).map(group => group === keep ? next : group);
}

function removeSyncMember(groups: DashboardSyncGroup[], selfId: string, memberId: string) {
    const mine = groups.find(group => group.panelIds.includes(selfId));
    if (!mine?.panelIds.includes(memberId)) return groups;
    const panelIds = mine.panelIds.filter(id => id !== memberId);
    if (panelIds.length < 2) return groups.filter(group => group !== mine);
    return groups.map(group => group === mine ? { ...group, panelIds } : group);
}

export function unlinkSyncPanel(groups: DashboardSyncGroup[], selfId: string, targetId: string) {
    return removeSyncMember(groups, selfId, targetId);
}

export function leaveSyncGroup(groups: DashboardSyncGroup[], selfId: string) {
    return removeSyncMember(groups, selfId, selfId);
}

export function setSyncGroupColor(groups: DashboardSyncGroup[], selfId: string, color: string | undefined) {
    const mine = groups.find(group => group.panelIds.includes(selfId));
    const normalized = readCursorColor(color);
    if (!mine || (color && !normalized) || mine.color === normalized) return groups;
    const next = { ...mine };
    if (normalized) next.color = normalized;
    else delete next.color;
    return groups.map(group => group === mine ? next : group);
}

export function removeDashboardPanel(dashboard: any, panelId: string) {
    if (!uniquePanel(dashboard.panels, panelId)) return dashboard;
    const panels = dashboard.panels.filter((panel: any) => panel?.id !== panelId);
    const syncGroups = prunePanelSyncGroups(dashboard.syncGroups, panels, panelId);
    return {
        ...dashboard,
        panels,
        ...(syncGroups && { syncGroups }),
    };
}
