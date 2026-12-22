import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { SHEET_GAP } from '@/components/console/consoleSize';

export type HomeSidePaneSizes = Array<string | number>;

/** The side panel's width until it is dragged (the workspace mockup's, #1610): a share of the space the
 *  left menu leaves would shrink the panel by the menu's width. The workspace takes the rest. The pane
 *  holds the gap to the page as well. */
export const DEFAULT_HOME_SIDE_SIZES: HomeSidePaneSizes = [244 + SHEET_GAP, 'auto'];
export const CLOSED_HOME_SIDE_SIZES: HomeSidePaneSizes = ['0%', '100%'];

interface HomeSidePaneSizeState {
    sideSizes: HomeSidePaneSizes;
    lastOpenSideSizes: HomeSidePaneSizes;
}

type HomeSidePaneSizeAction = { type: 'resize'; sizes: HomeSidePaneSizes } | { type: 'open' } | { type: 'close' };

const cloneSizes = (sizes: HomeSidePaneSizes): HomeSidePaneSizes => {
    return [...sizes];
};

const isClosedSideSizes = (sizes: HomeSidePaneSizes): boolean => {
    return sizes.length === CLOSED_HOME_SIDE_SIZES.length && sizes.every((size, idx) => size === CLOSED_HOME_SIDE_SIZES[idx]);
};

const initialState = (isOpen: boolean): HomeSidePaneSizeState => ({
    sideSizes: cloneSizes(isOpen ? DEFAULT_HOME_SIDE_SIZES : CLOSED_HOME_SIDE_SIZES),
    lastOpenSideSizes: cloneSizes(DEFAULT_HOME_SIDE_SIZES),
});

const reducer = (state: HomeSidePaneSizeState, action: HomeSidePaneSizeAction): HomeSidePaneSizeState => {
    switch (action.type) {
        case 'resize': {
            // A dragged width is the panel's own: folding the left menu then gives its space to the workspace
            // instead of sharing it out.
            const nextSizes: HomeSidePaneSizes = [action.sizes[0], 'auto'];

            return {
                sideSizes: nextSizes,
                lastOpenSideSizes: isClosedSideSizes(nextSizes) ? state.lastOpenSideSizes : cloneSizes(nextSizes),
            };
        }
        case 'open':
            return {
                sideSizes: cloneSizes(state.lastOpenSideSizes),
                lastOpenSideSizes: cloneSizes(state.lastOpenSideSizes),
            };
        case 'close':
            return {
                sideSizes: cloneSizes(CLOSED_HOME_SIDE_SIZES),
                lastOpenSideSizes: cloneSizes(state.lastOpenSideSizes),
            };
        default:
            return state;
    }
};

/** The side panel's largest share of the row: the pane's own maxSize, which the split pane applies only to a drag. */
export const SIDE_MAX_SHARE = 0.5;

export const useHomeSidePaneSizes = (isOpen: boolean) => {
    const [state, dispatch] = useReducer(reducer, isOpen, initialState);

    // The panel's width is kept in pixels, so a smaller window (or the menu unfolded) would take it all from the
    // workspace. What is drawn stops at its share of the row; the width kept is untouched and comes back with the room.
    // The limit is state only while it applies, so resizing the window does not redraw the page for nothing.
    const rowRef = useRef<HTMLDivElement>(null);
    const [limit, setLimit] = useState<number>(Infinity);
    const width = state.sideSizes[0];
    useEffect(() => {
        const row = rowRef.current;
        if (!row || typeof width !== 'number' || typeof ResizeObserver === 'undefined') return;
        const update = () => {
            const share = row.clientWidth * SIDE_MAX_SHARE;
            setLimit(share > 0 && width > share ? share : Infinity);
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(row);
        return () => observer.disconnect();
    }, [width]);
    const sideSizes = useMemo<HomeSidePaneSizes>(() => (typeof width === 'number' ? [Math.min(width, limit), 'auto'] : state.sideSizes), [width, limit, state.sideSizes]);

    const setSideSizes = useCallback((sizes: HomeSidePaneSizes) => {
        dispatch({ type: 'resize', sizes });
    }, []);

    const openSideBar = useCallback(() => {
        dispatch({ type: 'open' });
    }, []);

    const closeSideBar = useCallback(() => {
        dispatch({ type: 'close' });
    }, []);

    return {
        /** The row the panel and the workspace share. */
        rowRef,
        sideSizes,
        setSideSizes,
        openSideBar,
        closeSideBar,
    };
};
