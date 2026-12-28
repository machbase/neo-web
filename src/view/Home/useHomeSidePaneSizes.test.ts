import { act, renderHook } from '@testing-library/react';
import { CLOSED_HOME_SIDE_SIZES, DEFAULT_HOME_SIDE_SIZES, useHomeSidePaneSizes } from './useHomeSidePaneSizes';

// issue #1610 — the side panel's width does not depend on the left menu's
describe('useHomeSidePaneSizes', () => {
    test('opens at a width of its own, the workspace taking the rest', () => {
        const { result } = renderHook(() => useHomeSidePaneSizes(true));
        expect(result.current.sideSizes).toEqual([252, 'auto']);
        // 244px of panel and the 8px gap to the page
        expect(DEFAULT_HOME_SIDE_SIZES).toEqual([252, 'auto']);
    });

    test('starts closed on a page with no panel, and opens at the same width', () => {
        const { result } = renderHook(() => useHomeSidePaneSizes(false));
        expect(result.current.sideSizes).toEqual(CLOSED_HOME_SIDE_SIZES);
        act(() => result.current.openSideBar());
        expect(result.current.sideSizes).toEqual(DEFAULT_HOME_SIDE_SIZES);
    });

    test('a dragged width is kept in pixels, and comes back after closing', () => {
        const { result } = renderHook(() => useHomeSidePaneSizes(true));
        act(() => result.current.setSideSizes([320, 904]));
        expect(result.current.sideSizes).toEqual([320, 'auto']);
        act(() => result.current.closeSideBar());
        expect(result.current.sideSizes).toEqual(CLOSED_HOME_SIDE_SIZES);
        act(() => result.current.openSideBar());
        expect(result.current.sideSizes).toEqual([320, 'auto']);
    });

    test('draws at most half of the row and keeps the wider width for when there is room', () => {
        const callbacks: Array<() => void> = [];
        const original = global.ResizeObserver;
        global.ResizeObserver = class {
            constructor(callback: () => void) {
                callbacks.push(callback);
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        } as unknown as typeof ResizeObserver;
        const row = document.createElement('div');
        let rowWidth = 1200;
        Object.defineProperty(row, 'clientWidth', { get: () => rowWidth });
        try {
            const { result } = renderHook(() => {
                const sizes = useHomeSidePaneSizes(true);
                (sizes.rowRef as { current: HTMLElement }).current = row;
                return sizes;
            });
            act(() => result.current.setSideSizes([600, 600]));
            expect(result.current.sideSizes).toEqual([600, 'auto']);
            const resizeTo = (width: number) => {
                rowWidth = width;
                act(() => callbacks.at(-1)?.());
            };
            resizeTo(800);
            expect(result.current.sideSizes).toEqual([400, 'auto']);
            resizeTo(1200);
            expect(result.current.sideSizes).toEqual([600, 'auto']);
        } finally {
            global.ResizeObserver = original;
        }
    });
});
