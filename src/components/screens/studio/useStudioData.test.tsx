import { act, renderHook, waitFor } from '@testing-library/react';
import type { CatalogRange } from '@/api/repository/catalog';
import { alignedSql, describeSource, readAligned, readDifferences, readSourceStats, type StudioSource } from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import { emptySetup, sourceName, type StudioSetup } from './studioModel';
import { useStudioData } from './useStudioData';

jest.mock('@/api/repository/studio', () => ({
    ...jest.requireActual('@/api/repository/studio'),
    describeSource: jest.fn(),
    readSourceStats: jest.fn(),
    readAligned: jest.fn(),
    readDifferences: jest.fn(async () => []),
}));
const describe1 = describeSource as jest.Mock;
const aligned = readAligned as jest.Mock;
const stats = readSourceStats as jest.Mock;
const diffRead = readDifferences as jest.Mock;

const HOUR = 3_600_000;
const tag = (aTag: string): StudioSource => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: aTag, value: 'V' });
const info = (aTag: string, aUnit?: string) => ({
    values: ['V'],
    times: ['TIME'],
    value: 'V',
    time: 'TIME',
    unit: aUnit,
    rows: 10,
    range: [0, HOUR] as CatalogRange,
    sql: { from: 'T', where: `NAME = '${aTag}'`, t: 'TIME', v: 'V' },
});
let sGone: string[];
let sUnits: Record<string, string | undefined>;

beforeEach(() => {
    sGone = [];
    sUnits = {};
    describe1.mockReset().mockImplementation(async (aSource: StudioSource) => {
        if (sGone.includes(sourceName(aSource))) throw new StatementError('This tag is no longer there.');
        return info(sourceName(aSource), sUnits[sourceName(aSource)]);
    });
    stats.mockReset().mockResolvedValue({ count: 3601, average: 2, min: 1, max: 3, first: 0, last: HOUR });
    aligned.mockReset().mockImplementation(async (aQuery) => {
        if (sGone.some((aTag) => alignedSql(aQuery).includes(`'${aTag}'`))) throw new StatementError('no such row');
        return { rows: [], ms: 1 };
    });
    diffRead.mockReset().mockResolvedValue([]);
});

const show = (aTags: string[], aOver: Partial<StudioSetup> = {}) =>
    renderHook(({ tags, interval, over }) => useStudioData({ ...emptySetup(), sources: tags.map(tag), interval, ...over }), {
        initialProps: { tags: aTags, interval: 0, over: aOver },
    });
const shown = (aHook: ReturnType<typeof show>) => aHook.result.current.view.data?.sources.map(({ source }) => sourceName(source));

it('compares the others when one is gone, and holds them against the first that is there', async () => {
    sGone = ['a'];
    const sHook = show(['a', 'b', 'c']);
    await waitFor(() => expect(shown(sHook)).toEqual(['b', 'c']));
    expect(sHook.result.current.described.map(({ error }) => error)).toEqual(['This tag is no longer there.', undefined, undefined]);
    expect(sHook.result.current.base).toBe(1);
    expect(sHook.result.current.view.data?.sources.map(({ at }) => at)).toEqual([1, 2]);

    // Deleting the failed first source updates both view `at` indices and `base` immediately
    sHook.rerender({ tags: ['b', 'c'], interval: 0, over: {} });
    await waitFor(() => expect(sHook.result.current.view.data?.sources.map(({ at }) => at)).toEqual([0, 1]));
    expect(sHook.result.current.base).toBe(0);
});

it('completes cleanly when interval changes while stats are still in flight', async () => {
    const sResolvers: (() => void)[] = [];
    stats.mockImplementation(
        () =>
            new Promise((resolve) => {
                sResolvers.push(() => resolve({ count: 3601, average: 2, min: 1, max: 3, first: 0, last: HOUR }));
            }),
    );
    const sHook = show(['a', 'b']);
    await waitFor(() => expect(sResolvers).toHaveLength(2));
    // Change interval while stats are still pending; stats must NOT be aborted and must resolve cleanly
    sHook.rerender({ tags: ['a', 'b'], interval: 10_000, over: {} });
    await act(async () => sResolvers.forEach((aDone) => aDone()));
    await waitFor(() => expect(sHook.result.current.view.data?.step).toBe(10_000));
    expect(stats).toHaveBeenCalledTimes(2);
    expect(aligned).toHaveBeenCalledTimes(1);
    expect(sHook.result.current.view.error).toBeUndefined();
});

it('finds the one that went while the screen was open, looking once', async () => {
    const sHook = show(['a', 'b']);
    await waitFor(() => expect(shown(sHook)).toEqual(['a', 'b']));
    sGone = ['b'];
    sHook.rerender({ tags: ['a', 'b'], interval: 10_000, over: {} });
    await waitFor(() => expect(shown(sHook)).toEqual(['a']));
    expect(sHook.result.current.described[1].error).toBe('This tag is no longer there.');
    expect(sHook.result.current.view.error).toBeUndefined();
    expect(describe1).toHaveBeenCalledTimes(4);
});

