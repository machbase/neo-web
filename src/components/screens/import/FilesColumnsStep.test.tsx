import { testFile } from './testFile';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { listCatalogTables, readSchema, type CatalogSchema, type CatalogTable } from '@/api/repository/catalog';
import { readStageBytes, readStageRows } from '@/api/repository/importData';
import { countStageRows, readStageHead } from '@/api/repository/stages';
import { E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import i18n from '@/i18n';
import type { FilterOp } from '../shared/rowFilter';
import { ColumnsStep } from './ColumnsStep';
import { FilesStep } from './FilesStep';
import { FileView } from './FileView';
import { addFiles, chooseStageFiles, getImport, resetImport, setReading, shownTime, useImport } from './importStore';
import type { RowsGridProps } from './RowsGrid';
import { stageSourceOf } from './source';

jest.mock('@/api/repository/catalog');
jest.mock('@/api/repository/importData');
jest.mock('@/api/repository/stages', () => ({
    ...jest.requireActual('@/api/repository/stages'),
    readStageHead: jest.fn(),
    countStageRows: jest.fn(),
}));
jest.mock('@/api/repository/currentDatabase', () => ({
    ensureCurrentDatabase: jest.fn(async () => {}),
    refreshDatabases: jest.fn(async () => {}),
    verifyDatabases: jest.fn(async () => {}),
    getCurrentDatabaseName: () => 'MACHBASEDB',
    isDatabaseWritable: () => true,
}));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: ({ text }: { text: string }) => <pre data-testid="sql">{text}</pre> }));
// Capture what goes to the virtual grid and chart without needing a viewport or canvas.
jest.mock('./RowsGrid', () => ({
    RowsGrid: ({ rows, 'data-testid': id }: RowsGridProps) => <pre data-testid={id}>{JSON.stringify(rows)}</pre>,
}));
jest.mock('./ResultChart', () => ({
    ResultChart: ({ data }: { data: { rows: string[][] } }) => <pre data-testid="chart">{JSON.stringify(data.rows)}</pre>,
}));

const TAG: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'SENSORS', id: '1', kind: 'TAG', readable: true };
const LOG: CatalogTable = { ...TAG, id: '2', name: 'EVENTS', kind: 'LOG', user: 'OPS' };
const SCHEMA: CatalogSchema = {
    columns: [
        { name: 'DEVICE', type: 'VARCHAR(10)', role: 'Tag name', flag: E_COLUMN_FLAG.TAGNAME, numeric: false, meta: false },
        { name: 'TIME', type: 'DATETIME', role: 'Base time', flag: E_COLUMN_FLAG.BASETIME, numeric: false, meta: false },
        { name: 'VALUE', type: 'DOUBLE', role: 'Summarized', flag: E_COLUMN_FLAG.SUMMARIZED, numeric: true, meta: false },
        { name: 'SITE', type: 'VARCHAR(4)', role: '', flag: 0, numeric: false, meta: false },
        { name: 'COUNT', type: 'LONG', role: '', flag: 0, numeric: true, meta: false },
    ],
    tag: 'DEVICE',
    axis: { kind: 'time', column: 'TIME' },
    indexes: [],
    listed: [],
};
const CSV = 'time,value\n12/21/2026 10:00:00,5\n';
const CUSTOM = { timeFormat: 'custom', customTimePattern: 'MM/DD/YYYY HH:mm:ss', timeZone: 'UTC' } as const;
const savedTime = () => shownTime(String(BigInt(Date.UTC(2026, 11, 21, 10)) * 1000000n)).text;

beforeEach(() => {
    resetImport();
    jest.mocked(listCatalogTables).mockResolvedValue([TAG, LOG]);
    jest.mocked(readSchema).mockImplementation(async (aTable) =>
        aTable.kind === 'TAG' ? SCHEMA : { columns: SCHEMA.columns.slice(3), indexes: [], listed: [] },
    );
});

const Steps = () => {
    const state = useImport();
    if (state.viewing) return <FileView state={state} />;
    if (state.step === 1) return <ColumnsStep state={state} />;
    return <FilesStep state={state} onChoose={jest.fn()} onStage={jest.fn()} />;
};
const start = async (...aFiles: File[]) => {
    await addFiles(aFiles);
    render(<Steps />);
};
const byId = (aId: string) => screen.getByTestId(`import-${aId}`);
const click = (aId: string) => fireEvent.click(byId(aId));
const change = (aId: string, value: string) => fireEvent.change(byId(aId), { target: { value } });
const pick = async (aId: string, name: string | RegExp) => {
    click(aId);
    const option = await screen.findByRole('option', { name });
    await act(async () => {
        fireEvent.click(option);
    });
};
const ready = () => waitFor(() => expect(byId('next')).toBeEnabled());
const columns = async () => {
    click('next');
    await waitFor(() => expect(byId('table-pick')).toBeEnabled());
};
const rowOf = (aId: string) => byId(aId).closest('tr')!;
const saved = (aId: string) => rowOf(aId).lastElementChild!;
const rows = (aId: string) => JSON.parse(screen.getByTestId(aId).textContent!);
const filterBy = async (op: FilterOp, value = '') => {
    fireEvent.click(screen.getByTestId('row-filter-op'));
    fireEvent.click(await screen.findByRole('option', { name: i18n.t(`workspace.shared.filter.${op}.label`) }));
    if (op !== 'nul') fireEvent.change(screen.getByTestId('row-filter-value'), { target: { value } });
    return rows('import-view-grid');
};

