import { getGridPanels, toGridLayout, toGridPosition } from './dashboardGridPosition';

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
        expect(toGridLayout([sPanel])).toEqual([{ id: 'p', x: 0, y: 0, w: 5, h: 7 }]);
        expect(sPanel).toEqual({ id: 'p', x: 'a', w: 5 });
    });

    it('places only object entries', () => {
        expect(getGridPanels([{ id: 'a' }, null, 'x', [], { id: 'b' }]).map((aPanel) => aPanel.id)).toEqual(['a', 'b']);
        expect(getGridPanels(undefined)).toEqual([]);
    });
});

import { applyGridLayout } from './dashboardGridPosition';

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
