/**
 * What a dashboard hands react-grid-layout, made safe to hand over.
 *
 * The grid validates every coordinate and throws on one that is not a number — from the grid
 * itself, outside every panel's error boundary — so a single panel saved with `"x": "a"` or
 * `"w": {}` took the whole board down (#1547). These helpers only shape what the grid reads; the
 * panels keep their saved values until one is moved, which writes numbers back.
 */

// The values a new panel gets (panelValidator BASE_REQUIRED).
const DEFAULT_POSITION = { x: 0, y: 0, w: 7, h: 7 };

const toCoordinate = (aValue: unknown, aDefault: number): number => {
    if (typeof aValue === 'number' && Number.isFinite(aValue)) return aValue;
    if (typeof aValue === 'string' && aValue.trim() !== '' && Number.isFinite(Number(aValue))) return Number(aValue);
    return aDefault;
};

export function getGridPanels(aPanels: unknown): any[] {
    if (!Array.isArray(aPanels)) return [];
    return aPanels.filter(panel => panel !== null && typeof panel === 'object' && !Array.isArray(panel));
}

export function uniquePanel(panels: any[], id: string) {
    if (typeof id !== 'string' || !id.length || !Array.isArray(panels)) return;
    const matches = panels.filter(panel => panel?.id === id);
    return matches.length === 1 ? matches[0] : undefined;
}

// Allocate temporary keys outside the complete set of file IDs, including
// IDs that happen to look like generated keys. Never copy these to the document.
export function displayGridPanels(source: unknown) {
    const panels = getGridPanels(source);
    const ids = new Set<string>(), repeated = new Set<string>(), domIds = new Set<string>();
    for (const { id } of panels) {
        if (ids.has(id)) repeated.add(id);
        ids.add(id);
        // PanelIdParser turns hyphens into underscores for the map container.
        if (typeof id === 'string') domIds.add(id.replaceAll('-', '_'));
    }
    let sequence = 0;
    return panels.map(panel => {
        if (typeof panel.id === 'string' && panel.id && !repeated.has(panel.id)) return { panel, i: panel.id as string, readOnly: false };
        let i: string;
        do { i = 'duplicate-' + sequence++; } while (ids.has(i) || domIds.has(i.replaceAll('-', '_')));
        return { panel, i, readOnly: true };
    });
}

export type PendingGridRows = ReadonlyMap<object, number>;

/** A panel's position as numbers, falling back to a new panel's for any that is not one. */
export const toGridPosition = (aPanel: any, pending?: PendingGridRows) => ({
    x: toCoordinate(aPanel?.x, DEFAULT_POSITION.x),
    y: pending?.get(aPanel) ?? toCoordinate(aPanel?.y, DEFAULT_POSITION.y),
    w: toCoordinate(aPanel?.w, DEFAULT_POSITION.w),
    h: toCoordinate(aPanel?.h, DEFAULT_POSITION.h),
});

export const displayGridLayout = (panels: unknown, pending?: PendingGridRows) =>
    displayGridPanels(panels).map(({ panel, i, readOnly }) => ({
        ...panel, ...toGridPosition(panel, pending), ...((readOnly || 'i' in panel) && { i }), ...(readOnly && { static: true }),
    }));

type GridPosition = ReturnType<typeof toGridPosition>;

const samePosition = (a: GridPosition, b: GridPosition) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const sharesColumns = (a: GridPosition, b: GridPosition) => a.x < b.x + b.w && b.x < a.x + a.w;
const supportsGridCell = (a: GridPosition, b: GridPosition) => a.y + a.h === b.y && sharesColumns(a, b);
const gridCellsOverlap = (a: GridPosition, b: GridPosition) => sharesColumns(a, b) && a.y < b.y + b.h && b.y < a.y + a.h;

export function introducesLockedOverlap(before: any[], after: any[], locks: ReadonlySet<string>) {
    return after.some((cell, index) => cell && locks.has(cell.id) && after.some((other, j) =>
        other && index !== j && other !== before[j] && gridCellsOverlap(toGridPosition(cell), toGridPosition(other)) &&
        !gridCellsOverlap(toGridPosition(before[index]), toGridPosition(before[j]))));
}

function verticalPath(saved: GridPosition, position: GridPosition) {
    const y = Math.min(saved.y, position.y);
    return { ...saved, y, h: Math.max(saved.y + saved.h, position.y + position.h) - y };
}

