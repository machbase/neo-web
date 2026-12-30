import { uniquePanel, applyGridLayout, deferGridRows, displayGridLayout, displayGridPanels, getGridPanels, pendingGridRows, toGridPosition } from './dashboardGridPosition';

describe('dashboardGridPosition', () => {
    it('passes numeric coordinates through and reads numeric strings as numbers', () => {
        expect(toGridPosition({ x: 3, y: 4, w: 5, h: 6 })).toEqual({ x: 3, y: 4, w: 5, h: 6 });
        expect(toGridPosition({ x: '3', y: '4', w: '5', h: '6' })).toEqual({ x: 3, y: 4, w: 5, h: 6 });
    });

    it("falls back to a new panel's position for anything that is not a number", () => {
        expect(toGridPosition({ x: 'a', y: null, w: {}, h: [] })).toEqual({ x: 0, y: 0, w: 7, h: 7 });
        expect(toGridPosition({})).toEqual({ x: 0, y: 0, w: 7, h: 7 });
    });

    it('leaves the panels themselves untouched', () => {
        const sPanel = { id: 'p', x: 'a', w: 5 };
        expect(displayGridLayout([sPanel])).toEqual([{ id: 'p', x: 0, y: 0, w: 5, h: 7 }]);
        expect(sPanel).toEqual({ id: 'p', x: 'a', w: 5 });
    });

    it('places only object entries', () => {
        expect(getGridPanels([{ id: 'a' }, null, 'x', [], { id: 'b' }]).map((aPanel) => aPanel.id)).toEqual(['a', 'b']);
        expect(getGridPanels(undefined)).toEqual([]);
    });
});

it('saves the moved panel and keeps unplaced and missing layout entries intact', () => {
    const placed = { id: 'p', x: 0, y: 0, w: 4, h: 3 };
    const unplaced = { id: 'u' };
    const missing = { id: 'missing' };
    const layout = { x: 3, y: 4, w: 5, h: 6 };
    const panels = [null, placed, unplaced, missing];
    expect(applyGridLayout(panels, [{ i: 'p', ...layout }, { i: 'u', ...layout }]))
        .toEqual([null, { id: 'p', ...layout }, unplaced, missing]);
    expect(unplaced).not.toHaveProperty('x');
});

it('keeps locked withdrawn extension panels untouched when the grid compacts neighbors', () => {
    const neighbor = { id: 'a1', x: 0, y: 0, w: 6, h: 6 };
    const withdrawn = { id: 'gone', type: 'Extension', x: 16, y: 12, w: 6, h: 6, extension: { installName: 'gone', typeId: 'note', settings: {} } };
    const result = applyGridLayout(
        [neighbor, withdrawn],
        [{ i: 'a1', x: 7, y: 0, w: 6, h: 6 }, { i: 'gone', x: 16, y: 0, w: 6, h: 6 }],
        new Set(['gone']),
    );
    expect(result[0]).toEqual({ id: 'a1', x: 7, y: 0, w: 6, h: 6 });
    expect(result[1]).toBe(withdrawn);
});

it('follows displaced fallback cells in both directions without touching a separate column', () => {
    const panels = [
        { id: 'top', x: 3, y: 16, h: 7 },
        { id: 'middle', x: 6, y: 16, h: 7 },
        { id: 'right', x: 12, y: 8, w: 4, h: 3 },
        { id: 'moved', x: 18, y: 7, w: 5, h: 7 },
        { id: 'separate', x: 28, y: 12, h: 7 },
    ];
    const layout = panels.map((panel, index) => ({ ...toGridPosition(panel), i: panel.id, y: [0, 7, 0, 0, 0][index] }));
    const initial = new Map(layout.map(item => [item.i, item.i === 'moved' ? { ...item, y: 7 } : item]));
    const result = applyGridLayout(panels, layout, new Set(), 'moved', initial);
    expect(result[0]).toEqual({ ...panels[0], y: 0, w: 7 });
    expect(result[1]).toEqual({ ...panels[1], y: 7, w: 7 });
    expect(result[4]).toBe(panels[4]);
});

it('places only the directly moved or resized unplaced panel', () => {
    const panel = { id: 'target', type: 'Extension' };
    const neighbor = { id: 'neighbor', type: 'Extension', w: 2 };
    const coordinates = { x: 4, y: 3, w: 8, h: 6 };
    const layout = [panel, neighbor].map(({ id }) => ({ i: id, ...coordinates }));
    const result = applyGridLayout([panel, neighbor], layout, new Set(), panel.id);
    expect(result[0]).toEqual({ ...panel, ...coordinates });
    expect(result[1]).toBe(neighbor);
    expect(applyGridLayout([panel], layout, new Set([panel.id]), panel.id)[0]).toBe(panel);
});

it('keeps a pending row for a renamed neighbor but drops it for an obsolete edit or a replaced extension', () => {
    const chart = { id: 'chart', x: 0, y: 0, w: 7, h: 7 };
    const note = { ...chart, id: 'note', type: 'Extension' };
    const moved = { ...chart, x: 3 };
    const initial = new Map([[chart.id, chart], [note.id, { ...note, y: 7 }]]);
    const deferred = deferGridRows([chart, note], [moved, note], new Set([note.id]), initial);
    const renamed = { ...moved, title: 'New title' };
    expect(pendingGridRows([renamed, note], deferred).get(note)).toBe(7);
    expect(pendingGridRows([chart, note], deferred).size).toBe(0);
    expect(pendingGridRows([renamed, { ...note }], deferred).size).toBe(0);
});

it.each([
    { ids: ['p', 'p', 'duplicate_0'] },
    { ids: ['p', 'p', 'duplicate-0', 'duplicate_1'] },
    { ids: ['p', 'p', 'duplicate_0', 'duplicate-2'] },
])('keeps temporary keys distinct in the grid and the normalized map IDs for $ids', ({ ids }) => {
    const panels = ids.map(id => ({ id, type: 'Geomap' }));
    const entries = displayGridPanels(panels);
    const dom = (id: string) => id.replace(/-/g, '_');
    expect(new Set(entries.map(entry => dom(entry.i))).size).toBe(panels.length);
    for (const { i, readOnly } of entries.slice(0, 2)) {
        expect(readOnly).toBe(true);
        expect(ids).not.toContain(i);
        expect(ids.map(dom)).not.toContain(dom(i));
    }
    expect(entries.slice(2).map(entry => entry.i)).toEqual(ids.slice(2));
    expect(displayGridLayout(panels).slice(0, 2).map(entry => entry.i)).toEqual(entries.slice(0, 2).map(entry => entry.i));
    expect(panels.map(panel => panel.id)).toEqual(ids);
});

it('only real unique nonempty string ids can identify a panel to edit', () => {
    const panels = [{ x: 1 }, [1], 0, 7, false, '', 'dup', 'dup', 'ok'].map(id => ({ id }));
    for (const panel of panels) expect(uniquePanel(panels, panel.id as string)).toBe(panel.id === 'ok' ? panel : undefined);
    expect(displayGridPanels(panels).filter(row => !row.readOnly).map(row => row.i)).toEqual(['ok']);
});
