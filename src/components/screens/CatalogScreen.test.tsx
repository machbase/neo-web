import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import * as catalog from '@/api/repository/catalog';
import { StatementError } from '@/api/repository/sysTable';
import { listImportJobs } from '@/api/repository/importJobs';
import i18n from '@/i18n';
import { gCatalogTarget } from '@/recoil/catalog';
import { CatalogScreen } from './CatalogScreen';

const mockOpen = jest.fn();
const mockOpenEditor = jest.fn();
jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: mockOpen }), useActiveTabKind: () => 'catalog' }));
jest.mock('@/api/repository/importJobs', () => ({ ...jest.requireActual('@/api/repository/importJobs'), listImportJobs: jest.fn() }));
jest.mock('./shared/useOpenInTool', () => ({ useOpenEditor: () => mockOpenEditor, useOpenInTool: () => jest.fn() }));
jest.mock('./shared/OpenInToolModal', () => ({ OpenInToolModal: () => null }));
jest.mock('./catalog/ExportModal', () => ({ ExportModal: () => null }));
jest.mock('./catalog/DefinitionTabs', () => ({ ColumnsTab: () => <p>columns here</p>, IndexesTab: () => null, DdlTab: () => null }));
jest.mock('./catalog/SeriesChart', () => ({ SeriesChart: ({ series }: any) => <p>chart of {series.map(({ name }: any) => name).join(', ')}</p> }));
jest.mock('./catalog/DataGrid', () => ({ DataGrid: ({ rows }: any) => <pre data-testid="grid">{JSON.stringify(rows)}</pre> }));
jest.mock('@/api/repository/catalog', () => ({
    ...jest.requireActual('@/api/repository/catalog'),
    listCatalogTables: jest.fn(),
    readSchema: jest.fn(),
    readExtent: jest.fn(),
    listTags: jest.fn(),
    readLatestRows: jest.fn(),
    readPoints: jest.fn(),
    readBins: jest.fn(),
    readRollups: jest.fn(),
}));
const mocked = catalog as jest.Mocked<typeof catalog>;

const NOW = new Date(2026, 11, 22, 19).getTime();
const HOUR = 3_600_000;
const TABLE: catalog.CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '7', kind: 'TAG', readable: true };
const column = (name: string, type: string, role: string): catalog.CatalogColumn => ({ name, type, role, flag: 0, meta: false, numeric: type === 'DOUBLE' });
const SCHEMA: catalog.CatalogSchema = {
    columns: [column('NAME', 'VARCHAR(80)', 'tag name'), column('TIME', 'DATETIME', 'base time'), column('VALUE', 'DOUBLE', '')],
    indexes: [],
    listed: [],
    tag: 'NAME',
    axis: { column: 'TIME', kind: 'time' },
};

const show = (aTarget?: (aSnapshot: MutableSnapshot) => void) =>
    render(
        <RecoilRoot initializeState={aTarget}>
            <CatalogScreen />
        </RecoilRoot>,
    );

beforeEach(() => {
    jest.clearAllMocks();
    mocked.listCatalogTables.mockResolvedValue([TABLE]);
    mocked.readSchema.mockResolvedValue(SCHEMA);
    mocked.readExtent.mockResolvedValue({ rows: 120, range: [NOW - 2 * HOUR, NOW] });
    mocked.listTags.mockResolvedValue(['a', 'b', 'c', 'd'].map((name) => ({ name, rows: 30, range: [NOW - 2 * HOUR, NOW] as const })));
    mocked.readLatestRows.mockResolvedValue({
        columns: ['NAME', 'TIME', 'VALUE'],
        types: ['string', 'datetime', 'double'],
        rows: [['a', NOW * 1e6, 1.5]],
        ms: 3,
    });
    mocked.readPoints.mockResolvedValue([
        [NOW - 1000, 1],
        [NOW, 2],
    ]);
    mocked.readBins.mockResolvedValue([]);
    mocked.readRollups.mockResolvedValue([]);
});

