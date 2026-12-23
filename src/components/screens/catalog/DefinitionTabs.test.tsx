import { render, screen, within } from '@testing-library/react';
import { readRetention, readViewSql, type CatalogColumn, type CatalogTable } from '@/api/repository/catalog';
import { ColumnsTab, DdlTab } from './DefinitionTabs';
import { OverviewTab } from './OverviewTab';
import type { TableData } from './useTableData';

jest.mock('@/api/repository/catalog', () => ({
    ...jest.requireActual('@/api/repository/catalog'),
    readViewSql: jest.fn(),
    readRetention: jest.fn(),
    readRollups: jest.fn(async () => []),
    readStorage: jest.fn(async () => undefined),
    readGrants: jest.fn(async () => []),
}));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: ({ text }: { text: string }) => <pre>{text}</pre> }));

const TABLE: CatalogTable = { database: 'FACTORY_B', databaseId: '2', user: 'SYS', name: 'PRESS', id: '7', kind: 'TAG', readable: true };
const column = (name: string, role: string): CatalogColumn => ({ name, role, type: 'DOUBLE', flag: 0, meta: true, numeric: true });
const dataOf = (aTable: CatalogTable): TableData => ({
    table: aTable,
    schema: { columns: [column('LSL', 'meta (lsl)'), column('USL', 'meta (usl)'), column('LINE', 'meta')], indexes: [], listed: [] },
    allTags: [],
    tagCount: 0,
    tags: [],
    picked: [],
    version: 1,
});

it("tells a tag's limits from its other metadata", () => {
    render(<ColumnsTab data={dataOf(TABLE)} />);
    const sRoles = within(screen.getByTestId('catalog-columns'))
        .getAllByRole('row')
        .slice(1)
        .map((aRow) => within(aRow).getAllByRole('cell')[2].textContent);
    expect(sRoles).toEqual(['Metadata lower limit', 'Metadata upper limit', 'Metadata']);
});

it('names a view in full, as it does a table', async () => {
    (readViewSql as jest.Mock).mockResolvedValue('SELECT 1');
    render(<DdlTab data={dataOf({ ...TABLE, kind: 'VIEW' })} />);
    expect((await screen.findByText(/CREATE VIEW/)).textContent).toBe('CREATE VIEW FACTORY_B.SYS.PRESS AS\nSELECT 1');
});

it.each([
    ['WAITING', 'KEEP keeps 365 d of rows and checks every 1 d.'],
    ['RUNNING', 'KEEP keeps 365 d of rows and checks every 1 d.'],
    ['STOPPED', 'KEEP keeps 365 d of rows and checks every 1 d. Stopped'],
    ['FAILED', 'KEEP keeps 365 d of rows and checks every 1 d. Failed'],
])('says when a retention policy no longer works: %s', async (state, aText) => {
    (readRetention as jest.Mock).mockResolvedValue([{ policy: 'KEEP', keeps: 365 * 86400, checks: 86400, state }]);
    render(<OverviewTab data={dataOf(TABLE)} />);
    expect((await screen.findByText('KEEP')).parentElement!.textContent).toBe(aText);
});