it('keeps a custom separator editable across empty and preset characters, then switches back to a detected preset', async () => {
    await start(testFile('data.csv', 'a||b\n1||2\n'));
    const detected = byId('separator').textContent!;
    expect(detected).toContain('(detected)');
    await pick('separator', i18n.t('workspace.import.separator.custom.label'));
    expect(byId('separator-custom')).toHaveValue(getImport().options.separator);
    change('separator-custom', '');
    expect(byId('separator-custom')).toHaveAttribute('aria-invalid', 'true');
    expect(byId('next')).toBeDisabled();
    expect(byId('message')).toHaveTextContent(i18n.t('workspace.import.separator.empty.error'));
    change('separator-custom', '|');
    change('separator-custom', '||');
    await ready();
    expect(rows('import-preview')).toEqual([['1', '2']]);
    expect(byId('separator-custom')).toHaveValue('||');
    await pick('separator', detected);
    await ready();
    expect(screen.queryByTestId('import-separator-custom')).toBeNull();
    expect(getImport().options.separator).toBe(getImport().detected.separator);
});

it('marks a double quote as an unsupported separator without changing the preview', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    await pick('separator', i18n.t('workspace.import.separator.custom.label'));
    change('separator-custom', '"');
    expect(byId('separator-custom')).toHaveAttribute('aria-invalid', 'true');
    expect(byId('message')).toHaveTextContent(i18n.t('workspace.import.separator.unsupported.error'));
    expect(byId('next')).toBeDisabled();
    expect(rows('import-preview')).toEqual([['1', '2']]);
});

it('resets separator editing and advanced options only when all stage files are replaced', async () => {
    const first = stageSourceOf({ stage: 'SYS.PLC', path: 'one/data.csv', modified: 1, size: 8 });
    const second = { ...first, path: 'two/data.csv' };
    jest.mocked(readStageBytes).mockImplementation(async function* ({ path }) {
        const data = new TextEncoder().encode(path === first.path ? 'a,b\n1,2\n' : 'a,b\n3,4\n');
        yield { data, end: data.length, size: data.length };
    });
    await chooseStageFiles([first]);
    render(<Steps />);
    await pick('separator', i18n.t('workspace.import.separator.custom.label'));
    click('advanced-toggle');
    await act(() => chooseStageFiles([first]));
    expect(byId('separator-custom')).toHaveValue(',');
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    await act(() => chooseStageFiles([second]));
    expect(rows('import-preview')).toEqual([['3', '4']]);
    expect(screen.queryByTestId('import-separator-custom')).toBeNull();
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'false');
});

it('uses the browser zone for LOCAL with a custom pattern and omits LOCAL from the menu', async () => {
    await start(testFile('data.csv', CSV));
    act(() => setReading({ ...CUSTOM, timeZone: 'LOCAL' }));
    expect(getImport().options.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    expect(getImport().columns[0].type).toBe('DATETIME');
    expect(byId('next')).toBeEnabled();
    expect(byId('time-zone')).not.toHaveTextContent('LOCAL');
    click('time-zone');
    change('time-zone-search', 'LOCAL');
    expect(screen.queryByRole('option', { name: 'LOCAL' })).toBeNull();
});

it('keeps the zone visible during search and validates the custom pattern before going on', async () => {
    await start(testFile('data.csv', CSV));
    act(() => setReading({ timeZone: 'Asia/Seoul' }));
    await pick('time-format', i18n.t('workspace.import.time-format.custom.label'));
    expect(byId('time-pattern')).toHaveAttribute('placeholder', CUSTOM.customTimePattern);
    expect(byId('next')).toBeDisabled();
    change('time-pattern', 'HH:mm');
    expect(byId('time-pattern')).toHaveAttribute('aria-invalid', 'true');
    expect(byId('message')).toHaveTextContent(i18n.t('workspace.import.time-pattern.invalid.error'));
    click('time-zone');
    change('time-zone-search', 'new_york');
    expect(byId('time-zone')).toHaveTextContent('Asia/Seoul');
    fireEvent.click(screen.getByRole('option', { name: /New_York/ }));
    expect(getImport().options.timeZone).toBe('America/New_York');
    change('time-pattern', CUSTOM.customTimePattern);
    expect(byId('time-pattern')).toHaveAttribute('aria-invalid', 'false');
    expect(byId('next')).toBeEnabled();
    expect(getImport().columns[0].type).toBe('DATETIME');
    await pick('time-format', 'Unix seconds');
    expect(screen.queryByTestId('import-time-pattern')).toBeNull();
    expect(screen.queryByTestId('import-time-zone')).toBeNull();
});

it('starts collapsed and skips TSV preamble lines, retaining NULL tokens when closed and reopened', async () => {
    const file = testFile('data.TSV', '# notes\ncode\tvalue\nA\tNA\nB\t3\n');
    await start(file);
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('import-null-values')).toBeNull();
    click('advanced-toggle');
    expect(screen.queryByTestId('import-flatten-json')).toBeNull();
    change('skip-rows', '000012');
    expect(getImport().options.skipRows).toBe(12);
    expect(byId('skip-rows')).toHaveValue('000012');
    for (const input of ['-3', '1.2', '100000', '1a23']) {
        change('skip-rows', input);
        expect(byId('skip-rows')).toHaveValue(input);
        expect(byId('skip-rows')).toHaveAttribute('aria-invalid', 'true');
        expect(byId('message')).toHaveTextContent(i18n.t('workspace.import.skip-rows.invalid.error'));
        expect(byId('next')).toBeDisabled();
    }
    change('skip-rows', '1');
    await ready();
    expect(byId('skip-rows')).toHaveAttribute('aria-invalid', 'false');
    await pick('separator', /^Tab/);
    await ready();
    change('null-values', 'NULL, NA');
    click('advanced-toggle');
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'false');
    click('advanced-toggle');
    expect(byId('null-values')).toHaveValue('NULL, NA');
    expect(getImport().columns[1]).toMatchObject({ name: 'value', type: 'LONG', sample: '3' });
    expect(rows('import-preview')).toEqual([
        ['A', 'NA'],
        ['B', '3'],
    ]);
    expect(await file.text()).toBe('# notes\ncode\tvalue\nA\tNA\nB\t3\n');
});

