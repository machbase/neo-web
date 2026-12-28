import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecoilRoot, useRecoilValue, type MutableSnapshot } from 'recoil';
import * as catalog from '@/api/repository/catalog';
import { StatementError } from '@/api/repository/sysTable';
import { listImportJobs } from '@/api/repository/importJobs';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import i18n from '@/i18n';
import { gCatalogTarget } from '@/recoil/catalog';
import { gStudioSources } from '@/recoil/stages';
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
    readLastValue: jest.fn(),
    readLatestValue: jest.fn(),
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
const DISTANCE: catalog.CatalogSchema = { ...SCHEMA, axis: { column: 'TIME', kind: 'distance' } };
const bin = (count: number): catalog.CatalogBin => ({ at: NOW - HOUR, count, average: 1, min: 0, max: 2, first: NOW - HOUR, last: NOW });

const StudioRequest = () => <output data-testid="studio-request">{JSON.stringify(useRecoilValue(gStudioSources))}</output>;
const show = (aTarget?: (aSnapshot: MutableSnapshot) => void) =>
    render(
        <RecoilRoot initializeState={aTarget}>
            <CatalogScreen />
            <StudioRequest />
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
    mocked.readLastValue.mockResolvedValue(2.0863);
    mocked.readLatestValue.mockResolvedValue(3.25);
});

it('draws the first three tags over the last hour of the data, and lists their rows', async () => {
    show();
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
    expect(within(screen.getByTestId('grid')).getByText(/2026-12-22 19:00:00\.000/)).toBeTruthy();
    expect(mocked.readLatestRows).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['a', 'b', 'c'], range: [NOW - HOUR, NOW] }), 200);

    fireEvent.click(screen.getByTestId('catalog-open-sql'));
    expect(mockOpenEditor).toHaveBeenCalledWith('sql', { code: expect.stringMatching(/WHERE NAME IN \('a', 'b', 'c'\)[\s\S]*\nORDER BY TIME DESC, NAME\nLIMIT 200;$/) });
});

it.each([
    ['LOG', { column: '_ARRIVAL_TIME', kind: 'time' } as const],
    ['LOOKUP', undefined],
    ['VIEW', undefined],
] as const)('leaves the rows of a %s table in the order both statements give them', async (kind, axis) => {
    mocked.listCatalogTables.mockResolvedValue([{ ...TABLE, kind }]);
    mocked.readSchema.mockResolvedValue({ ...SCHEMA, tag: undefined, axis });
    show();
    await screen.findByTestId('grid');
    fireEvent.click(screen.getByTestId('catalog-open-sql'));
    expect(mockOpenEditor.mock.calls[0][1].code).toMatch(/LIMIT 200;$/);
    expect(mockOpenEditor.mock.calls[0][1].code).not.toContain('ORDER BY');
});

it('draws every tag as values, or every tag in intervals', async () => {
    mocked.readBins.mockImplementation(async ({ tag }) => [bin(tag === 'b' ? 1001 : 10)]);
    const { unmount } = show();
    expect(await screen.findByText(/15-second average/)).toBeTruthy();
    expect(mocked.readPoints).not.toHaveBeenCalled();
    unmount();

    mocked.readBins.mockResolvedValue([bin(1000)]);
    show();
    expect(await screen.findByText(/raw values/i)).toBeTruthy();
    expect(mocked.readPoints).toHaveBeenCalledTimes(3);
});

it('draws in intervals too when only the day before has too many values', async () => {
    mocked.readBins.mockImplementation(async ({ range }) => [bin(range[1] < NOW ? 1001 : 10)]);
    show();
    expect(await screen.findByText(/raw values/i)).toBeTruthy();
    mocked.readPoints.mockClear();
    fireEvent.click(screen.getByTestId('catalog-aggregate'));
    fireEvent.click(screen.getByTestId(`catalog-compare-${24 * HOUR}`));
    expect(await screen.findByText(/15-second average/)).toBeTruthy();
    expect(mocked.readPoints).not.toHaveBeenCalled();
});

