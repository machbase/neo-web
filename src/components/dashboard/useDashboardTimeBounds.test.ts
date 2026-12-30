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

test('a stuck auto-refresh cannot freeze later results or rewind the range when it finally returns', async () => {
    const { result } = renderHook(() => useDashboardTimeBounds());
    const tick = (data: Promise<{ min: number; max: number }>) => result.current[1]('last-1m', 'last', data, 'autoRefresh');
    const first = deferred<{ min: number; max: number }>();
    const second = deferred<{ min: number; max: number }>();
    await act(async () => { await tick(Promise.resolve({ min: 0, max: 120_000 })); });
    const pending = tick(first.promise);
    void tick(second.promise);
    await act(async () => { await tick(Promise.resolve({ min: 0, max: 180_000 })); });
    expect(result.current[0]).toEqual({ min: 120_000, max: 180_000, autoRefresh: true });
    await act(async () => {
        first.resolve({ min: 0, max: 130_000 });
        expect(await pending).toBe(false);
        await result.current[1](10, 20, Promise.resolve({ min: 0, max: 150_000 }), 'refresh');
        second.resolve({ min: 0, max: 140_000 });
    });
    expect(result.current[0]).toEqual({ min: 10, max: 20, refresh: true });
});

test('a source lookup keeps shifts paused until its replacement resolves, even if the old request finishes first', async () => {
    const { result } = renderHook(() => useDashboardTimeBounds());
    const old = deferred<{ min: number; max: number }>();
    const latest = deferred<{ min: number; max: number }>();
    await act(async () => {
        void result.current[1]('', '', old.promise, 'source');
        void result.current[1]('', '', latest.promise, 'source');
        old.resolve({ min: 1, max: 10 });
    });
    expect(result.current[2]).toBe(true);
    expect(result.current[0]).toBeUndefined();
    await act(async () => { latest.resolve({ min: 4, max: 30 }); });
    expect(result.current[2]).toBe(false);
    expect(result.current[0]).toEqual({ min: 4, max: 30 });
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

test.each(['refresh', 'source', undefined] as const)('a stalled manual %s allows later automatic results without rewinding', async flag => {
    jest.useFakeTimers();
    try {
        const { result } = renderHook(() => useDashboardTimeBounds());
        const delayed = deferred<{ min: number; max: number }>();
        let request!: Promise<boolean>;
        await act(async () => {
            request = result.current[1]('last-1m', 'last', delayed.promise, flag);
        });
        for (let tick = 1; tick <= 24; tick++) {
            await act(async () => {
                jest.advanceTimersByTime(5000);
                await result.current[1]('last-1m', 'last', Promise.resolve({ min: 0, max: tick * 5000 }), 'autoRefresh');
            });
            if (tick === 1) expect(result.current[0]).toBeUndefined();
        }
        const latest = { min: 60000, max: 120000, autoRefresh: true };
        expect(result.current[0]).toEqual(latest);
        expect(result.current[2]).toBe(false);
        await act(async () => {
            delayed.resolve({ min: 0, max: 80000 });
            expect(await request).toBe(false);
        });
        expect(result.current[0]).toEqual(latest);
    } finally {
        jest.useRealTimers();
    }
});

test('a slow source can still unlock the controls while the replacement tick is pending', async () => {
    jest.useFakeTimers();
    try {
        const { result } = renderHook(() => useDashboardTimeBounds());
        const source = deferred<{ min: number; max: number }>();
        const tick = deferred<{ min: number; max: number }>();
        await act(async () => {
            void result.current[1]('last-1m', 'last', source.promise, 'source');
            jest.advanceTimersByTime(30_000);
            void result.current[1]('last-1m', 'last', tick.promise, 'autoRefresh');
        });
        expect(result.current[2]).toBe(true);
        await act(async () => { source.resolve({ min: 0, max: 90_000 }); });
        expect(result.current[0]).toEqual({ min: 30_000, max: 90_000 });
        expect(result.current[2]).toBe(false);
        await act(async () => { tick.resolve({ min: 0, max: 120_000 }); });
        expect(result.current[0]).toEqual({ min: 60_000, max: 120_000, autoRefresh: true });
    } finally {
        jest.useRealTimers();
    }
});

test('a replacement timer delivers the manual refresh once using the newer range', async () => {
    jest.useFakeTimers();
    try {
        const { result } = renderHook(() => useDashboardTimeBounds());
        const delayed = deferred<{ min: number; max: number }>();
        const refresh = jest.fn();
        let request!: Promise<boolean>;
        await act(async () => {
            request = result.current[1]('last-1m', 'last', delayed.promise, 'refresh', refresh);
        });
        await act(async () => {
            jest.advanceTimersByTime(30000);
            await result.current[1]('last-1m', 'last', Promise.resolve({ min: 0, max: 120000 }), 'autoRefresh');
        });
        expect(result.current[0]).toEqual({ min: 60000, max: 120000, refresh: true });
        expect(refresh).toHaveBeenCalledTimes(1);
        await act(async () => {
            delayed.resolve({ min: 0, max: 80000 });
            expect(await request).toBe(false);
            await result.current[1]('last-1m', 'last', Promise.resolve({ min: 0, max: 125000 }), 'autoRefresh');
        });
        expect(result.current[0]).toEqual({ min: 65000, max: 125000, autoRefresh: true });
        expect(refresh).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
});

test('an empty source can be shifted, but cannot supply a measured last for the next pending selection', async () => {
    const hour = 3600e3;
    jest.useFakeTimers({ now: 18 * hour });
    try {
        const { result } = renderHook(() => useDashboardTimeBounds());
        await act(async () => {
            await result.current[1]('last-1h', 'last', Promise.resolve({ min: 0, max: 10 * hour }), 'range', undefined, 'A');
        });
        await act(async () => {
            await result.current[1]('last-1h', 'last', Promise.resolve('empty'), 'source', undefined, 'B');
        });
        expect(result.current[3]).toEqual({ min: 17 * hour, max: 18 * hour });
        const delayed = deferred<'empty'>();
        await act(async () => {
            void result.current[1]('last-6h', 'last', delayed.promise, 'range', undefined, 'B');
        });
        expect(result.current[2]).toBe(true);
        expect(result.current[3]).toBeUndefined();
        await act(async () => { delayed.resolve('empty'); });
        expect(result.current[3]).toEqual({ min: 12 * hour, max: 18 * hour });
    } finally { jest.useRealTimers(); }
});

test('an empty timer cannot replace the displayed data or cancel a slower measurement', async () => {
    const { result } = renderHook(() => useDashboardTimeBounds());
    const delayed = deferred<{ min: number; max: number }>();
    await act(async () => { await result.current[1]('last-1m', 'last', Promise.resolve({ min: 0, max: 120000 })); });
    const before = result.current[0];
    await act(async () => {
        void result.current[1]('last-1m', 'last', delayed.promise, 'autoRefresh');
        await result.current[1]('last-1m', 'last', Promise.resolve('empty'), 'autoRefresh');
    });
    expect(result.current[0]).toBe(before);
    await act(async () => { delayed.resolve({ min: 0, max: 180000 }); });
    expect(result.current[0]).toEqual({ min: 120000, max: 180000, autoRefresh: true });
});