it('keeps the skip count editable when cleared after returning from the columns step', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n3,4\n5,6\n'));
    click('advanced-toggle');
    change('skip-rows', '1');
    await ready();
    await columns();
    click('back');
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('skip-rows')).toHaveValue('1');
    byId('skip-rows').focus();
    change('skip-rows', '');
    await ready();
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('skip-rows')).toHaveFocus();
    expect(byId('skip-rows')).toHaveValue('');
    change('skip-rows', '2');
    await ready();
    expect(getImport().options.skipRows).toBe(2);
    expect(rows('import-preview')).toEqual([['5', '6']]);
});

it('keeps advanced options open until manually closed after clearing an invalid skip count from the viewer', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    click('advanced-toggle');
    change('skip-rows', '100000');
    click('view');
    click('view-back');
    expect(byId('skip-rows')).toHaveValue('100000');
    change('skip-rows', '');
    await ready();
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('skip-rows')).toHaveValue('');
    expect(getImport().options.skipRows).toBe(0);
    click('advanced-toggle');
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('import-skip-rows')).toBeNull();
});

it('reopens advanced options for an external skip count and stays open when it is set to zero', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n3,4\n'));
    click('advanced-toggle');
    click('advanced-toggle');
    act(() => setReading({ skipRows: 1 }));
    await ready();
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('skip-rows')).toHaveValue('1');
    change('skip-rows', '0');
    await ready();
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('skip-rows')).toHaveValue('0');
});

it.each(['-2', '100000'])('keeps an invalid skip count of %s visible after returning from the file viewer', async (input) => {
    await start(testFile('data.csv', 'a,b\n1,2\n3,4\n'));
    click('advanced-toggle');
    change('skip-rows', input);
    expect(byId('next')).toBeDisabled();
    click('view');
    click('view-back');
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('skip-rows')).toHaveValue(input);
    expect(byId('skip-rows')).toHaveAttribute('aria-invalid', 'true');
    expect(byId('next')).toBeDisabled();
    change('skip-rows', '1');
    await ready();
    expect(byId('skip-rows')).toHaveValue('1');
    expect(byId('skip-rows')).toHaveAttribute('aria-invalid', 'false');
    expect(rows('import-preview')).toEqual([['3', '4']]);
});

it('hides reading progress while an invalid skip count pauses a reread and resumes when corrected', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n3,4\n'));
    click('advanced-toggle');
    change('skip-rows', '1');
    await ready();
    expect(rows('import-preview')).toEqual([['3', '4']]);
    change('skip-rows', '-2');
    expect(byId('message')).toHaveTextContent(i18n.t('workspace.import.skip-rows.invalid.error'));
    expect(byId('next')).toBeDisabled();
    expect(rowOf('file-remove')).not.toHaveTextContent(i18n.t('workspace.import.file.reading.label', { percent: 0 }));
    expect(rowOf('file-remove')).toHaveTextContent('–');
    change('skip-rows', '0');
    await ready();
    expect(rowOf('file-remove')).toHaveTextContent(i18n.t('workspace.import.file.ready.label'));
    expect(rows('import-preview')).toEqual([
        ['1', '2'],
        ['3', '4'],
    ]);
});

it('treats a blank skip count as zero and follows external changes', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n3,4\n'));
    click('advanced-toggle');
    change('skip-rows', '');
    await ready();
    expect(byId('skip-rows')).toHaveValue('');
    expect(getImport().options.skipRows).toBe(0);
    act(() => setReading({ skipRows: 1 }));
    await ready();
    expect(byId('skip-rows')).toHaveValue('1');
    expect(rows('import-preview')).toEqual([['3', '4']]);
});

it('replaces a non-digit skip count when an external change sets its numeric equivalent', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n3,4\n'));
    click('advanced-toggle');
    change('skip-rows', '1e0');
    expect(byId('skip-rows')).toHaveValue('1e0');
    expect(byId('skip-rows')).toHaveAttribute('aria-invalid', 'true');
    act(() => setReading({ skipRows: 1 }));
    await ready();
    expect(byId('skip-rows')).toHaveValue('1');
    expect(byId('skip-rows')).toHaveAttribute('aria-invalid', 'false');
    expect(rows('import-preview')).toEqual([['3', '4']]);
});