it('draws the first three tags over the last hour of the data, and lists their rows', async () => {
    show();
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
    expect(within(screen.getByTestId('grid')).getByText(/2026-12-22 19:00:00\.000/)).toBeTruthy();
    expect(mocked.readLatestRows).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['a', 'b', 'c'], range: [NOW - HOUR, NOW] }), 200);

    fireEvent.click(screen.getByTestId('catalog-open-sql'));
    expect(mockOpenEditor).toHaveBeenCalledWith('sql', { code: expect.stringMatching(/WHERE NAME IN \('a', 'b', 'c'\)[\s\S]*LIMIT 200;$/) });
});

it('shows the tags and period another screen asked for', async () => {
    show(({ set }) => set(gCatalogTarget, { database: 'MACHBASEDB', user: 'SYS', table: 'VIB', tags: ['d'], from: NOW - 5000, to: NOW }));
    expect(await screen.findByText('chart of d')).toBeTruthy();
    expect(mocked.readLatestRows).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['d'], range: [NOW - 5000, NOW] }), 200);
});

it('waits to be asked before it reads a great many rows', async () => {
    mocked.listTags.mockResolvedValue([{ name: 'a', rows: 50_000_000, range: [NOW - HOUR, NOW] }]);
    show();
    expect(await screen.findByTestId('catalog-read-first')).toBeTruthy();
    expect(mocked.readBins).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId('catalog-read-first')).getByRole('button'));
    await waitFor(() => expect(mocked.readBins).toHaveBeenCalled());
});

it('says a table is empty without a chart over it', async () => {
    mocked.readExtent.mockResolvedValue({ rows: 0 });
    mocked.listTags.mockResolvedValue([]);
    show();
    expect(await screen.findByText('This table has no rows.')).toBeTruthy();
    expect(screen.queryByTestId('catalog-chart-toggle')).toBeNull();
});

it('reads nothing of a table this account may not read, but shows its columns', async () => {
    mocked.listCatalogTables.mockResolvedValue([{ ...TABLE, readable: false }]);
    show();
    fireEvent.click(await screen.findByText('View columns'));
    expect(screen.getByText('columns here')).toBeTruthy();
    expect(mocked.readLatestRows).not.toHaveBeenCalled();
    expect(mocked.readExtent).not.toHaveBeenCalled();
});

it('offers an import when there is no table, and another try when the list fails', async () => {
    mocked.listCatalogTables.mockResolvedValue([]);
    const { unmount } = show();
    fireEvent.click(await screen.findByText('Import data'));
    expect(mockOpen).toHaveBeenCalledWith('import', expect.anything());
    unmount();

    mocked.listCatalogTables.mockRejectedValueOnce(new StatementError('server is busy'));
    show();
    expect(await screen.findByText('server is busy')).toBeTruthy();
    mocked.listCatalogTables.mockResolvedValue([TABLE]);
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
});

it('neither asks for nor tells of loads while they are not recorded', async () => {
    show();
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
    expect(listImportJobs).not.toHaveBeenCalled();
    expect(screen.queryByText(/load history/i)).toBeNull();
});

it('changes its words with the language, without reading the table again', async () => {
    show();
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
    expect(screen.getByText('Latest 1 row')).toBeTruthy();
    jest.clearAllMocks();
    try {
        await act(async () => void (await i18n.changeLanguage('ko')));
        expect(screen.getByText('최신 1행')).toBeTruthy();
        expect(screen.getByTestId('catalog-period-1h').textContent).toBe('1시간');
        expect(screen.getByTestId('catalog-tab-tags').textContent).toBe('태그');
        expect(mocked.readLatestRows).not.toHaveBeenCalled();
        expect(mocked.readSchema).not.toHaveBeenCalled();
    } finally {
        await act(async () => void (await i18n.changeLanguage('en')));
    }
});