it('sets an interval the period has no use for aside until it fits again', async () => {
    mocked.readBins.mockResolvedValue([bin(10)]);
    show(({ set }) => set(gCatalogTarget, { database: 'MACHBASEDB', user: 'SYS', table: 'VIB', tags: ['a'], from: NOW - 24 * HOUR, to: NOW }));
    const pressed = (aInterval: number) => {
        fireEvent.click(screen.getByTestId('catalog-aggregate'));
        const sIsPressed = screen.getByTestId(`catalog-interval-${aInterval}`).getAttribute('aria-pressed');
        fireEvent.click(screen.getByTestId('catalog-aggregate'));
        return sIsPressed;
    };
    await screen.findByText('chart of a');
    fireEvent.click(screen.getByTestId('catalog-aggregate'));
    fireEvent.click(screen.getByTestId(`catalog-interval-${HOUR}`));
    expect(await screen.findByText(/1-hour average/)).toBeTruthy();

    fireEvent.click(screen.getByTestId('catalog-period-1h'));
    expect(await screen.findByText(/raw values/i)).toBeTruthy();
    expect([pressed(0), pressed(HOUR)]).toEqual(['true', 'false']);
    // another setting changed meanwhile does not take it away
    fireEvent.click(screen.getByTestId('catalog-aggregate'));
    fireEvent.click(screen.getByTestId('catalog-aggregate-max'));

    fireEvent.click(screen.getByTestId('catalog-period-24h'));
    fireEvent.click(screen.getByTestId('catalog-period-7d'));
    await waitFor(() => expect([pressed(0), pressed(HOUR)]).toEqual(['false', 'true']));
});

it('offers Analysis studio after the Tag Analyzer', async () => {
    show();
    await screen.findByText('chart of a, b, c');
    fireEvent.click(screen.getByTestId('catalog-open-in'));
    const sItems = within(screen.getByTestId('catalog-open-in-menu')).getAllByTestId(/^catalog-open-/);
    expect(sItems.map(({ dataset }) => dataset.testid)).toEqual([
        'catalog-open-taz',
        'catalog-open-studio',
        'catalog-open-wrk',
        'catalog-open-dsh',
        'catalog-open-edit',
    ]);
});

it('speaks of a range, not of a period, over a distance', async () => {
    mocked.readSchema.mockResolvedValue(DISTANCE);
    mocked.readExtent.mockResolvedValue({ rows: 120, range: [0, 500] });
    mocked.listTags.mockResolvedValue([{ name: 'a', rows: 30, range: [0, 500] }]);
    const { unmount } = show();
    expect(await screen.findByText('Last 1 row')).toBeTruthy();
    expect(screen.getByTestId('catalog-period-set').title).toBe('Set the range');
    expect(screen.getByRole('group', { name: 'Range' })).toBeTruthy();
    unmount();

    mocked.readLatestRows.mockResolvedValue({ columns: [], types: [], rows: [], ms: 1 });
    mocked.readPoints.mockResolvedValue([]);
    show();
    expect(await screen.findByText('No rows in this range.')).toBeTruthy();
    expect(screen.getByText('No values in this range.')).toBeTruthy();
});

it('tells of the table in full where the header has no room for it', async () => {
    mocked.readExtent.mockResolvedValue({ rows: 113_513, range: [NOW - 2 * HOUR, NOW] });
    show();
    const sFacts = await screen.findByText(/TAG table · 114K rows/);
    expect(sFacts.title.split('\n')).toEqual(['TAG table', '113,513 rows', expect.stringMatching(/\(2026-12-22 19:00:00\)$/)]);
});

it('names the buttons a narrow pane leaves only the icons of', async () => {
    show();
    await screen.findByText('chart of a, b, c');
    for (const aId of ['catalog-open-sql', 'catalog-open-in', 'catalog-aggregate', 'catalog-chart-toggle']) {
        const sButton = screen.getByTestId(aId);
        expect(sButton.title).toBe(sButton.textContent);
        expect(sButton.title).toBeTruthy();
    }
});

it('adds a condition only once it has a value', async () => {
    show();
    await screen.findByTestId('grid');
    fireEvent.click(screen.getByTestId('catalog-filter'));
    const sAdd = screen.getByTestId('row-filter-add') as HTMLButtonElement;
    expect(sAdd.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('row-filter-value'), { target: { value: ' ' } });
    expect(sAdd.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('row-filter-value'), { target: { value: 'a' } });
    expect(sAdd.disabled).toBe(false);
    fireEvent.click(sAdd);
    expect(screen.getByText('NAME contains a')).toBeTruthy();
    expect(sAdd.disabled).toBe(true);
});