it('keeps both CSV and JSON controls when removing the first CSV leaves JSON first', async () => {
    await start(testFile('part1.CSV', 'a,b\n1,2\n'), testFile('part2.JSONL', '{"a":3,"b":4}\n'), testFile('part3.csv', 'a,b\n5,6\n'));
    click('advanced-toggle');
    expect(byId('flatten-json')).toBeEnabled();
    expect(byId('skip-rows')).toBeEnabled();
    fireEvent.click(screen.getAllByTestId('import-file-remove')[0]);
    await ready();
    expect(rows('import-preview')).toEqual([['3', '4']]);
    expect(byId('separator')).toBeEnabled();
    expect(byId('first-row')).toBeEnabled();
    expect(byId('skip-rows')).toBeEnabled();
    expect(byId('flatten-json')).toBeEnabled();
});

it.each(['json', 'JSONL'])('offers flattening for %s, reads nested values in the viewer and reopens active options', async (extension) => {
    await start(testFile(`line.${extension}`, '{"sensor":{"id":"007"}}\n'));
    click('advanced-toggle');
    expect(screen.queryByTestId('import-skip-rows')).toBeNull();
    expect(screen.queryByTestId('import-separator')).toBeNull();
    expect(byId('null-values')).toBeEnabled();
    click('flatten-json');
    await ready();
    expect(getImport().columns[0].name).toBe('sensor.id');
    click('view');
    expect(await screen.findByTestId('import-view-grid')).toHaveTextContent('007');
    click('view-back');
    expect(byId('advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(byId('flatten-json')).toBeChecked();
});

it('restores custom separators and active options, applying the same skip count in the viewer', async () => {
    await addFiles([testFile('log.csv', '# notes\na::b\n1::2\n')]);
    setReading({ separator: '::', skipRows: 1 });
    await waitFor(() => expect(getImport().files[0].status).toBe('ready'));
    render(<Steps />);
    expect(byId('separator-custom')).toHaveValue('::');
    expect(byId('skip-rows')).toHaveValue('1');
    change('separator-custom', ';');
    await ready();
    expect(byId('separator-custom')).toHaveValue(';');
    change('separator-custom', '::');
    await ready();
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual([['1', '2']]);
});

it('shows custom times in the chosen zone and excludes configured NULL tokens from both charts and statistics', async () => {
    await addFiles([testFile('data.csv', 'time,value,label\n12/21/2026 10:00:00,5,A\n12/22/2026 10:00:00,-999,NA\n')]);
    setReading({ ...CUSTOM, timeZone: 'Asia/Seoul', nullValuesText: 'NA, -999, 12/22/2026 10:00:00' });
    render(<Steps />);
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')[0]).toEqual(['2026-12-21 10:00:00', '5', 'A']);
    expect(rows('import-view-grid')[1].slice(1)).toEqual(['-999', 'NA']);
    expect(screen.getByText(/Asia\/Seoul/)).toBeInTheDocument();
    click('view-chart');
    expect(rows('chart')).toEqual([
        ['2026-12-21 10:00:00', '5', 'A'],
        ['', '', ''],
    ]);
    click('view-statistics');
    const stats = within(screen.getByTestId('column-stats')).getAllByRole('row').slice(1);
    expect(stats.map((aRow) => aRow.children[1].textContent)).toEqual(['1', '1', '1']);
    expect(stats[1].children[4]).toHaveTextContent('5');
    fireEvent.click(within(stats[1].children[1] as HTMLElement).getByRole('button'));
    click('view-table');
    expect(rows('import-view-grid')).toEqual([['12/22/2026 10:00:00', '-999', 'NA']]);
    click('view-back');
    expect(byId('null-values')).toHaveValue('NA, -999, 12/22/2026 10:00:00');
});

const measures = Array.from({ length: 9 }, (_, i) => [String(i + 1), '1']);
const viewMeasures = async (withNull = false) => {
    const data = [...measures, ['bad', '1'], ...(withNull ? [['N/A', '1']] : [])];
    await start(testFile('measure.csv', `a,b\n${data.map((row) => row.join(',')).join('\n')}\n`));
    if (withNull) act(() => setReading({ nullValuesText: 'N/A' }));
    expect(getImport().columns[0].type).toBe('LONG');
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual(data);
};

it.each([
    { op: 'has', expected: [['bad', '1']] },
    { op: 'eq', expected: [['bad', '1']] },
    { op: 'ne', expected: measures },
    { op: 'ge', expected: [['bad', '1']] },
    { op: 'le', expected: [...measures, ['bad', '1']] },
    { op: 'nul', expected: [] },
] as const)('filters invalid numeric text as text with $op', async ({ op, expected }) => {
    await viewMeasures();
    click('view-filter');
    expect(await filterBy(op, 'bad')).toEqual(expected);
});

it('distinguishes a configured NULL from invalid numeric text while excluding both from numeric statistics', async () => {
    await viewMeasures(true);
    click('view-chart');
    expect(rows('chart')).toEqual([...measures, ['', '1'], ['', '1']]);
    click('view-statistics');
    const column = within(screen.getByTestId('column-stats')).getAllByRole('row')[1];
    const cells = within(column).getAllByRole('cell');
    expect(cells.slice(3, 6).map((cell) => cell.textContent)).toEqual(['1', '5', '9']);
    click('view-table');
    click('view-filter');
    expect(await filterBy('has', 'N/A')).toEqual([['N/A', '1']]);
    expect(await filterBy('nul')).toEqual([['N/A', '1']]);
    expect(await filterBy('eq', 'bad')).toEqual([['bad', '1']]);
});

it('excludes a numeric NULL inside the clicked histogram range from the filtered rows', async () => {
    await start(testFile('values.csv', 'value\n1\n2\n25\n'));
    act(() => setReading({ nullValuesText: '2' }));
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual([['1'], ['2'], ['25']]);
    click('view-statistics');
    fireEvent.click(within(screen.getByTestId('column-stats')).getByRole('button', { name: /1 to 3 / }));
    click('view-table');
    expect(rows('import-view-grid')).toEqual([['1']]);
});

it('counts the rows read by the viewer when an invalid CSV skip count pauses scanning a new JSONL file', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    await ready();
    click('advanced-toggle');
    change('skip-rows', '100000');
    await act(() => addFiles([testFile('extra.jsonl', '{"a":9,"b":8}\n')]));
    expect(getImport().files[1]).toMatchObject({ status: 'reading', rows: 0 });
    click('view');
    await pick('view-file', 'extra.jsonl');
    await waitFor(() => expect(rows('import-view-grid')).toEqual([['9', '8']]));
    expect(byId('view-load')).toBeDisabled();
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/\b1 row\b/);
    expect(within(screen.getByRole('banner')).getByText(/^1 row\b/)).toBeInTheDocument();
    expect(getImport().files[1]).toMatchObject({ status: 'reading', rows: 0 });
});

