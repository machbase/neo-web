import { createBoardClockStore } from './boardClockStore';

const hour = 3600e3;
const data = (n: number) => Promise.resolve({ min: 0, max: n * hour });
afterEach(() => jest.useRealTimers());
test('#11 fixed ranges settle asynchronously without SQL and auto ticks wait for the 30s priority window', async () => {
    jest.useFakeTimers({ now: 18 * hour });
    const store = createBoardClockStore();
    const read = jest.fn(() => data(10));
    const fixed = store.resolve(10, 20, read);
    expect(store.read().frame.kind).toBe('preview');
    await fixed;
    expect(read).not.toHaveBeenCalled();
    const refresh = jest.fn();
    void store.resolve('last-1h', 'last', () => new Promise(() => {}), 'refresh', refresh);
    for (let i = 0; i < 6; i++) {
        expect(read).not.toHaveBeenCalled();
        jest.advanceTimersByTime(5000);
        await store.resolve('last-1h', 'last', read, 'autoRefresh');
    }
    expect(read).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
});
test('#2 and #9 preserve a measured window on failed ticks and manual refresh', async () => {
    const store = createBoardClockStore();
    await store.resolve('last-1h', 'last', data(10));
    const { frame } = store.read();
    for (const result of [undefined, 'empty'] as const) {
        await store.resolve('last-1h', 'last', Promise.resolve(result), 'autoRefresh');
        expect(store.read().frame).toBe(frame);
    }
    const refresh = jest.fn();
    await store.resolve('last-1h', 'last', Promise.reject(new Error()), 'refresh', refresh);
    expect(store.read().frame.shown).toBe(frame.shown);
    expect(store.read().frame.at).toBe(frame.at);
    expect(store.read().pulse).toEqual({ auto: 2, force: 1 });
    expect(store.read().fence.kind).toBe('open');
    expect(refresh).toHaveBeenCalledTimes(1);
});
test('#10 empty B unlocks its own default without invalidating a slow B measurement', async () => {
    jest.useFakeTimers({ now: 18 * hour });
    const store = createBoardClockStore();
    await store.resolve('last-1h', 'last', data(10), 'range', undefined, 'A');
    const first = store.read().frame.pick;
    let finish!: (v: { min: number; max: number }) => void;
    const slow = store.resolve('last-1h', 'last', () => new Promise(resolve => { finish = resolve; }), 'source', undefined, 'B');
    expect(store.read().frame.kind).toBe('blocked');
    jest.advanceTimersByTime(30_000);
    await store.resolve('last-1h', 'last', Promise.resolve('empty'), 'autoRefresh', undefined, 'B');
    expect(store.read().frame).toMatchObject({ kind: 'ready', raw: undefined, shown: { max: 18 * hour } });
    expect(store.read().frame.pick?.id).not.toBe(first?.id);
    const provisional = store.read().frame.pick;
    finish(await data(14));
    await slow;
    expect(store.read().frame.shown?.max).toBe(14 * hour);
    const measured = store.read().frame.pick;
    expect(measured?.id).not.toBe(provisional?.id);
    expect(measured?.seed.max).toBe(14 * hour);
    await store.resolve('last-1h', 'last', data(15), 'autoRefresh', undefined, 'B');
    await store.resolve('last-1h', 'last', data(16), 'refresh', undefined, 'B');
    expect(store.read().frame.pick).toBe(measured);
    expect(store.read().pulse).toEqual({ auto: 1, force: 1 });
});

test.each(['blocked', 'preview'])('#9 manual failure preserves a %s selection including its pick, and only a commit changes scope', async kind => {
    const store = createBoardClockStore();
    if (kind === 'preview') await store.resolve('last-1h', 'last', data(10));
    await store.resolve('last-2h', 'last', Promise.resolve(undefined));
    const prior = store.read();
    expect(prior.frame.kind).toBe(kind);
    const callback = jest.fn();
    await store.resolve('last-2h', 'last', Promise.resolve(undefined), 'refresh', callback);
    const next = store.read();
    expect(next.key).toBe(prior.key);
    expect(next.frame.kind).toBe(kind);
    expect(next.frame.at).toBe(prior.frame.at);
    expect(next.frame.pick).toBe(prior.frame.pick);
    expect(next.frame.shown).toBe(prior.frame.shown);
    expect(next.fence.kind).toBe('open');
    expect(next.pulse.force).toBe(1);
    expect(callback).toHaveBeenCalledTimes(1);
    await store.resolve('last-2h', 'last', data(11), 'autoRefresh');
    expect(store.read().key).toBe(prior.key);
    await store.resolve('last-2h', 'last', data(12), 'variables');
    expect(store.read().key).not.toBe(prior.key);
    expect(store.read().pulse.force).toBe(2);
});

