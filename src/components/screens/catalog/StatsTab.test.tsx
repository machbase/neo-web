import { fireEvent, render, screen, within } from '@testing-library/react';
import * as catalog from '@/api/repository/catalog';
import { ColumnStatsTab, TagStatsTab } from './StatsTab';
import type { TableState } from './useTableData';

jest.mock('@/api/repository/catalog', () => ({
    ...jest.requireActual('@/api/repository/catalog'),
    readStats: jest.fn(),
    readPoints: jest.fn(),
    readHistogram: jest.fn(),
    readLatestRows: jest.fn(),
}));
jest.mock('./TagPicker', () => ({ TagPicker: () => null }));
jest.mock('./PeriodBar', () => ({ PeriodBar: () => null }));
const mocked = catalog as jest.Mocked<typeof catalog>;

const S = 1000;
const HOUR = 3600 * S;
const END = new Date(2026, 11, 22, 14).getTime();
const every = (aStep: number, aFrom: number, aTo: number) => Array.from({ length: (aTo - aFrom) / aStep + 1 }, (_, i) => aFrom + i * aStep);

/** Every tag's rows, answered from as the server would. */
let rows: Record<string, number[]>;
const inside = (aTag: string, [aFrom, aTo]: catalog.CatalogRange) => rows[aTag].filter((aAt) => aAt >= aFrom && aAt <= aTo);
beforeEach(() => {
    mocked.readStats.mockImplementation(async ({ tag, range }) => ({ count: inside(tag, range).length }));
    mocked.readPoints.mockImplementation(async ({ tag, range }) => inside(tag, range).map((aAt) => [aAt, 1]));
    mocked.readHistogram.mockResolvedValue([]);
    mocked.readLatestRows.mockImplementation(async ({ tags, range }, aLimit) => ({
        columns: [],
        types: [],
        rows: inside(tags![0], range!)
            .slice(-aLimit)
            .map((aAt) => [aAt]),
        ms: 1,
    }));
});
afterEach(() => jest.useRealTimers());

const stateOf = (aShown: catalog.CatalogRange, aKind: catalog.CatalogAxis['kind'] = 'time') => {
    const sAll = Object.values(rows).flat();
    const tags = Object.keys(rows);
    return {
        data: {
            table: { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'VIB', id: '1', kind: 'TAG', readable: true },
            schema: { columns: [], indexes: [], listed: [], tag: 'NAME', axis: { column: 'AT', kind: aKind } },
            extent: { rows: sAll.length, range: [Math.min(...sAll), Math.max(...sAll)] },
            tags,
            picked: tags.map((name) => ({ name })),
            version: 1,
        },
        settings: { value: 'VALUE' },
        shown: aShown,
    } as unknown as TableState;
};
const show = async (aState: TableState) => {
    const handleShow = jest.fn();
    render(<TagStatsTab state={aState} onShow={handleShow} />);
    const sCells = within(await screen.findByTestId('catalog-tag-stats'))
        .getAllByRole('row')
        .slice(1)
        .map((aRow) => within(aRow).getAllByRole('cell'));
    return { gaps: sCells.map((aCells) => aCells[8].textContent), longest: sCells.map((aCells) => aCells[7].textContent), handleShow };
};

it('finds the silence of a tag that stopped, and brings the chart to it', async () => {
    rows = { a: every(10 * S, END - 12 * HOUR, END), stopped: every(10 * S, END - 12 * HOUR, END - 4 * HOUR) };
    const { gaps, longest, handleShow } = await show(stateOf([END - 6 * HOUR, END]));
    expect([gaps, longest]).toEqual([
        ['0', '1'],
        ['10 s', '4 h'],
    ]);
    expect(screen.queryByText(/No gaps/)).toBeNull();
    // as much before it, and nothing after the table's last row
    fireEvent.click(within(screen.getByTestId('catalog-gaps')).getByRole('button'));
    expect(handleShow).toHaveBeenCalledWith([END - 8 * HOUR, END]);
});

