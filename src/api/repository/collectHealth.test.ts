import { readUsualInterval, type TagStat } from './collectHealth';
import { getTableInfo } from './api';
import { readRows } from './sysTable';

jest.mock('./api', () => ({ getTableInfo: jest.fn(), getTableList: jest.fn() }));
jest.mock('./sysTable', () => ({ readRows: jest.fn() }));
const mockRows = readRows as jest.Mock;

const TABLE = { database: 'MACHBASEDB', user: 'SYS', table: 'VIB', id: 5, databaseId: -1 };
const stat = (tag: string, rows = 100): TagStat => ({ tag, rows, first: 0, newest: 0, written: 0 });
const START = Date.UTC(2026, 11, 23);
/** The newest first, as the server gives them. */
const every = (...aSteps: number[]) => aSteps.reduce((aTimes, aStep) => [...aTimes, aTimes[aTimes.length - 1] - aStep], [START]).map((aTime) => [aTime * 1e6]);

beforeEach(() => {
    mockRows.mockReset();
    (getTableInfo as jest.Mock).mockResolvedValue({ success: true, data: { rows: [] } });
});

it('is the usual one of the tags, whatever was put in by hand or missed in between', async () => {
    mockRows
        .mockResolvedValueOnce(every(3_600_000, 10_000, 10_000, 10_000))
        .mockResolvedValueOnce(every(10_000, 0, 10_000, 90_000_000, 10_000))
        .mockResolvedValueOnce(every(60_000, 60_000));
    expect(await readUsualInterval(TABLE, [stat('a'), stat('b'), stat('c')])).toBe(10_000);
    expect(mockRows.mock.calls[0][0]).toMatch(/SCAN_BACKWARD\(VIB\).* WHERE NAME = 'a' LIMIT 50$/);
});

it('asks a few tags from all over the list, and none of too few rows', async () => {
    mockRows.mockResolvedValue(every(1000, 1000));
    const sTags = Array.from({ length: 100 }, (_, i) => stat(`t${i}`));
    await readUsualInterval(TABLE, [stat('one', 1), ...sTags]);
    expect(mockRows.mock.calls.map(([aSql]) => /'(\w+)'/.exec(aSql)![1])).toEqual(['t0', 't20', 't40', 't60', 't80']);

    mockRows.mockClear();
    expect(await readUsualInterval(TABLE, [stat('one', 1), stat('two', 2)])).toBeUndefined();
    expect(mockRows).not.toHaveBeenCalled();
});

it('is not known where every row has the same time', async () => {
    mockRows.mockResolvedValue(every(0, 0, 0));
    expect(await readUsualInterval(TABLE, [stat('a')])).toBeUndefined();
});
