import { signalMatches, signalSearchSql, matchTarget, searchData, canReadTable } from './dataSearch';
import { readGrid, type Table } from './catalog';
import { HIERARCHY_RESERVED_NAME } from '@/api/repository/tagHierarchy';
import { E_COLUMN_FLAG } from '../side/DBExplorer/utils';
jest.mock('./catalog', () => ({ readGrid: jest.fn() }));
const table = {
    db: 'B',
    name: 'Sensor 1',
    owner: 'SYS',
    id: 2,
    dbId: 7,
    full: 'B.SYS.Sensor 1',
    kind: 'TAG',
    row: ['B', 'SYS', 2, 'Sensor 1', 6, 0, 7, 1],
} as Table;
test('search targets metadata only and quotes search values', () => {
    const q = signalSearchSql(table, 'TAG NAME', ['ASSET'], "Pump's 07", 26, true);
    expect(q).toContain('B.SYS."Sensor 1" METADATA');
    expect(q).toContain("LIKE '%Pump''s%'");
    expect(q).toContain("ASSET LIKE '%07%'");
    expect(q).toContain('LIMIT 26');
});
test('search uses the configured hierarchy order and preserves duplicate equipment names in different plants', () => {
    const schema = { schema: ['site', 'building', 'unit'], tree: [], column: 'SITE_INFO' };
    const input = [
        [HIERARCHY_RESERVED_NAME, JSON.stringify(schema)],
        ['T1', { site: 'North', building: 'A', unit: 'Pump 07' }],
        ['T2', { unit: 'Pump 07', site: 'South', building: 'B' }],
        ['T3', { unit: 'Pump 07', site: 'North', building: 'A' }],
    ];
    const hits = signalMatches(table, input, 'pump 07', ['TAG_ID', 'SITE_INFO']);
    expect(hits.filter((h) => h.kind === 'Equipment').map((h) => h.title)).toEqual([
        'North / A / Pump 07',
        'South / B / Pump 07',
    ]);
    expect(matchTarget(hits[0])).toMatchObject({ table: table.full, signals: ['T1', 'T3'], view: 'Analyze' });
    expect(hits.every((h) => h.title !== HIERARCHY_RESERVED_NAME)).toBe(true);
});
test('a grant for writing alone does not allow a catalog search', () => {
    expect(canReadTable(table)).toBe(true);
    expect(canReadTable({ ...table, row: [...table.row.slice(0, 7), 2] })).toBe(false);
});
test('catalog matches are scoped to database and object ID, and one unavailable table cannot hide the rest', async () => {
    const read = jest.mocked(readGrid);
    read.mockResolvedValueOnce({
        columns: [],
        types: [],
        rows: [
            [2, 'TAG_ID', 5, E_COLUMN_FLAG.TAGNAME],
            [2, 'TEMP', 20, 0],
            [99, 'TEMP_SECRET', 20, 0],
        ],
    }).mockRejectedValueOnce(new Error('unavailable'));
    const data = await searchData([table], 'temp', new AbortController().signal);
    expect(read.mock.calls[0][0]).toContain('DATABASE_ID=7 AND TABLE_ID IN (2)');
    expect(data.results.map((hit) => hit.title)).toEqual(['TEMP']);
    expect(data.unavailable).toBe(1);
});
