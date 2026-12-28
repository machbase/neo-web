import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { getColumnIndexInfo, getRecordCount, getTableInfo } from '@/api/repository/api';
import { fetchQuery, fetchTqlWithoutConsole } from '@/api/repository/database';
import { sqlIdentifierPath } from '@/utils/queryText';
import { TableInfo } from './TableInfo';
import { DBTablePage } from './tablePage';
import { TableTypeOrderList } from './utils';

jest.mock('@/api/repository/api', () => ({
    getColumnIndexInfo: jest.fn(),
    getRecordCount: jest.fn(),
    getTableInfo: jest.fn(),
}));
jest.mock('@/api/repository/database', () => ({ fetchQuery: jest.fn(), fetchTqlWithoutConsole: jest.fn() }));

// M$SYS_COLUMNS returns NAME, TYPE, LENGTH, ID, FLAG for the tree.
// M$SYS_INDEX_COLUMNS joined to M$SYS_INDEXES returns COLUMN, INDEX, TYPE.
const docs = {
    name: 'DOCS', id: 9, tableType: 8,
    columns: [
        ['ID', 8, 4, 0, 12582912],
        ['V', 173, 32, 1, 0],
        ['W', 173, 1024, 2, 0],
        ['BODY', 5, 32, 3, 0],
        ['A', 145, 32, 4, 0],
    ],
    indexes: [['ID', '__PK_IDX_DOCS_1', 8], ['V', 'IDX_HNSW', 13], ['BODY', 'IDX_BM25', 14], ['W', 'IDX_IVF', 15]],
};
const large = {
    name: 'LARGE DOCS', id: 17, tableType: 8,
    columns: [['ID', 8, 4, 0, 0], ['V', 173, 1024, 1, 0], ['A B', 145, 32, 2, 0], ['PART:A', 8, 4, 3, 0]],
    indexes: [['V', 'IDX IVF', 15], ['ID', 'IDX_REGULAR', 8], ['PART:A', 'IDX:AB', 8], ['ID', 'IDX:AB', 8]],
};
const vol = {
    name: 'VOL', id: 11, tableType: 3,
    columns: [['ID', 8, 4, 0, 0], ['_RID', 12, 8, 65534, 0]],
    indexes: [['ID', 'IDX_ID', 8]],
};
const tables = [docs, large, vol];
const tableRow = (table: typeof docs) => ['MACHBASEDB', 'SYS', table.id, table.name, table.tableType, 0, 1, 15];
const catalog = (db: string, id: string) => {
    expect(db).toBe('1');
    const table = tables.find((entry) => entry.id === Number(id));
    if (!table) throw new Error('Unexpected table ID ' + id);
    return table;
};

beforeEach(() => {
    jest.clearAllMocks();
    localStorage.setItem('accessToken', 'test.' + btoa(JSON.stringify({ sub: 'SYS' })) + '.test');
});
afterEach(() => localStorage.removeItem('accessToken'));

