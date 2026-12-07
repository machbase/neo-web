import { act, renderHook } from '@testing-library/react';
import { useDashboardTimeBounds } from './useDashboardTimeBounds';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => { resolve = res; });
    return { promise, resolve };
}

test('slow auto-refresh ticks do not starve each other and never cancel a manual Refresh', async () => {
    const { result } = renderHook(() => useDashboardTimeBounds());
    const slowTick = deferred<{ min: number; max: number }>();
    const overlappingTick = deferred<{ min: number; max: number }>();

    let firstPromise!: Promise<boolean>;
    let secondResult!: boolean;
    await act(async () => {
        firstPromise = result.current[1]('last-1m', 'last', slowTick.promise, 'autoRefresh');
        secondResult = await result.current[1]('last-1m', 'last', overlappingTick.promise, 'autoRefresh');
    });
    expect(secondResult).toBe(false);

    let firstResult!: boolean;
    await act(async () => {
        slowTick.resolve({ min: 0, max: 120_000 });
        firstResult = await firstPromise;
    });
    expect(firstResult).toBe(true);
    expect(result.current[0]).toEqual({ min: 60_000, max: 120_000, autoRefresh: true });

    // A manual Refresh must not be cancelled by a concurrent auto-refresh tick.
    const manual = deferred<{ min: number; max: number }>();
    const concurrentAuto = deferred<{ min: number; max: number }>();
    let manualPromise!: Promise<boolean>;
    let autoResult!: boolean;
    await act(async () => {
        manualPromise = result.current[1]('last-1m', 'last', manual.promise, 'refresh');
        autoResult = await result.current[1]('last-1m', 'last', concurrentAuto.promise, 'autoRefresh');
    });
    expect(autoResult).toBe(false);

    let manualResult!: boolean;
    await act(async () => {
        manual.resolve({ min: 0, max: 180_000 });
        manualResult = await manualPromise;
    });
    expect(manualResult).toBe(true);
    expect(result.current[0]).toEqual({ min: 120_000, max: 180_000, refresh: true });
});

test('a newer user selection still supersedes an older slow user selection', async () => {
    const { result } = renderHook(() => useDashboardTimeBounds());
    const first = deferred<{ min: number; max: number }>();
    const second = deferred<{ min: number; max: number }>();

    let firstPromise!: Promise<boolean>;
    let secondPromise!: Promise<boolean>;
    await act(async () => {
        firstPromise = result.current[1](1000, 2000, first.promise);
        secondPromise = result.current[1](3000, 5000, second.promise);
        second.resolve({ min: 0, max: 10_000 });
        expect(await secondPromise).toBe(true);
        first.resolve({ min: 0, max: 10_000 });
        expect(await firstPromise).toBe(false);
    });
    expect(result.current[0]).toEqual({ min: 3000, max: 5000 });
});

test('a hanging superseded manual request does not block subsequent auto-refresh updates', async () => {
    const { result } = renderHook(() => useDashboardTimeBounds());
    const hangingFirst = deferred<{ min: number; max: number }>();
    const fastSecond = deferred<{ min: number; max: number }>();
    const laterAuto = deferred<{ min: number; max: number }>();

    let firstPromise!: Promise<boolean>;
    await act(async () => {
        firstPromise = result.current[1]('last-1m', 'last', hangingFirst.promise, 'refresh');
        const secondPromise = result.current[1]('last-1m', 'last', fastSecond.promise, 'refresh');
        fastSecond.resolve({ min: 0, max: 120_000 });
        expect(await secondPromise).toBe(true);
    });
    expect(result.current[0]).toEqual({ min: 60_000, max: 120_000, refresh: true });

    await act(async () => {
        const autoPromise = result.current[1]('last-1m', 'last', laterAuto.promise, 'autoRefresh');
        laterAuto.resolve({ min: 0, max: 180_000 });
        expect(await autoPromise).toBe(true);
    });
    expect(result.current[0]).toEqual({ min: 120_000, max: 180_000, autoRefresh: true });

    await act(async () => {
        hangingFirst.resolve({ min: 0, max: 90_000 });
        expect(await firstPromise).toBe(false);
    });
    expect(result.current[0]).toEqual({ min: 120_000, max: 180_000, autoRefresh: true });
});
