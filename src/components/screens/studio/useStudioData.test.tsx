import { act, renderHook, waitFor } from '@testing-library/react';
import { alignedSql, describeSource, readAligned, readSourceStats, type StudioSource } from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import { emptySetup, sourceName } from './studioModel';
import { useStudioData } from './useStudioData';

jest.mock('@/api/repository/studio', () => ({
    ...jest.requireActual('@/api/repository/studio'),
    describeSource: jest.fn(),
    readSourceStats: jest.fn(),
    readAligned: jest.fn(),
    readDifference: jest.fn(async () => []),
}));
const describe1 = describeSource as jest.Mock;
const aligned = readAligned as jest.Mock;

const HOUR = 3_600_000;
const tag = (aTag: string): StudioSource => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: aTag, value: 'V' });
const info = (aTag: string) => ({
    values: ['V'],
    times: ['TIME'],
    value: 'V',
    time: 'TIME',
    rows: 10,
    range: [0, HOUR],
    sql: { from: 'T', where: `NAME = '${aTag}'`, t: 'TIME', v: 'V' },
});
let sGone: string[];

beforeEach(() => {
    sGone = [];
    describe1.mockReset().mockImplementation(async (aSource: StudioSource) => {
        if (sGone.includes(sourceName(aSource))) throw new StatementError('This tag is no longer there.');
        return info(sourceName(aSource));
    });
    (readSourceStats as jest.Mock).mockReset().mockResolvedValue({ count: 3601, average: 2, min: 1, max: 3, first: 0, last: HOUR });
    aligned.mockReset().mockImplementation(async (aQuery) => {
        if (sGone.some((aTag) => alignedSql(aQuery).includes(`'${aTag}'`))) throw new StatementError('no such row');
        return { rows: [], ms: 1 };
    });
});
const show = (...aTags: string[]) => {
    const sources = aTags.map(tag);
    return renderHook(({ interval }) => useStudioData({ ...emptySetup(), sources, interval }), { initialProps: { interval: 0 } });
};
const shown = (aHook: ReturnType<typeof show>) => aHook.result.current.view.data?.sources.map(({ source }) => sourceName(source));

it('compares the others when one is gone, and holds them against the first that is there', async () => {
    sGone = ['a'];
    const sHook = show('a', 'b', 'c');
    await waitFor(() => expect(shown(sHook)).toEqual(['b', 'c']));
    expect(sHook.result.current.described.map(({ error }) => error)).toEqual(['This tag is no longer there.', undefined, undefined]);
    expect(sHook.result.current.base).toBe(1);
});

it('finds the one that went while the screen was open, looking once', async () => {
    const sHook = show('a', 'b');
    await waitFor(() => expect(shown(sHook)).toEqual(['a', 'b']));
    sGone = ['b'];
    sHook.rerender({ interval: 10_000 });
    await waitFor(() => expect(shown(sHook)).toEqual(['a']));
    expect(sHook.result.current.described[1].error).toBe('This tag is no longer there.');
    expect(sHook.result.current.view.error).toBeUndefined();
    expect(describe1).toHaveBeenCalledTimes(4);
});

it('does not go on looking when every source is there and they still cannot be read', async () => {
    aligned.mockRejectedValue(new StatementError('out of memory'));
    const sHook = show('a', 'b');
    await waitFor(() => expect(sHook.result.current.view.error).toBe('out of memory'));
    await act(() => new Promise((aDone) => setTimeout(aDone, 50)));
    expect(describe1).toHaveBeenCalledTimes(4);
    expect(sHook.result.current.view.error).toBe('out of memory');
});