it('keeps the full row count in the viewer header when the grid reaches its limit', async () => {
    await start(testFile('large.csv', `a,b\n${'1,2\n'.repeat(10_001)}`));
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toHaveLength(10_000);
    expect(screen.getByRole('banner')).toHaveTextContent('10,001 rows');
    expect(screen.getByRole('contentinfo')).toHaveTextContent('First 10,000 rows');
});

it('shows First 10,000 rows in both header and footer for an unread file exceeding the viewer limit', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    await ready();
    click('advanced-toggle');
    change('skip-rows', '100000');
    await act(() => addFiles([testFile('huge.jsonl', '{"a":1,"b":2}\n'.repeat(10_001))]));
    expect(getImport().files[1]).toMatchObject({ status: 'reading', rows: 0 });
    click('view');
    await pick('view-file', 'huge.jsonl');
    await waitFor(() => expect(rows('import-view-grid')).toHaveLength(10_000));
    expect(byId('view-load')).toBeDisabled();
    expect(screen.getByRole('banner')).toHaveTextContent('First 10,000 rows');
    expect(screen.getByRole('contentinfo')).toHaveTextContent('First 10,000 rows');
});

it('detects the encoding of a paused unread EUC-KR JSONL file inside the viewer', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    await ready();
    click('advanced-toggle');
    change('skip-rows', '100000');
    const sEucKr = testFile(
        'kr.jsonl',
        new Uint8Array([...new TextEncoder().encode('{"a":9,"b":"'), 0xb0, 0xa1, ...new TextEncoder().encode('"}\n')]),
    );
    await act(() => addFiles([sEucKr]));
    expect(getImport().files[1]).toMatchObject({ status: 'reading', rows: 0 });
    click('view');
    await pick('view-file', 'kr.jsonl');
    await waitFor(() => expect(rows('import-view-grid')).toEqual([['9', '가']]));
    expect(byId('view-load')).toBeDisabled();
});

it('keeps the viewer button enabled when re-selecting UTF-8 while skip rows is invalid', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    await ready();
    click('advanced-toggle');
    change('skip-rows', '100000');
    const sEucKr = testFile(
        'kr.jsonl',
        new Uint8Array([...new TextEncoder().encode('{"a":9,"b":"'), 0xb0, 0xa1, ...new TextEncoder().encode('"}\n')]),
    );
    await act(() => addFiles([sEucKr]));
    await pick('encoding', 'UTF-8');
    expect(byId('view')).toBeEnabled();
    click('view');
    await pick('view-file', 'kr.jsonl');
    await waitFor(() => expect(rows('import-view-grid')).toEqual([['9', '\ufffd\ufffd']]));
});

it('recovers EUC-KR in a paused unread JSONL even when the first 256 KiB has coincidental UTF-8 bytes', async () => {
    await start(testFile('data.csv', 'a,b\n1,2\n'));
    await ready();
    click('advanced-toggle');
    change('skip-rows', '100000');
    const sHead = '{"a":1,"b":"\xc4\xab"}\n'; // 카 (C4 AB) is valid UTF-8 ī
    const sPad = '{"a":2,"b":"012345678901234567890123456789"}\n'.repeat(6_000); // > 256 KiB of pure ASCII
    const sTail = '{"a":3,"b":"\xb0\xa1"}\n'; // 가 (B0 A1) is past 256 KiB
    const sJsonl = testFile('mixed.jsonl', Buffer.from(sHead + sPad + sTail, 'latin1'));
    await act(() => addFiles([sJsonl]));
    click('view');
    await pick('view-file', 'mixed.jsonl');
    await waitFor(() => {
        const sGrid = rows('import-view-grid');
        expect(sGrid[0]).toEqual(['1', '카']);
        expect(sGrid[sGrid.length - 1]).toEqual(['3', '가']);
    });
});

