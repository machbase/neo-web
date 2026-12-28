import { listCatalogTables } from '@/api/repository/catalog';
import { readRows } from '@/api/repository/sysTable';
import { findColumns, findTags, FOUND_LIMIT, readFindTables, SEARCHED_TABLES, type FindTable } from './findCatalog';

jest.mock('@/api/repository/catalog', () => ({ listCatalogTables: jest.fn() }));
jest.mock('@/api/repository/sysTable', () => ({ ...jest.requireActual('@/api/repository/sysTable'), readRows: jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));

const mockTables = listCatalogTables as jest.Mock;
const mockRows = readRows as jest.Mock;
const statements = () => mockRows.mock.calls.map(([aSql]) => aSql as string);

const tagTables = (aCount: number): FindTable[] =>
    Array.from({ length: aCount }, (_, i) => ({
        key: `1.${i}`,
        database: 'MACHBASEDB',
        user: 'SYS',
        table: `T${i}`,
        kind: 'TAG',
        label: `T${i}`,
        tagColumn: 'NAME',
    }));

beforeEach(() => {
    mockTables.mockReset();
    mockRows.mockReset().mockResolvedValue([]);
});

it("reads the tables with their tag column, the session's first, and no tag column for one it may not read", async () => {
    const sTable = { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', kind: 'TAG', readable: true };
    mockTables.mockResolvedValue([
        { ...sTable, database: 'FACTORY', databaseId: '2', name: 'A', id: '9', kind: 'LOG' },
        { ...sTable, user: 'KEV', name: 'B', id: '8', readable: false },
        { ...sTable, name: 'SENSOR', id: '7' },
    ]);
    mockRows.mockResolvedValue([
        [1, 7, 'TAG ID'],
        [1, 8, 'NAME'],
    ]);
    expect((await readFindTables()).map(({ label, kind, tagColumn }) => [label, kind, tagColumn])).toEqual([
        ['KEV.B', 'TAG', undefined],
        ['SENSOR', 'TAG', 'TAG ID'],
        ['FACTORY.SYS.A', 'LOG', undefined],
    ]);
});

it('asks for the text as typed, quotes and wildcards included', async () => {
    await findTags([{ ...tagTables(1)[0], table: 'My T', tagColumn: 'TAG ID' }], "a'b%", () => false);
    expect(statements()[0]).toContain(`SELECT 0 AS T, "TAG ID" AS TAG FROM MACHBASEDB.SYS."_My T_META" WHERE "TAG ID" LIKE (`);
    expect(statements()[0]).not.toContain("'%a'b%%'");
});

it('stops once there are enough tags, when nobody waits for them, and at the last table it may read', async () => {
    mockRows.mockResolvedValueOnce(Array.from({ length: FOUND_LIMIT + 1 }, (_, i) => [0, `tag_${i}`]));
    const sFound = await findTags(tagTables(60), 'tag', () => false);
    expect(mockRows).toHaveBeenCalledTimes(1);
    expect(sFound.more).toBe(true);
    expect(sFound.items).toHaveLength(FOUND_LIMIT);

    mockRows.mockClear();
    let sIsStale = false;
    mockRows.mockImplementationOnce(async () => {
        sIsStale = true;
        return [];
    });
    await findTags(tagTables(60), 'tag', () => sIsStale);
    expect(mockRows).toHaveBeenCalledTimes(1);

    mockRows.mockClear();
    expect(await findTags(tagTables(SEARCHED_TABLES + 30), 'tag', () => false)).toEqual({ items: [], more: false });
    expect(statements().at(-1)).toContain(`_T${SEARCHED_TABLES - 1}_META`);
    expect(statements().join()).not.toContain(`_T${SEARCHED_TABLES}_META`);
});

it('leaves out hidden columns and the columns of tables that are not listed', async () => {
    mockRows.mockResolvedValue([
        [1, 0, 'VALUE', 20],
        [1, 0, '_ARRIVAL_TIME', 6],
        [1, 99, 'VALUE', 20],
    ]);
    const sFound = await findColumns(tagTables(1), 'a');
    expect(sFound.items.map(({ column, type, table }) => [column, type, table.table])).toEqual([['VALUE', 'DOUBLE', 'T0']]);
});
