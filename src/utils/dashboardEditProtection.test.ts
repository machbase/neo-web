import { mergeEditedPanel } from '@/components/dashboard/createPanel/editorSession';
import { applyGridLayout, displayGridPanels, introducesLockedOverlap } from './dashboardGridPosition';
import { removeDashboardPanel } from './dashboardSyncGroups';
import { afterSeriesDelete, canDeleteSeries } from './helpers/Dashboard/BlockHelper';
import { buildPanelOptionForType } from './dashboardPanelTypeChange';

test('duplicate IDs never move or delete either saved card, even if another ID looks like a display key', () => {
    const panels = [{ id: 'p', x: 3 }, { id: 'p', x: 4 }, { id: 'duplicate-0' }];
    const board = { panels, syncGroups: [{ panelIds: ['p'] }] };
    expect(removeDashboardPanel(board, 'p')).toBe(board);
    expect(applyGridLayout(panels, [{ i: 'p', x: 2, y: 1, w: 1, h: 1 }])).toBe(panels);
    const cards = displayGridPanels(panels);
    expect(new Set(cards.map(card => card.i)).size).toBe(3);
    expect(cards.map(card => card.readOnly)).toEqual([true, true, false]);
    expect(cards.map(card => card.panel)).toEqual(panels);
});

test('locking mid-drag rejects a new overlap, leaving a previous overlap alone', () => {
    const a = { id: 'a', x: 0, y: 0, w: 7, h: 7 };
    const b = { ...a, id: 'b', x: 7 };
    const locked = new Set(['b']);
    expect(introducesLockedOverlap([a, b], [{ ...a, x: 1 }, b], locked)).toBe(true);
    expect(introducesLockedOverlap([{ ...a, x: 1 }, b], [{ ...a, x: 2 }, b], locked)).toBe(false);
});

test('edit retains the live grid including omitted keys, host fields and unknown fields', () => {
    const current = { id: 'p', type: 'Line', y: 7, childBoard: 'B', future: 1, blockList: [] };
    expect(mergeEditedPanel(current, { id: 'temp', type: 'Extension', x: 1, y: 0, w: 7, extension: { settings: [{ text: 'keep' }] } }))
        .toEqual({ id: 'p', type: 'Extension', y: 7, childBoard: 'B', future: 1, extension: { settings: [{ text: 'keep' }] } });
});

test('all 64 Text and secondary axis combinations renumber only their own kind', () => {
    for (const deleted of [0, 1, 100, 101]) for (const a of [0, 1, 100, 101]) for (const b of [0, 1, 100, 101]) {
        const shifted = (n: number) => n === deleted ? [] : [n > deleted && Math.floor(n / 100) === Math.floor(deleted / 100) ? n - 1 : n];
        const panel = { type: 'Text', chartOptions: { textSeries: [a], chartSeries: [b] }, yAxisOptions: [{}, { useBlockList: [a, b] }], xAxisOptions: [{ useBlockList: [0] }] };
        const next = afterSeriesDelete(panel, deleted);
        expect(next.chartOptions).toEqual({ textSeries: shifted(a), chartSeries: shifted(b) });
        expect(next.yAxisOptions[1].useBlockList).toEqual([...shifted(a), ...shifted(b)]);
        expect(next.xAxisOptions[0].useBlockList).toEqual([0]);
    }
    expect(afterSeriesDelete({ chartOptions: { textSeries: [], chartSeries: [0] } }, 100).chartOptions).toEqual({ textSeries: [], chartSeries: [0] });
});

test('hidden formulas retain letters and prevent shifting any referenced row, bulk removal clears the axis', () => {
    const panel = { type: 'Line', blockList: [], transformBlockList: [{ isVisible: false, value: 'C', selectedBlockIdxList: [2] }, {}], yAxisOptions: [{}, { useBlockList: [0, 100, 101] }] };
    expect(canDeleteSeries(panel, 1)).toBe(false);
    expect(canDeleteSeries(panel, 3)).toBe(true);
    expect(buildPanelOptionForType(panel, 'Geomap', 'edit').yAxisOptions[1].useBlockList).toEqual([0]);
    expect(panel.yAxisOptions[1].useBlockList).toEqual([0, 100, 101]);
});