it('does not go on looking when every source is there and they still cannot be read', async () => {
    aligned.mockRejectedValue(new StatementError('out of memory'));
    const sHook = show(['a', 'b']);
    await waitFor(() => expect(sHook.result.current.view.error).toBe('out of memory'));
    await act(() => new Promise((aDone) => setTimeout(aDone, 50)));
    expect(describe1).toHaveBeenCalledTimes(4);
    expect(sHook.result.current.view.error).toBe('out of memory');
});

it('computes baseline diff against base source, skips conflicting units, blocks when all conflict, and does not substitute a missing explicit base', async () => {
    sUnits = { a: 'mm/s', b: undefined, c: 'bar' };
    const sHook = show(['a', 'b', 'c']);
    await waitFor(() => expect(shown(sHook)).toEqual(['a', 'b', 'c']));
    // Default is baseline against source 0 (a: mm/s); b (unitless) is compatible, c (bar) is skipped
    expect(sHook.result.current.view.data?.diff).toEqual({ base: 0, targets: [1], metric: 'avg' });
    expect(sHook.result.current.view.data?.diffSkipped).toEqual([2]);
    expect(sHook.result.current.view.data?.diffBlocked).toBe(false);

    // When all other sources conflict with base (a: mm/s vs c: bar), diff is blocked cleanly
    sHook.rerender({ tags: ['a', 'c'], interval: 0, over: { diff: { base: 0, metric: 'max' } } });
    await waitFor(() => expect(sHook.result.current.view.data?.diffBlocked).toBe(true));
    expect(sHook.result.current.view.data?.difference).toBeUndefined();
    expect(sHook.result.current.view.data?.diffSkipped).toEqual([1]);

    // When an explicitly picked baseline source fails, do not silently substitute another base
    sGone = ['c'];
    const sHook2 = show(['a', 'b', 'c'], { diff: { base: 2, metric: 'max' } });
    await waitFor(() => expect(shown(sHook2)).toEqual(['a', 'b']));
    expect(sHook2.result.current.view.data?.diff).toBeUndefined();
    expect(sHook2.result.current.view.data?.difference).toBeUndefined();
});

it('filters fine differences to buckets present in aligned rows and ignores stale describeSource responses', async () => {
    const FIVE_MIN = 300_000;
    aligned.mockResolvedValue({
        rows: [
            { at: 0, values: [{ average: 1, min: 1, max: 1 }, { average: 2, min: 2, max: 2 }] },
            { at: 2 * FIVE_MIN, values: [{ average: 3, min: 3, max: 3 }, { average: 4, min: 4, max: 4 }] },
        ],
        ms: 1,
    });
    // Fine difference at 6 min (inside excluded 5..10 min bucket) must be filtered out
    diffRead.mockResolvedValue([
        [
            [60_000, -1, '-1'],
            [6 * 60_000, 100, '100'],
            [11 * 60_000, -2, '-2'],
        ],
    ]);
    const sHook = show(['a', 'b'], { interval: FIVE_MIN, missing: 'drop' });
    await waitFor(() => expect(sHook.result.current.view.data?.difference?.fine).toEqual([[60_000, -1, '-1'], [11 * 60_000, -2, '-2']]));
    expect(sHook.result.current.view.data?.queryRanges).toHaveLength(2);
    expect(sHook.result.current.view.data?.runId).toBeGreaterThan(0);

    // Late describeSource response after refresh must not overwrite newer range
    const sResolvers: ((aInfo: ReturnType<typeof info>) => void)[] = [];
    describe1.mockImplementation(() => new Promise((resolve) => sResolvers.push(resolve)));
    const sStaleHook = show(['a']);
    await waitFor(() => expect(sResolvers).toHaveLength(1));
    act(() => sStaleHook.result.current.refresh());
    await waitFor(() => expect(sResolvers).toHaveLength(2));
    // Newer response resolves first with [0, 2*HOUR], then stale response resolves with [0, HOUR]
    await act(async () => sResolvers[1]({ ...info('a'), range: [0, 2 * HOUR] }));
    await act(async () => sResolvers[0]({ ...info('a'), range: [0, HOUR] }));
    expect(sStaleHook.result.current.described[0].info?.range).toEqual([0, 2 * HOUR]);
});

it('cancels an in-flight aligned read via AbortController without showing a server error, and runs again on refresh', async () => {
    let sSignal: AbortSignal | undefined;
    aligned.mockImplementationOnce(
        (_aQuery: unknown, aSignal?: AbortSignal) =>
            new Promise((_resolve, reject) => {
                sSignal = aSignal;
                aSignal?.addEventListener('abort', () => {
                    const sErr = new Error('Aborted');
                    sErr.name = 'AbortError';
                    reject(sErr);
                });
            }),
    );
    const sHook = show(['a', 'b']);
    await waitFor(() => expect(sSignal).toBeDefined());
    act(() => sHook.result.current.cancel());
    expect(sSignal?.aborted).toBe(true);
    await waitFor(() => expect(sHook.result.current.cancelled).toBe(true));
    expect(sHook.result.current.view.loading).toBe(false);
    expect(sHook.result.current.view.error).toBeUndefined();
    expect(sHook.result.current.view.data).toBeUndefined();

    // Refresh clears cancelled state and completes the read cleanly
    act(() => sHook.result.current.refresh());
    await waitFor(() => expect(shown(sHook)).toEqual(['a', 'b']));
    expect(sHook.result.current.cancelled).toBe(false);
});
