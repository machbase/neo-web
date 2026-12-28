import type { ImportJob } from '@/api/repository/importJobs';
import { NO_FILTER, countGroups, formatSpan, inPlaces, lookOf, matchLoads, progressOf, tableKey, tableOf, tableOptions, type ShownLoad } from './loadsModel';

jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));

const FILE = { size: 1, rows: 10, saved: 10, left: 0, refused: 0, unknown: 0 };
const load = (id: string, aFields: Partial<ShownLoad> = {}): ShownLoad => ({
    id,
    status: 'completed',
    look: 'completed',
    isMine: false,
    database: 'MACHBASEDB',
    user: 'SYS',
    table: 'VIB',
    files: [{ name: `${id}.csv`, ...FILE }],
    spec: {},
    bytes: 1,
    rows: 10,
    saved: 10,
    left: 0,
    refused: 0,
    unknown: 0,
    createdAt: 1000,
    updatedAt: 1000,
    ...aFields,
});
const ids = (aLoads: readonly ShownLoad[]) => aLoads.map(({ id }) => id);

it('takes a load for closed after a minute without word, and only one that was going on', () => {
    expect(lookOf({ status: 'running', updatedAt: 0 }, 59_999)).toBe('running');
    expect(lookOf({ status: 'running', updatedAt: 0 }, 60_000)).toBe('closed');
    expect(lookOf({ status: 'stopping', updatedAt: 0 }, 60_000)).toBe('closed');
    expect(lookOf({ status: 'failed', updatedAt: 0 }, 60_000)).toBe('failed');
});

it('filters by table, source, status and words, and counts what the table and source leave', () => {
    const LOADS = [
        load('a', { stage: 'SYS.PLC' }),
        load('b', { look: 'closed', table: 'CODE' }),
        load('c', { look: 'partial' }),
        load('d', { look: 'review' }),
        load('e', { look: 'failed' }),
        load('f', { look: 'running' }),
        load('g', { look: 'cancelled', user: 'KIM' }),
    ];
    expect(ids(inPlaces(LOADS, { ...NO_FILTER, table: tableKey(LOADS[0]) }))).toEqual(['a', 'c', 'd', 'e', 'f']);
    expect(ids(inPlaces(LOADS, { ...NO_FILTER, source: 'SYS.PLC' }))).toEqual(['a']);
    expect(ids(inPlaces(LOADS, { ...NO_FILTER, source: 'computer' }))).toEqual(['b', 'c', 'd', 'e', 'f', 'g']);
    expect(countGroups(LOADS)).toEqual({ all: 7, going: 1, check: 4, completed: 1, cancelled: 1 });
    expect(ids(matchLoads(LOADS, { ...NO_FILTER, status: 'check' }))).toEqual(['b', 'c', 'd', 'e']);
    expect(ids(matchLoads(LOADS, { ...NO_FILTER, search: ' code' }))).toEqual(['b']);
    expect(ids(matchLoads(LOADS, { ...NO_FILTER, search: 'C.CSV' }))).toEqual(['c']);
    // as the table is written in the list
    expect(ids(matchLoads(LOADS, { ...NO_FILTER, search: 'kim.vib' }))).toEqual(['g']);
    expect(matchLoads(LOADS, { ...NO_FILTER, search: 'sys.vib' })).toEqual([]);
});

it('tells tables of one name apart by their owner', () => {
    const sTables = [load('a'), load('b'), load('c', { user: 'KIM' }), load('d', { table: 'CODE' })];
    expect(tableOptions(sTables).map(({ label }) => label)).toEqual(['CODE', 'MACHBASEDB.KIM.VIB', 'MACHBASEDB.SYS.VIB']);
    expect(tableOf(tableKey(sTables[2]))).toEqual({ database: 'MACHBASEDB', user: 'KIM', table: 'VIB' });
});

it('counts the saved rows of those that go in as progress', () => {
    expect(progressOf(load('a', { rows: 100, saved: 40, left: 5, refused: 3, unknown: 2 }) as ImportJob)).toBe(40 / 92);
    expect(progressOf(load('a', { rows: 0, saved: 0 }))).toBe(0);
});

it('says how long a load took in the words of the language', () => {
    expect(formatSpan(200, 'en-US')).toBe('1 sec');
    expect(formatSpan(355_000, 'ko-KR')).toBe('5분 55초');
    expect(formatSpan(3_605_000, 'en-US')).toBe('1 hr 5 sec');
});