test('an expired tab cannot publish a resolved extent', async () => {
    const store = createBoardClockStore();
    const result = store.resolve('last-1h', 'last', () => data(10), 'range', undefined, 'tag', () => false);
    const selection = store.read();
    expect(await result).toBe(false);
    expect(store.read()).toBe(selection);
    expect(store.read().frame.shown).toBeUndefined();
});

test('a stale timer cannot create a scope after B has replaced A', async () => {
    const store = createBoardClockStore();
    await store.resolve('last-1h', 'last', data(10), 'range', undefined, 'A');
    await store.resolve('last-1h', 'last', data(14), 'source', undefined, 'B');
    const current = store.read();
    const stale = jest.fn(() => data(10));
    await store.resolve('last-1h', 'last', stale, 'autoRefresh', undefined, 'A');
    expect(stale).not.toHaveBeenCalled();
    expect(store.read()).toBe(current);
});

test('null board range edges fall back to the current time instead of a one-hour default window', async () => {
    jest.useFakeTimers({ now: 18 * hour + 450 });
    const store = createBoardClockStore();
    const read = jest.fn(() => data(10));
    await store.resolve(null as unknown as string, null as unknown as string, read);
    expect(read).not.toHaveBeenCalled();
    expect(store.read().frame.shown).toEqual({ min: 18 * hour, max: 18 * hour });
    await store.resolve(1000, null as unknown as string, read);
    expect(store.read().frame.shown).toEqual({ min: 1000, max: 18 * hour });
});

test.each([true, false])('30s empty then first measured tick replaces the seed even if the original empty settled (%s)', async settled => {
    jest.useFakeTimers({ now: 18 * hour });
    const store = createBoardClockStore();
    let finish!: (read: 'empty') => void;
    const initial = store.resolve('last-1h', 'last', new Promise(resolve => { finish = resolve; }));
    jest.advanceTimersByTime(30000);
    await store.resolve('last-1h', 'last', Promise.resolve('empty'), 'autoRefresh');
    if (settled) { finish('empty'); await initial; }
    const fallback = store.read().frame;
    await store.resolve('last-1h', 'last', Promise.resolve('empty'), 'autoRefresh');
    expect(store.read().frame.shown).toBe(fallback.shown);
    jest.advanceTimersByTime(5000);
    await store.resolve('last-1h', 'last', data(15), 'autoRefresh');
    finish('empty');
    await initial;
    expect(store.read().frame.pick?.seed.max).toBe(15 * hour);
    expect(store.read().frame.pick).not.toBe(fallback.pick);
});

test.each([true, false])('a first measurement at +35s keeps last-5s to now ordered (empty first %s)', async empty => {
    jest.useFakeTimers({ now: 18 * hour });
    const store = createBoardClockStore();
    const read = () => Promise.resolve({ min: 0, max: 18 * hour + 34000 });
    const initial = store.resolve('last-5s', 'now', empty ? Promise.resolve('empty') : () => new Promise(resolve => setTimeout(() => resolve(read()), 35000)));
    if (empty) await initial;
    jest.advanceTimersByTime(35000);
    await (empty ? store.resolve('last-5s', 'now', read(), 'autoRefresh') : initial);
    expect(store.read().frame.pick?.seed).toEqual({ min: 18 * hour + 29000, max: 18 * hour + 35000 });
});

test.each([true, false])('refresh across sources discards the previous measurement (success %s)', async success => {
    const store = createBoardClockStore();
    await store.resolve('last-1h', 'last', data(10), 'range', undefined, 'A');
    await store.resolve('last-1h', 'last', success ? data(15) : Promise.resolve(undefined), 'refresh', undefined, 'B');
    const frame = store.read().frame;
    expect(frame.kind).toBe(success ? 'ready' : 'blocked');
    expect(frame.pick?.seed.max).toBe(success ? 15 * hour : undefined);
    expect(frame.raw?.max).toBe(success ? 15 * hour : undefined);
});