it('rereads the same file when only the number of skipped rows changes', async () => {
    await addFiles([testFile('counts.csv', 'counts\n1\n2\n')]);
    const state = getImport();
    const { rerender } = render(<FileView state={state} />);
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual([['1'], ['2']]);
    rerender(<FileView state={{ ...state, options: { ...state.options, skipRows: 1 } }} />);
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual([['2']]);
});

it('keeps the stage CSV in memory while typing a custom time pattern in the viewer', async () => {
    const data = new TextEncoder().encode('time,value\n2026-12-21,1\n');
    const file = stageSourceOf({ stage: 'SYS.PLC', path: 'data.csv', modified: 1, size: data.length });
    const read = jest.mocked(readStageBytes).mockImplementation(async function* () {
        yield { data, end: data.length, size: data.length };
    });
    await chooseStageFiles([file]);
    render(<Steps />);
    read.mockClear();
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(read).toHaveBeenCalledTimes(1);
    await pick('view-time-format', i18n.t('workspace.import.time-format.custom.label'));
    await screen.findByTestId('import-view-grid');
    read.mockClear();
    const pattern = 'YYYY-MM-DD';
    for (let i = 1; i <= pattern.length; i++) change('view-time-pattern', pattern.slice(0, i));
    await screen.findByTestId('import-view-grid');
    expect(read).not.toHaveBeenCalled();
    expect(byId('view-time-pattern')).toHaveValue(pattern);
    expect(byId('view-load')).toBeEnabled();
    act(() => setReading({ nullValuesText: '1' }));
    click('view-chart');
    expect(rows('chart')[0][1]).toBe('');
    expect(read).not.toHaveBeenCalled();
});

it('keeps JSON field names containing a null character intact in the viewer', async () => {
    await start(testFile('keys.jsonl', '{"a\\u0000b":"one","a":"two","b":"three"}\n'));
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual([['one', 'two', 'three']]);
});

it('prevents an invalid custom format from bypassing the reading check in the viewer', async () => {
    await start(testFile('data.csv', 'time,value\n2026-12-21,1\n'));
    click('view');
    await screen.findByTestId('import-view-grid');
    await pick('view-time-format', i18n.t('workspace.import.time-format.custom.label'));
    await screen.findByTestId('import-view-grid');
    expect(byId('view-load')).toBeDisabled();
    change('view-time-pattern', 'HH:mm');
    expect(byId('view-time-pattern')).toHaveAttribute('aria-invalid', 'true');
    expect(byId('view-load')).toBeDisabled();
    change('view-time-pattern', 'YYYY-MM-DD');
    await screen.findByTestId('import-view-grid');
    expect(byId('view-time-pattern')).toHaveAttribute('aria-invalid', 'false');
    expect(byId('view-load')).toBeEnabled();
    change('view-time-pattern', '');
    click('view-back');
    expect(byId('next')).toBeDisabled();
});

it('uses the typed clock of a Parquet column in the preview even when a different format was selected', async () => {
    await addFiles([testFile('data.csv', 'time,value\n2026-12-21 10:00:00,5\n')]);
    const state = getImport();
    const fields = [
        { name: 'time', type: 'TIMESTAMP WITHOUT TIME ZONE' },
        { name: 'value', type: 'int64' },
    ];
    const file = { name: 'data.parquet', stage: 'SYS.PLC', path: 'b/data.parquet', size: 100, lastModified: 1 };
    const typed = { ...state, files: [{ ...state.files[0], file, fields }], options: { ...state.options, ...CUSTOM } };
    render(<FilesStep state={typed} onChoose={jest.fn()} onStage={jest.fn()} />);
    expect(rows('import-preview')).toEqual([[savedTime(), '5']]);
    expect(screen.queryByTestId('import-advanced-toggle')).toBeNull();
});

it('keeps whitespace-only Parquet text separate from empty cells in the viewer', async () => {
    const file = stageSourceOf({ stage: 'SYS.PLC', path: 'data.parquet', modified: 1, size: 100 });
    const data = [['   '], ['']];
    jest.mocked(readStageHead).mockResolvedValue({ ok: true, data: { columns: [{ name: 'site', type: 'string' }], rows: data } });
    jest.mocked(countStageRows).mockResolvedValue({ ok: true, data: data.length });
    jest.mocked(readStageRows).mockImplementation(async function* () {
        yield data;
    });
    await chooseStageFiles([file]);
    render(<Steps />);
    click('view');
    await screen.findByTestId('import-view-grid');
    expect(rows('import-view-grid')).toEqual(data);
    click('view-chart');
    expect(rows('chart')).toEqual(data);
    click('view-table');
    click('view-filter');
    expect(await filterBy('nul')).toEqual([['']]);
});

it.each(['existing', 'new'])('preserves a whitespace-only Parquet value in the saved preview for the %s table', async (mode) => {
    const file = stageSourceOf({ stage: 'SYS.PLC', path: 'data.parquet', modified: 1, size: 100 });
    const spaces = '   ';
    jest.mocked(readStageHead).mockResolvedValue({ ok: true, data: { columns: [{ name: 'site', type: 'string' }], rows: [[spaces]] } });
    jest.mocked(countStageRows).mockResolvedValue({ ok: true, data: 1 });
    jest.mocked(readStageRows).mockImplementation(async function* () {
        yield [[spaces]];
    });
    await chooseStageFiles([file]);
    render(<Steps />);
    await columns();
    if (mode === 'existing') {
        await pick('table-pick', /EVENTS/);
        await screen.findByTestId('import-mapping');
    } else {
        click('table-new');
        await pick('new-kind', 'LOG');
    }
    const cell = saved(mode === 'existing' ? 'map-site' : 'new-column-site');
    expect(cell.textContent).toBe(spaces);
    expect(cell.firstElementChild).toHaveAttribute('title', spaces);
    if (mode === 'new') {
        change('new-size-site', '2');
        expect(saved('new-column-site')).toHaveTextContent('Longer than 2 bytes');
    }
});

