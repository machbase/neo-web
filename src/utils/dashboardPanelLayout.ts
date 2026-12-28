import GridLayout from 'react-grid-layout';
import { GRID_LAYOUT_COLS } from './constants';
import { getGridPanels, toGridPosition } from './dashboardGridPosition';

interface GridItem {
    i: string;
    x: number;
    y: number;
    w: number;
    h: number;
    static: boolean;
}
/** What the grid places its items by; its types leave them out. */
interface GridUtils {
    correctBounds: (aLayout: GridItem[], aBounds: { cols: number }) => GridItem[];
    compact: (aLayout: GridItem[], aType: 'vertical', aCols: number) => GridItem[];
}

/** Where a board stands its panels, in the order they are saved: what is saved is moved up, and out of the others' way. */
export const shownPositions = (aPanels: unknown): { x: number; y: number; w: number; h: number }[] => {
    const { correctBounds, compact } = (GridLayout as unknown as { utils: GridUtils }).utils;
    const sLayout = getGridPanels(aPanels).map((aPanel, aIndex) => ({ i: String(aIndex), ...toGridPosition(aPanel), static: false }));
    return compact(correctBounds(sLayout, { cols: GRID_LAYOUT_COLS }), 'vertical', GRID_LAYOUT_COLS).map(({ x, y, w, h }) => ({ x, y, w, h }));
};

// react-grid-layout compacts the board vertically, and it breaks ties in (y, x) by the order the
// panels appear in the array. So a copy that carries the source's own coordinates and sits right
// after it in the list lands in the slot directly below the source, with everything under it
// sliding down - which is what duplicating a panel is supposed to look like.
//
// Coordinates alone cannot do it: nothing writes the compacted layout back into `dashboard.panels`
// (the board passes no onLayoutChange), and a freshly created panel keeps DefaultChartOption's
// (0, 0), so on a board nobody has dragged yet every panel still reads as (0, 0) and a copy placed
// at `source.y + source.h` drops to the bottom of the stack instead of under its source.
export const insertPanelAfterSource = (aPanels: any[], aSourceId: string, aNewPanel: any): any[] => {
    const sSourceIndex = aPanels.findIndex((aPanel: any) => aPanel.id === aSourceId);
    if (sSourceIndex < 0) return [...aPanels, aNewPanel];
    return [...aPanels.slice(0, sSourceIndex + 1), aNewPanel, ...aPanels.slice(sSourceIndex + 1)];
};