it('shows the tags and period another screen asked for', async () => {
    show(({ set }) => set(gCatalogTarget, { database: 'MACHBASEDB', user: 'SYS', table: 'VIB', tags: ['d'], from: NOW - 5000, to: NOW }));
    expect(await screen.findByText('chart of d')).toBeTruthy();
    expect(mocked.readLatestRows).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['d'], range: [NOW - 5000, NOW] }), 200);
});

const expectStudio = (aSources: object[]) => {
    fireEvent.click(screen.getByTestId('catalog-open-studio'));
    expect(JSON.parse(screen.getByTestId('studio-request').textContent!)).toEqual(aSources);
    expect(mockOpen).toHaveBeenCalledWith('studio', { name: SCREEN_TITLES.studio, code: undefined, savedCode: false });
};

it('hands the picked tags and the selected value column to Analysis studio', async () => {
    mocked.readSchema.mockResolvedValue({ ...SCHEMA, columns: [...SCHEMA.columns, column('RPM', 'DOUBLE', '')] });
    const sTable = { database: TABLE.database, user: TABLE.user, table: TABLE.name };
    show(({ set }) => set(gCatalogTarget, { ...sTable, tags: ['d', 'a'] }));
    await screen.findByText('chart of d, a');
    fireEvent.click(screen.getByTestId('catalog-aggregate'));
    await act(async () => {
        fireEvent.click(screen.getByTestId('catalog-value-RPM'));
    });
    fireEvent.click(screen.getByTestId('catalog-open-in'));
    expectStudio(['d', 'a'].map((tag) => ({ ...sTable, tag, value: 'RPM' })));
});

it.each([
    ['LOG', catalog.LOG_AXIS, '_ARRIVAL_TIME'],
    ['TRANSACTION', undefined, 'STAMP'],
] as const)('hands a readable %s table with its time and numeric columns to Analysis studio', async (kind, axis, time) => {
    mocked.listCatalogTables.mockResolvedValue([{ ...TABLE, kind }]);
    mocked.readSchema.mockResolvedValue({
        columns: [column('STAMP', 'DATETIME', ''), column('SPEED', 'DOUBLE', '')],
        listed: [],
        indexes: [],
        axis,
    });
    show();
    await screen.findByTestId('grid');
    expectStudio([{ database: TABLE.database, user: TABLE.user, table: TABLE.name, time, value: 'SPEED' }]);
});

it('does not offer Analysis studio for a table without a numeric column, a TAG without a numeric column, or a KV table, and supports DECIMAL', async () => {
    mocked.listCatalogTables.mockResolvedValue([{ ...TABLE, kind: 'LOG' }]);
    mocked.readSchema.mockResolvedValue({ columns: [column('MSG', 'VARCHAR(80)', '')], listed: [], indexes: [], axis: catalog.LOG_AXIS });
    const sFirst = show();
    await screen.findByTestId('grid');
    expect(screen.queryByTestId('catalog-open-studio')).toBeNull();
    sFirst.unmount();

    // TAG table without any numeric column must not offer Analysis studio
    mocked.listCatalogTables.mockResolvedValue([TABLE]);
    mocked.readSchema.mockResolvedValue({ ...SCHEMA, columns: [column('NAME', 'VARCHAR(80)', 'tag name'), column('TIME', 'DATETIME', 'base time')] });
    const sTag = show();
    await screen.findByTestId('grid');
    expect(screen.queryByTestId('catalog-open-studio')).toBeNull();
    sTag.unmount();

    // KV table must not offer Analysis studio (matches AddSourceModal)
    mocked.listCatalogTables.mockResolvedValue([{ ...TABLE, kind: 'KV' }]);
    mocked.readSchema.mockResolvedValue({ columns: [column('STAMP', 'DATETIME', ''), column('SPEED', 'DOUBLE', '')], listed: [], indexes: [] });
    const sKv = show();
    await screen.findByTestId('grid');
    expect(screen.queryByTestId('catalog-open-studio')).toBeNull();
    sKv.unmount();

    // TRANSACTION table with only a DECIMAL column offers Analysis studio
    mocked.listCatalogTables.mockResolvedValue([{ ...TABLE, kind: 'TRANSACTION' }]);
    mocked.readSchema.mockResolvedValue({ columns: [column('STAMP', 'DATETIME', ''), column('PRICE', 'DECIMAL(18,4)', '')], listed: [], indexes: [] });
    show();
    await screen.findByTestId('grid');
    expectStudio([{ database: TABLE.database, user: TABLE.user, table: TABLE.name, time: 'STAMP', value: 'PRICE' }]);
});