it('keeps the selected table visible while searching by owner and supports removable constants in a LOG table', async () => {
    await start(testFile('counts.csv', 'count\n3\n'));
    click('next');
    expect(byId('table-pick')).toBeDisabled();
    expect(byId('table-pick')).toHaveTextContent('Reading the tables…');
    await waitFor(() => expect(byId('table-pick')).toBeEnabled());
    expect(byId('table-pick')).toHaveTextContent('Choose a table');
    await pick('table-pick', /SENSORS/);
    await screen.findByTestId('import-mapping');
    click('table-pick');
    change('table-pick-search', 'OPS');
    expect(byId('table-pick')).toHaveTextContent('SENSORS (TAG)');
    const events = screen.getByRole('option', { name: /EVENTS/ });
    expect(within(events).getByText('EVENTS (LOG)')).toBeInTheDocument();
    expect(within(events).getByText('MACHBASEDB.OPS')).toBeInTheDocument();
    fireEvent.click(events);
    await screen.findByTestId('import-mapping');
    expect(getImport().table).toEqual(LOG);
    expect(byId('table-pick')).toHaveTextContent('OPS.EVENTS (LOG)');
    expect(screen.queryByTestId('import-existing-tag-mode-fixed')).toBeNull();
    expect(byId('add-fixed')).toHaveTextContent(i18n.t('workspace.import.fixed-value.add.label'));
    await pick('add-fixed', 'SITE');
    expect(screen.queryByTestId('import-add-fixed')).toBeNull();
    change('fixed-value-SITE', 'Tokyo');
    expect(saved('fixed-value-SITE')).toHaveTextContent('Longer than 4 bytes');
    expect(byId('next')).toBeDisabled();
    change('fixed-value-SITE', 'West');
    expect(saved('fixed-value-SITE')).toHaveTextContent('West');
    expect(byId('next')).toBeEnabled();
    click('fixed-remove-SITE');
    expect(screen.queryByTestId('import-fixed-value-SITE')).toBeNull();
    expect(byId('add-fixed')).toBeEnabled();
    expect(getImport().mapping).toEqual(['COUNT']);
});

it('rereads the same table after a schema error and leaves a loaded schema alone', async () => {
    await start(testFile('counts.csv', 'count\n3\n'));
    await columns();
    const read = jest.mocked(readSchema).mockClear().mockRejectedValueOnce(new Error('timeout'));
    await pick('table-pick', /EVENTS/);
    expect(getImport().table).toEqual(LOG);
    expect(getImport().schema).toBeUndefined();
    expect(byId('columns-retry')).toBeEnabled();
    await pick('table-pick', /EVENTS/);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(LOG);
    expect(byId('mapping')).toBeInTheDocument();
    await pick('table-pick', /EVENTS/);
    expect(read).toHaveBeenCalledTimes(2);
});

it('allows choosing a recreated table when only its id changed', async () => {
    await addFiles([testFile('counts.csv', 'count\n3\n')]);
    const recreated = { ...LOG, id: '3' };
    render(<ColumnsStep state={{ ...getImport(), step: 1, table: LOG, tables: { status: 'ok', list: [recreated] } }} />);
    expect(byId('table-pick')).toHaveTextContent(i18n.t('workspace.import.table.pick.placeholder'));
    await pick('table-pick', /EVENTS/);
    expect(getImport().table).toEqual(recreated);
});