test('expands each table and shows column and index types within their own rows', async () => {
    jest.mocked(getRecordCount).mockResolvedValue({ success: true, data: { rows: [[1]] } } as any);
    jest.mocked(getTableInfo).mockImplementation(async (db, id) => ({ data: { rows: catalog(db, id).columns } }) as any);
    jest.mocked(getColumnIndexInfo).mockImplementation(async (db, id) => ({ data: { rows: catalog(db, id).indexes } }) as any);
    const tableList = {
        ...Object.fromEntries(TableTypeOrderList.map((type) => [type, []])),
        transaction: [tableRow(docs), tableRow(large)], volatile: [tableRow(vol)],
    };
    const database = { dbName: 'MACHBASEDB', userList: [{ userName: 'SYS', total: tables.length, tableList }] };
    render(<RecoilRoot><TableInfo pValue={database} /></RecoilRoot>);

    async function expand(name: string) {
        const key = encodeURIComponent('MACHBASEDB.SYS.' + name);
        await act(async () => { fireEvent.click(screen.getByTestId('db-table-' + key)); });
        const tree = within(screen.getByTestId('db-table-tree-' + key));
        const columnToggle = await tree.findByTestId('columns-toggle');
        await act(async () => {
            fireEvent.click(columnToggle);
            fireEvent.click(tree.getByTestId('indexes-toggle'));
        });
        await tree.findByTestId('column-ID');
        return tree;
    }
    const docTree = await expand(docs.name);
    const largeTree = await expand(large.name);
    const volTree = await expand(vol.name);
    async function expectColumn(tree: typeof docTree, name: string, type: string) {
        const row = await tree.findByTestId('column-' + encodeURIComponent(name));
        expect(within(row).getByTestId('column-type').textContent).toBe(type);
    }
    function expectIndex(tree: typeof docTree, name: string, column: string, type: string) {
        const row = tree.getByTestId(`index-${encodeURIComponent(name)}:${encodeURIComponent(column)}`);
        expect(within(row).getByTestId('index-type').textContent).toBe(`${type} (${column})`);
        // the kind and the column do not fit beside most names, and hovering puts a button over them (#1610)
        expect(row).toHaveAttribute('data-tooltip-content', `${name}\n${type} (${column})`);
    }
    await expectColumn(docTree, 'ID', 'integer');
    await expectColumn(docTree, 'V', 'vector[32]');
    await expectColumn(docTree, 'W', 'vector[1024]');
    await expectColumn(docTree, 'BODY', 'varchar (32)');
    await expectColumn(largeTree, 'A B', 'integer[32]');
    expectIndex(docTree, '__PK_IDX_DOCS_1', 'ID', 'BTREE');
    expectIndex(docTree, 'IDX_HNSW', 'V', 'HNSW');
    expectIndex(docTree, 'IDX_BM25', 'BODY', 'BM25');
    expectIndex(largeTree, 'IDX IVF', 'V', 'IVF');
    expectIndex(largeTree, 'IDX_REGULAR', 'ID', 'BTREE');
    expectIndex(largeTree, 'IDX:AB', 'PART:A', 'BTREE');
    expectIndex(largeTree, 'IDX:AB', 'ID', 'BTREE');
    expectIndex(volTree, 'IDX_ID', 'ID', 'REDBLACK');
});

const showColumns = {
    columns: ['COLUMN', 'TYPE', 'LENGTH', 'FLAG', 'INDEX'],
    types: ['string', 'string', 'int32', 'string', 'string'],
    rows: [
        ['ID', 'integer', 11, 'primary key', '__PK_IDX_DOCS_1'], ['V', 'vector', 32, '', 'IDX_HNSW'],
        ['W', 'vector', 1024, '', 'IDX_IVF'], ['BODY', 'varchar', 32, '', 'IDX_BM25'], ['A', 'int32_array', 32, '', ''],
    ],
};