/** Keep temporary positions out of the file unless a drag/resize actually moved the panel, including by collision. */
export function applyGridLayout(
    panels: any[],
    layout: (GridPosition & { i: string })[],
    lockedIds?: ReadonlySet<string>,
    movedId?: string,
    initial?: ReadonlyMap<string, GridPosition>,
) {
    // Duplicates and panels without coordinates may be separated by the grid
    // before the gesture. Only commit their layout on a real change.
    if (initial && !layout.some(item => {
        const before = initial.get(item.i);
        return before && !lockedIds?.has(item.i) && !samePosition(before, item);
    })) return panels;
    const protectedIds = new Set(lockedIds);
    for (const { panel, readOnly } of displayGridPanels(panels)) if (readOnly) protectedIds.add(panel.id);
    const positions = new Map(layout.map(item => [item.i, item]));
    const changes = new Map<string, GridPosition>();
    const displaced = new Map<string, { path: GridPosition; position: GridPosition }>();
    const affected: GridPosition[] = [];
    for (const panel of panels) {
        const position = positions.get(panel?.id);
        if (!position || protectedIds.has(panel.id)) continue;
        const before = initial?.get(panel.id);
        const unplaced = ['x', 'y', 'w', 'h'].some(key => panel[key] == null);
        const saved = toGridPosition(panel);
        if (unplaced && (before ? samePosition(before, position) : panel.id !== movedId)) {
            if (before && !samePosition(saved, position)) {
                displaced.set(panel.id, { path: verticalPath(saved, position), position });
            }
        } else if (unplaced || !samePosition(saved, position) || (before && !samePosition(before, position))) {
            changes.set(panel.id, position);
            affected.push(saved, position);
        }
    }
    if (!changes.size) return panels;

    // Reopening compacts the grid again. Both vacated and newly occupied cells
    // can reorder a fallback panel, which can in turn displace another one.
    for (const cell of affected) {
        for (const [id, { path, position }] of displaced) {
            if (!gridCellsOverlap(path, cell)) continue;
            changes.set(id, position);
            displaced.delete(id);
            affected.push(path);
        }
    }
    return panels.map(panel => {
        const position = changes.get(panel?.id);
        if (!position) return panel;
        const { x, y, w, h } = position;
        return { ...panel, x, y, w, h };
    });
}

// Bind the row to the exact extension revision. For each neighbor only its
// ID and edited cell matter, so a title change preserves the drag.
type DeferredRow = { y: number; neededBy: ReadonlyMap<string, GridPosition> };
export type DeferredGridRows = ReadonlyMap<object, DeferredRow>;

/** Track the edited neighbors that need each displaced row. An unrelated
 * gesture must not turn an untouched neighbor into a reason to save it. */
export function deferGridRows(
    original: any[],
    edited: any[],
    lockedIds: ReadonlySet<string>,
    initial: ReadonlyMap<string, GridPosition>,
    previous?: DeferredGridRows,
): DeferredGridRows {
    const rows = new Map<object, DeferredRow>();
    const neighbors = edited.flatMap((panel, index) => {
        if (!panel || lockedIds.has(panel.id)) return [];
        return [{ id: panel.id, cell: toGridPosition(panel), changed: panel !== original[index] }];
    });
    for (const panel of edited) {
        if (!lockedIds.has(panel?.id)) continue;
        const displayed = initial.get(panel.id);
        const saved = toGridPosition(panel);
        if (!displayed || displayed.y === saved.y) continue;
        const path = verticalPath(saved, displayed);
        const prior = previous?.get(panel);
        const neededBy = new Map<string, GridPosition>();
        for (const { id, cell, changed } of neighbors) {
            const last = prior?.neededBy.get(id);
            if (!changed && (!last || !samePosition(last, cell))) continue;
            if (gridCellsOverlap(path, cell) || supportsGridCell(displayed, cell)) neededBy.set(id, cell);
        }
        if (neededBy.size) rows.set(panel, { y: displayed.y, neededBy });
    }
    return rows;
}

/** Recheck the evidence against the live board both for display and at commit. */
export function pendingGridRows(panels: any[], deferred: DeferredGridRows): PendingGridRows {
    const current = new Map(panels.map(panel => [panel?.id, toGridPosition(panel)]));
    const rows = new Map<object, number>();
    for (const panel of panels) {
        const row = deferred.get(panel);
        if (!row) continue;
        for (const [id, cell] of row.neededBy) {
            const neighbor = current.get(id);
            if (!neighbor || !samePosition(cell, neighbor)) continue;
            rows.set(panel, row.y);
            break;
        }
    }
    return rows;
}