it('tells no gap of a tag that began in the period, and one of a tag that came back in it', async () => {
    rows = {
        old: every(10 * S, END - 9 * HOUR, END),
        fresh: every(10 * S, END - HOUR, END),
        back: [...every(10 * S, END - 9 * HOUR, END - 8 * HOUR), ...every(10 * S, END - HOUR, END)],
    };
    const { gaps } = await show(stateOf([END - 6 * HOUR, END]));
    expect(gaps).toEqual(['0', '0', '1']);
    expect(within(screen.getByTestId('catalog-gaps')).getByText('5 h')).toBeTruthy();
});

it('says nothing of the gaps of a tag with one value in the period, or none', async () => {
    rows = { a: every(10 * S, END - 9 * HOUR, END), gone: every(10 * S, END - 9 * HOUR, END - 4 * HOUR), once: [END - 1800 * S], never: [] };
    const { gaps } = await show(stateOf([END - HOUR, END]));
    expect(gaps).toEqual(['0', '–', '–', '–']);
    expect(screen.queryByText(/No gaps/)).toBeNull();
    expect(screen.queryByTestId('catalog-gaps')).toBeNull();
});

it('does not take the last rows on their way for a gap', async () => {
    jest.useFakeTimers({ now: END + 2 * S, doNotFake: ['setTimeout', 'setInterval', 'queueMicrotask', 'setImmediate', 'performance'] });
    rows = { a: every(S, END - HOUR, END), batched: every(S, END - HOUR, END - 20 * S), stopped: every(S, END - HOUR, END - 120 * S) };
    const { gaps } = await show(stateOf([END - HOUR, END]));
    expect(gaps).toEqual(['0', '0', '1']);
});

it('leaves out the time after the table itself stopped', async () => {
    rows = { a: every(10 * S, END - HOUR, END) };
    const { gaps } = await show(stateOf([END - HOUR, END + 5 * HOUR]));
    expect(gaps).toEqual(['0']);
    expect(screen.getByText('No gaps.')).toBeTruthy();
});

it('expects no rows of a shorter distance, but does of one that goes on', async () => {
    rows = { long: every(5, 0, 12_000), short: every(5, 0, 6000), holed: [...every(5, 0, 3000), ...every(5, 9000, 12_000)] };
    expect((await show(stateOf([0, 12_000], 'distance'))).gaps).toEqual(['0', '0', '1']);
    document.body.innerHTML = '';
    expect((await show(stateOf([0, 8000], 'distance'))).gaps).toEqual(['0', '0', '1']);
});

it('speaks of a period only where the axis is a time', async () => {
    rows = { a: every(5, 0, 12_000), never: [] };
    mocked.readStats.mockImplementation(async ({ tag }) => (rows[tag].length ? { count: rows[tag].length, min: 1, max: 2 } : { count: 0 }));
    mocked.readHistogram.mockResolvedValue([1, 2]);
    await show(stateOf([0, 12_000], 'distance'));
    expect(screen.getByText('No values in this range.')).toBeTruthy();
    document.body.innerHTML = '';
    await show(stateOf([0, 12_000]));
    expect(screen.getByText('No values in this period.')).toBeTruthy();
});

it("names a column's type as the table was made with", () => {
    const state = { data: { schema: { columns: [{ name: 'LINE', type: 'VARCHAR(20)' }] } }, loading: false } as unknown as TableState;
    const data = { columns: ['LINE', 'N'], types: ['string', 'int64'], rows: [['a', 1]], ms: 1 };
    render(<ColumnStatsTab state={state} rows={{ data, loading: false, reload: jest.fn() }} onPick={jest.fn()} />);
    expect(screen.getByText('VARCHAR(20)')).toBeTruthy();
    // one the table does not have keeps the answer's own
    expect(screen.getByText('int64')).toBeTruthy();
});
