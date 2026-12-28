import { act, renderHook } from '@testing-library/react';
import { BoardClockContext, createBoardClockStore } from '@/dashboardRuntime/boardClockStore';
import * as panelRange from '@/dashboardRuntime/panelRange';
import * as columns from '@/utils/timeFieldColumns';
import { usePanelExportRange } from './usePanelExportRange';

const line = { id: 'p', type: 'Line' };
const bounds = { min: 1000, max: 2000 };
const distance = { ...line, blockList: [{ time: 'OD', timeType: 20, timeBaseTime: true }] };
const interval = { IntervalType: '', IntervalValue: 1 };

test.each(['Extension', 'Tql chart', 'Line'])('%s skips stale columns when export tracking stops', type => {
    const { result, rerender } = renderHook((track: boolean) => usePanelExportRange(
        track ? line : { id: 'p', type, blockList: [{ tableInfo: null }] }, bounds, track || type !== 'Line'
    ), { initialProps: true });
    act(() => result.current.onQuerySuccess?.({ start: 1100, end: 1900, interval }));
    const resolve = jest.spyOn(panelRange, 'resolvePanelRange');
    const numeric = jest.spyOn(columns, 'isNumericBaseTimeBlock');
    try {
        rerender(false);
        expect(result.current).toEqual({ range: undefined, onQuerySuccess: undefined });
        expect(resolve).not.toHaveBeenCalled();
        expect(numeric).not.toHaveBeenCalled();
    } finally {
        resolve.mockRestore();
        numeric.mockRestore();
    }
    rerender(true);
    expect(result.current.range).toEqual({ start: 1000, end: 2000 });
});

test.each([true, false])('export follows only the inherited board distance edge (start fixed %s)', async startFixed => {
    const store = createBoardClockStore();
    await store.resolve(bounds.min, bounds.max, Promise.resolve(undefined));
    const panel = { ...distance, useCustomDistance: true, distanceRange: startFixed ? { start: 0 } : { end: 100 } };
    const { result, rerender } = renderHook((boardDistanceRange: { start: string | number; end: string | number }) =>
        usePanelExportRange({ ...panel, boardDistanceRange }, bounds, true), {
        wrapper: ({ children }) => <BoardClockContext.Provider value={store.read()}>{children}</BoardClockContext.Provider>,
        initialProps: { start: 'first', end: 'last' },
    });
    const painted = { start: startFixed ? 0 : 7, end: startFixed ? 92 : 100, interval };
    const stale = result.current.onQuerySuccess!;
    act(() => stale(painted));
    expect(result.current.range).toEqual(painted);
    rerender(startFixed ? { start: 'first+3', end: 'last' } : { start: 'first', end: 'last-5' });
    expect(result.current.range).toEqual(painted);
    rerender({ start: 'first+3', end: 'last-5' });
    act(() => stale(painted));
    expect(result.current.range).toBeFalsy();
    rerender({ start: '5', end: '15' });
    expect(result.current.range).toEqual(startFixed ? { start: 0, end: 15 } : { start: 5, end: 100 });
});

test('without a clock, direct consumers keep painted windows on ticks and respect pending selections', () => {
    const { result, rerender } = renderHook(({ shown, chosen }) => usePanelExportRange(line, shown, true, chosen),
        { initialProps: { shown: bounds, chosen: bounds } });
    const painted = { start: 1200, end: 2200, interval };
    const stale = result.current.onQuerySuccess!;
    act(() => stale(painted));
    const tick = { min: 2000, max: 3000, autoRefresh: true };
    rerender({ shown: tick, chosen: tick });
    expect(result.current.range).toEqual(painted);
    const chosen = { min: 3000, max: 4000 };
    rerender({ shown: tick, chosen });
    expect(result.current.onQuerySuccess).toBeUndefined();
    act(() => stale(painted));
    expect(result.current.range).toEqual({ start: 3000, end: 4000 });
});

test('without a clock, a distance panel can export fixed bounds before drawing', () => {
    const panel = { ...distance, boardDistanceRange: { start: 0, end: 15 } };
    const { result } = renderHook(() => usePanelExportRange(panel, undefined, true));
    expect(result.current.range).toEqual({ start: 0, end: 15 });
});

test('direct callers mounted during a tick can still publish their first paint', () => {
    const tick = { ...bounds, autoRefresh: true };
    const { result } = renderHook(() => usePanelExportRange(line, tick, true));
    expect(result.current.range).toBeUndefined();
    const query = { start: 1000, end: 2000, interval };
    act(() => result.current.onQuerySuccess?.(query));
    expect(result.current.range).toEqual(query);
});