test.each([
    {
        table: docs,
        desc: showColumns,
        columns: [
            ['ID', 'integer', '11', '4', 'PK'],
            ['V', 'vector[32]', '32', '128', ''],
            ['W', 'vector[1024]', '1024', '4096', ''],
            ['BODY', 'varchar', '32', '32', ''],
            ['A', 'integer[32]', '32', '128', ''],
        ],
        indexes: [
            ['__PK_IDX_DOCS_1', 'BTREE', 'ID', 'NULL'],
            ['IDX_HNSW', 'HNSW', 'V', 'NULL'],
            ['IDX_BM25', 'BM25', 'BODY', 'NULL'],
            ['IDX_IVF', 'IVF', 'W', 'NULL'],
        ],
    },
    {
        table: large,
        desc: undefined,
        columns: [['ID', 'integer', '4', '4', ''], ['V', 'vector[1024]', '1024', '4096', ''], ['A B', 'integer[32]', '32', '128', ''], ['PART:A', 'integer', '4', '4', '']],
        indexes: [['IDX IVF', 'IVF', 'V', 'NULL'], ['IDX_REGULAR', 'BTREE', 'ID', 'NULL'], ['IDX:AB', 'BTREE', 'PART:A', 'NULL'], ['IDX:AB', 'BTREE', 'ID', 'NULL']],
    },
    {
        table: vol,
        desc: { ...showColumns, rows: [['ID', 'integer', 11, '', 'IDX_ID'], ['_RID', 'long', 20, '', '']] },
        columns: [['ID', 'integer', '11', '4', '']],
        indexes: [['IDX_ID', 'REDBLACK', 'ID', 'NULL']],
    },
])('shows the catalog for $table.name in the detail page', async ({ table, desc, columns, indexes }) => {
    jest.mocked(fetchQuery).mockImplementation(async (sql) => {
        const query = sql.toUpperCase();
        if (query.includes('FROM M$SYS_COLUMNS') || query.includes('FROM M$SYS_INDEX_COLUMNS')) {
            expect(query).toMatch(new RegExp(`\\bTABLE_ID\\s*=\\s*${table.id}\\b`));
            expect(query).toMatch(/\bDATABASE_ID\s*=\s*1\b/);
        }
        if (query.includes('FROM M$SYS_COLUMNS')) {
            return { svrState: true, svrReason: '', svrData: {
                columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], types: ['string', 'int32', 'int32', 'int32'],
                rows: table.columns.map(([name, type, length, , flag]) => [name, type, length, flag]),
            } };
        }
        if (query.includes('FROM M$SYS_INDEX_COLUMNS')) {
            return { svrState: true, svrReason: '', svrData: {
                columns: ['NAME', 'TYPE', 'COLUMN', 'DESC'], types: ['string', 'int32', 'string', 'string'],
                rows: table.indexes.map(([col, name, type]) => [name, type, col, null]),
            } };
        }
        if (query.includes('COUNT(*)')) {
            expect(query.trim().endsWith('FROM ' + sqlIdentifierPath('MACHBASEDB', 'SYS', table.name))).toBe(true);
            return { svrState: true, svrReason: '', svrData: { columns: ['CNT'], rows: [[table === large ? 0 : 1]], types: ['int64'] } };
        }
        throw new Error('Unexpected query ' + sql);
    });
    const showTable = `show table MACHBASEDB.SYS.${table.name} -a;`;
    jest.mocked(fetchTqlWithoutConsole).mockImplementation(async (sql) => {
        expect(sql).toBe(showTable);
        return { svrState: !!desc, svrData: desc, svrReason: desc ? '' : 'logical length unavailable' };
    });
    render(<RecoilRoot><DBTablePage pCode={{ code: { tableInfo: tableRow(table) } }} pIsActiveTab /></RecoilRoot>);

    const page = within(screen.getByTestId('db-table-detail'));
    async function expectTable(sectionId: string, headers: string[], rows: string[][], rowId: (row: string[]) => string) {
        const section = within(await page.findByTestId(sectionId));
        expect(section.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(headers);
        expect(section.getAllByRole('row')).toHaveLength(rows.length + 1);
        for (const expected of rows) {
            const row = section.getByTestId(rowId(expected));
            expect(row.tagName).toBe('TR');
            expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(expected);
        }
    }
    await expectTable('columns-section', ['NAME', 'TYPE', 'LENGTH', 'BYTE', 'DESC'], columns, ([name]) => `row-${encodeURIComponent(name)}`);
    await expectTable('indexes-section', ['NAME', 'TYPE', 'COLUMN', 'DESC'], indexes, ([name, , column]) =>
        `row-${encodeURIComponent(name)}:${encodeURIComponent(column)}`
    );
    expect(fetchTqlWithoutConsole).toHaveBeenCalledWith(showTable);
    expect(page.getByTestId('refresh')).toHaveRole('button');
});