it('keeps other tools available for distance tags without offering Analysis studio', async () => {
    mocked.readSchema.mockResolvedValue({ ...SCHEMA, axis: { kind: 'distance', column: 'KM' } });
    show();
    await screen.findByText('chart of a, b, c');
    fireEvent.click(screen.getByTestId('catalog-open-in'));
    expect(screen.getByTestId('catalog-open-taz')).toBeEnabled();
    expect(screen.queryByTestId('catalog-open-studio')).toBeNull();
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
    expect(screen.getByTestId('catalog-open-in')).toBeDisabled();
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

it('tells nothing of loads while none was recorded', async () => {
    (listImportJobs as jest.Mock).mockResolvedValue({ status: 'off' });
    show();
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
    await waitFor(() => expect(listImportJobs).toHaveBeenCalledWith({ table: expect.objectContaining({ table: 'VIB' }) }));
    expect(screen.queryByText(/load history/i)).toBeNull();
});

it('changes its words with the language, without reading the table again', async () => {
    show();
    expect(await screen.findByText('chart of a, b, c')).toBeTruthy();
    expect(screen.getByText('Latest 1 row')).toBeTruthy();
    jest.clearAllMocks();
    try {
        await act(async () => void (await i18n.changeLanguage('ko')));
        expect(screen.getByText('최근 1행')).toBeTruthy();
        expect(screen.getByTestId('catalog-period-1h').textContent).toBe('1시간');
        expect(screen.getByTestId('catalog-tab-tags').textContent).toBe('태그');
        expect(mocked.readLatestRows).not.toHaveBeenCalled();
        expect(mocked.readSchema).not.toHaveBeenCalled();
    } finally {
        await act(async () => void (await i18n.changeLanguage('en')));
    }
});

it('draws lines while the tables are first listed', async () => {
    let answer: (aTables: catalog.CatalogTable[]) => void = () => {};
    mocked.listCatalogTables.mockReturnValue(new Promise((aDone) => (answer = aDone)));
    show();
    expect(within(screen.getByTestId('screen-catalog')).getByRole('status')).toHaveAccessibleName('Loading');
    await act(async () => answer([]));
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull();
});

it('tells the last value itself over the chart, whatever the period, also of a tag with nothing in it', async () => {
    mocked.readBins.mockImplementation(async ({ tag }) => (tag === 'a' ? [bin(1001)] : []));
    show();
    expect(await screen.findByText(/15-second average/)).toBeTruthy();
    const heads = () => [...document.querySelectorAll('header li b')].map((aValue) => aValue.textContent);
    expect(heads()).toEqual(['2.09', '3.25', '3.25']);
    // looked for no further back than the last interval that has one
    expect(mocked.readLastValue).toHaveBeenCalledWith(expect.objectContaining({ tag: 'a', range: [NOW - HOUR, NOW] }));
});

it('tells the last value of a part picked by hand, and none of a tag that has none in it', async () => {
    mocked.readBins.mockImplementation(async ({ tag }) => (tag === 'a' ? [bin(1001)] : []));
    show(({ set }) => set(gCatalogTarget, { database: 'MACHBASEDB', user: 'SYS', table: 'VIB', tags: ['a', 'b'], from: NOW - HOUR, to: NOW - 1000 }));
    expect(await screen.findByText(/15-second average/)).toBeTruthy();
    expect([...document.querySelectorAll('header li b')].map((aValue) => aValue.textContent)).toEqual(['2.09', '–']);
    expect(mocked.readLatestValue).not.toHaveBeenCalled();
});

it('says in the language shown that the server did not answer', async () => {
    mocked.readSchema.mockRejectedValue(new StatementError());
    await act(() => i18n.changeLanguage('ko'));
    show();
    expect(await screen.findByText(/서버가 응답하지 않습니다/)).toBeTruthy();
    await act(() => i18n.changeLanguage('en'));
});