it('switches the actual TAG column between file, fixed and filename sources and keeps unrelated constants', async () => {
    const text = 'device,time,value\nD1,12/21/2026 10:00:00,5\n';
    await start(testFile('pump.1.CSV', text), testFile('pump.3.csv', text));
    act(() => setReading({ ...CUSTOM, nullValuesText: 'NA' }));
    await columns();
    await pick('table-pick', /SENSORS/);
    await ready();
    expect(saved('map-time')).toHaveTextContent(savedTime());
    expect(saved('map-device')).toHaveTextContent('D1');
    expect(byId('existing-tag-mode-column')).toHaveAttribute('aria-pressed', 'true');
    click('existing-tag-mode-fixed');
    expect(saved('map-device')).toHaveTextContent('–');
    expect(screen.queryByTestId('import-fixed-value-DEVICE')).toBeNull();
    change('existing-tag-name', 'NA');
    expect(saved('existing-tag-name')).toHaveTextContent('Empty, but it is the tag name');
    expect(byId('next')).toBeDisabled();
    change('existing-tag-name', 'Pump');
    expect(saved('existing-tag-name')).toHaveTextContent('Pump');
    await pick('add-fixed', 'SITE');
    click('fixed-remove-SITE');
    expect(byId('add-fixed')).toHaveTextContent(i18n.t('workspace.import.fixed-value.add.label'));
    await pick('add-fixed', 'SITE');
    change('fixed-value-SITE', 'NA');
    expect(saved('fixed-value-SITE')).toHaveTextContent('NULL');
    click('existing-tag-mode-filename');
    expect(screen.queryByTestId('import-existing-tag-name')).toBeNull();
    const fileRow = within(byId('mapping')).getByText('DEVICE').closest('tr')!;
    expect(fileRow).toHaveTextContent('pump.1');
    expect(fileRow).toHaveTextContent('+1');
    expect(fileRow.lastElementChild).toHaveTextContent(/^pump\.1$/);
    expect(getImport().fixedValues).toEqual({ SITE: 'NA' });
    expect(byId('next')).toBeEnabled();
    click('add-fixed');
    expect(screen.getAllByRole('option').map((aOption) => aOption.textContent)).toEqual(['COUNT']);
    fireEvent.click(screen.getByRole('option', { name: 'COUNT' }));
    change('fixed-value-COUNT', '03.0');
    expect(saved('fixed-value-COUNT')).toHaveTextContent(/^3$/);
    click('existing-tag-mode-column');
    expect(byId('next')).toBeDisabled();
    await pick('map-device', /DEVICE/);
    expect(byId('next')).toBeEnabled();
    expect(getImport().fixedValues).toEqual({ SITE: 'NA', COUNT: '03.0' });
    click('reset');
    expect(getImport().fixedValues).toEqual({});
    expect(saved('map-device')).toHaveTextContent('D1');
});

it('previews custom dates supplied by fixed values and checks required and optional NULL file values', async () => {
    await start(testFile('line.csv', 'device,value,site\nD1,NA,NA\n'));
    act(() => setReading({ ...CUSTOM, nullValuesText: 'NA' }));
    await columns();
    await pick('table-pick', /SENSORS/);
    await screen.findByTestId('import-mapping');
    expect(saved('map-value')).toHaveTextContent('Empty, but it is the summarized value');
    expect(saved('map-site')).toHaveTextContent('NULL');
    await pick('add-fixed', /^TIME/);
    expect(saved('fixed-value-TIME')).toHaveTextContent('Empty, but it is the time axis');
    change('fixed-value-TIME', '12/21/2026 10:00:00');
    expect(saved('fixed-value-TIME')).toHaveTextContent(savedTime());
    await pick('map-site', /TIME/);
    expect(screen.queryByTestId('import-fixed-value-TIME')).toBeNull();
    expect(saved('map-site')).toHaveTextContent('Empty, but it is the time axis');
});

it('shows generated TAG values, sizes NAME for the longest file stem and previews the ordered new columns', async () => {
    await start(testFile('pump.1.CSV', CSV), testFile(`${'가'.repeat(40)}.csv`, CSV));
    act(() => setReading(CUSTOM));
    await columns();
    click('table-new');
    change('new-name', 'line');
    expect(byId('new-tag-mode-column')).toHaveAttribute('aria-pressed', 'true');
    const table = within(byId('new-columns'));
    expect(table.getAllByRole('row')[0].lastElementChild).toHaveTextContent(`Saved value (${shownTime('0').zone})`);
    expect(saved('new-column-time')).toHaveTextContent(savedTime());
    expect(saved('new-column-value')).toHaveTextContent('5');
    click('new-tag-mode-fixed');
    change('tag-name', 'sensor A');
    expect(saved('tag-name')).toHaveTextContent('sensor A');
    expect(byId('next')).toBeEnabled();
    click('new-tag-mode-filename');
    expect(screen.queryByTestId('import-tag-name')).toBeNull();
    const generated = table.getAllByRole('row')[1];
    expect(generated.firstElementChild).toHaveTextContent('1');
    expect(generated).toHaveTextContent('NAME');
    expect(generated).toHaveTextContent('VARCHAR(200)');
    expect(generated).toHaveTextContent('+1');
    expect(generated.lastElementChild).toHaveTextContent(/^pump\.1$/);
    expect(screen.getByTestId('sql')).toHaveTextContent('NAME VARCHAR(200) PRIMARY KEY');
    expect(rowOf('new-column-time').firstElementChild).toHaveTextContent('2');
    await pick('new-role-value', 'Do not save');
    expect(saved('new-role-value')).toHaveTextContent('–');
    click('new-tag-mode-column');
    expect(table.queryByText('NAME')).toBeNull();
    expect(byId('next')).toBeDisabled();
});

it('previews auto IDs and recomputes saved values when a type or size changes', async () => {
    await start(testFile('lookup.csv', 'code,site,note\n001,West,NA\n'));
    act(() => setReading({ nullValuesText: 'NA' }));
    await columns();
    click('table-new');
    await pick('new-kind', 'LOOKUP');
    click('auto-id');
    expect(screen.queryByTestId('import-new-tag-mode-column')).toBeNull();
    const generated = within(byId('new-columns')).getAllByRole('row')[1];
    expect(generated.lastElementChild).toHaveTextContent(i18n.t('workspace.import.columns.auto-id.saved.label'));
    expect(saved('new-column-note')).toHaveTextContent('NULL');
    expect(saved('new-column-code')).toHaveTextContent(/^001$/);
    await pick('new-type-code', 'LONG');
    expect(saved('new-column-code')).toHaveTextContent(/^1$/);
    change('new-size-site', '2');
    expect(saved('new-column-site')).toHaveTextContent('Longer than 2 bytes');
});
