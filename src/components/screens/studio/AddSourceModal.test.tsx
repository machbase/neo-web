import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RecoilRoot, useRecoilValue } from 'recoil';
import type { CatalogTable } from '@/api/repository/catalog';
import { listStageFiles } from '@/api/repository/stages';
import { countTableTags, describeSource, findTags, listTagTables, listTimeTables, SourceError, type SourceInfo, type StudioSource } from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import i18n from '@/i18n';
import { gCatalogTarget } from '@/recoil/catalog';
import { formatRange } from '../catalog/catalogModel';
import { AddSourceModal, type AddSourceModalProps } from './AddSourceModal';
import { SourceTable, type SourceTableProps } from './SourceTable';
import type { StudioData } from './useStudioData';

const mockOpen = jest.fn();
jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: mockOpen }) }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStageFiles: jest.fn() }));
jest.mock('@/api/repository/studio', () => ({
    ...jest.requireActual('@/api/repository/studio'),
    countTableTags: jest.fn(),
    describeSource: jest.fn(),
    findTags: jest.fn(),
    listTagTables: jest.fn(),
    listTimeTables: jest.fn(),
}));

const owner = { database: 'MACHBASEDB', user: 'SYS' };
const log: CatalogTable = { ...owner, databaseId: '1', name: 'ALARMS', id: '1', kind: 'LOG', readable: true };
const view: CatalogTable = { ...log, name: 'SUMMARY', id: '2', kind: 'VIEW', user: 'OPS' };
const tag = { ...owner, table: 'SENSORS', tag: 'm1' };
const file = { stage: 'SYS.RAW', path: 'sensor.csv' };
const first = { ...owner, table: log.name, time: '_ARRIVAL_TIME', value: 'TEMP' };
const second = { ...first, value: 'VIB' };
const summary = { ...owner, user: view.user, table: view.name, time: 'TS', value: 'AVG_LOAD' };
const timeTables = [
    { table: log, times: [first.time, 'EVENT_AT'], values: ['TEMP', 'VIB'] },
    { table: view, times: ['TS'], values: ['AVG_LOAD'] },
];
const info = (value: string, extra: Partial<SourceInfo> = {}): SourceInfo => ({
    values: ['TEMP', 'VIB', 'PRESSURE'],
    value,
    times: ['TIME'],
    time: 'TIME',
    range: [1000, 2000],
    sql: { from: 'SENSORS', where: '', t: 'TIME', v: value },
    ...extra,
});

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(listTagTables).mockResolvedValue([
        {
            table: { ...log, name: tag.table, id: '3', kind: 'TAG' },
            schema: { columns: [], listed: [], indexes: [], tag: 'NAME', axis: { kind: 'time', column: 'TIME' } },
        },
    ]);
    jest.mocked(countTableTags).mockResolvedValue(1);
    jest.mocked(findTags).mockResolvedValue([{ name: tag.tag, range: [1000, 2000], rows: 2 }]);
    jest.mocked(listTimeTables).mockResolvedValue(timeTables);
    jest.mocked(listStageFiles).mockResolvedValue({ ok: true, data: { files: [{ ...file, size: 100, modified: 1000, format: 'CSV' }], unread: [], cut: [] } });
    jest.mocked(describeSource).mockImplementation(async (source) => {
        const entry = timeTables.find(({ table }) => 'table' in source && source.table === table.name);
        const time = source.time ?? 'TIME';
        const value = source.value ?? 'TEMP';
        return info(value, {
            time,
            times: entry?.times ?? ['TIME'],
            values: entry?.values ?? ['TEMP'],
            tableKind: entry?.table.kind,
            sql: { from: entry?.table.name ?? file.path, where: '', t: time, v: value },
        });
    });
});

const showPicker = (props: Partial<AddSourceModalProps> = {}) => {
    const onAdd = jest.fn();
    const result = render(<AddSourceModal sources={[]} ranges={[]} onClose={jest.fn()} onAdd={onAdd} {...props} />);
    return { ...result, onAdd };
};
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const row = (name: string) => screen.findByRole('checkbox', { name: new RegExp(name) });
const search = (value: string) => fireEvent.change(screen.getByTestId('studio-add-search'), { target: { value } });

it('switches between tags, tables and files and adds two different columns of a LOG over two visits', async () => {
    const picker = showPicker();
    await row(tag.tag);
    click('studio-add-tables');
    const alarms = await row(log.name);
    expect(alarms).toHaveTextContent('LOG');
    expect(alarms).toHaveTextContent(first.time);
    expect(describeSource).not.toHaveBeenCalled();
    fireEvent.click(alarms);
    expect(describeSource).toHaveBeenCalledWith(first, expect.any(String));
    click('studio-add-files');
    await row(file.path);
    expect(screen.queryByText(log.name)).toBeNull();
    click('studio-add-tables');
    expect(await row(log.name)).toBeChecked();
    click('studio-add-confirm');
    expect(picker.onAdd).toHaveBeenCalledWith([first]);
    picker.unmount();

    const again = showPicker({ sources: [first] });
    click('studio-add-tables');
    fireEvent.click(await row(log.name));
    expect(await row(log.name)).toBeChecked();
    click('studio-add-confirm');
    expect(again.onAdd).toHaveBeenCalledWith([second]);
    again.unmount();

    showPicker({ sources: [first, second] });
    click('studio-add-tables');
    expect(await row(log.name)).toBeDisabled();
    expect(await row(view.name)).toBeEnabled();
});

it('searches eligible tables locally by database, owner, table, kind and both column types, and keeps a picked VIEW visible', async () => {
    jest.mocked(listTimeTables).mockResolvedValueOnce([
        ...timeTables,
        { ...timeTables[0], table: { ...log, name: 'PRIVATE', readable: false } },
        { ...timeTables[0], table: { ...log, name: 'TAGGED', kind: 'TAG' } },
        { ...timeTables[0], table: { ...log, name: 'KEYS', kind: 'KV' } },
        { ...timeTables[1], times: [] },
        { ...timeTables[1], values: [] },
    ]);
    const { onAdd } = showPicker();
    click('studio-add-tables');
    await row(view.name);
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    search(' machBASEdb ');
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    for (const query of ['ops', 'summary', 'vIeW', 'ts', 'avg_load']) {
        search(query);
        expect(screen.getByRole('checkbox')).toHaveTextContent(view.name);
    }
    fireEvent.click(screen.getByRole('checkbox'));
    expect(describeSource).toHaveBeenCalledWith(summary, expect.any(String));
    search('event_at');
    expect(await row(view.name)).toBeChecked();
    expect(await row(log.name)).not.toBeChecked();
    click('studio-add-tags');
    expect(screen.queryByText(view.name)).toBeNull();
    click('studio-add-tables');
    expect(screen.getByTestId('studio-add-search')).toHaveValue('event_at');
    expect(listTimeTables).toHaveBeenCalledTimes(1);
    click('studio-add-confirm');
    expect(onAdd).toHaveBeenCalledWith([summary]);
});

it.each([undefined, 'all', 'drop', 'keep'] as const)('warns for disjoint periods only outside the union (missing=%s)', async (missing) => {
    showPicker({ sources: [first], ranges: [[3000, 4000]], missing });
    const warning = i18n.t('workspace.studio.not-common.label');
    const warns = missing === 'drop' || missing === 'keep';
    const sensor = await row(tag.tag);
    expect(!!within(sensor).queryByText(warning)).toBe(warns);
    click('studio-add-tables');
    const table = await row(view.name);
    fireEvent.click(table);
    await within(table).findByText(formatRange('time', [1000, 2000]), { exact: false });
    expect(!!within(table).queryByText(warning)).toBe(warns);
});

it('recognizes resolved tags and files by base and reserves the default value for an unresolved table', async () => {
    const { onAdd } = showPicker({ sources: [{ ...tag, value: 'VIB' }, { ...file, value: 'TEMP' }, { ...owner, table: first.table }] });
    expect(await row(tag.tag)).toBeDisabled();
    click('studio-add-files');
    expect(await row(file.path)).toBeDisabled();
    click('studio-add-tables');
    fireEvent.click(await row(log.name));
    expect(await row(view.name)).toBeDisabled();
    click('studio-add-confirm');
    expect(onAdd).toHaveBeenCalledWith([second]);
});

it('does not reserve a value used by another owner or skip a gap before the last selected column', async () => {
    const { onAdd } = showPicker({ sources: [{ ...first, user: view.user }, second] });
    click('studio-add-tables');
    fireEvent.click(await row(log.name));
    expect(await row(log.name)).toBeChecked();
    click('studio-add-confirm');
    expect(onAdd).toHaveBeenCalledWith([first]);
});

it('retries a failed listing and a failed time read without losing another pick or reading the same pending table twice', async () => {
    jest.mocked(listTimeTables).mockRejectedValueOnce(new StatementError('Listing unavailable'));
    let rejectRead!: (error: SourceError) => void;
    jest.mocked(describeSource).mockImplementationOnce(
        () => new Promise((_, reject) => {
            rejectRead = reject;
        }),
    );
    const { onAdd } = showPicker();
    fireEvent.click(await row(tag.tag));
    click('studio-add-tables');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Listing unavailable');
    fireEvent.click(within(alert).getByRole('button'));
    const table = await row(log.name);
    fireEvent.click(table);
    expect(table).toHaveTextContent(i18n.t('workspace.studio.reading-times.label'));
    fireEvent.click(table);
    fireEvent.click(table);
    expect(describeSource).toHaveBeenCalledTimes(1);
    await act(async () => rejectRead(new SourceError('time-missing', first.time)));
    expect(table).toHaveTextContent(i18n.t('workspace.studio.not-comparable.label'));
    expect(table).toHaveTextContent(first.time);
    fireEvent.click(table);
    fireEvent.click(table);
    await within(table).findByText(formatRange('time', [1000, 2000]), { exact: false });
    expect(describeSource).toHaveBeenCalledTimes(2);
    click('studio-add-confirm');
    expect(onAdd).toHaveBeenCalledWith([tag, first]);
});

const showSources = (sources: StudioSource[], described: StudioData['described'], props: Partial<SourceTableProps> = {}) => {
    const data: StudioData = {
        described,
        base: 0,
        isReading: false,
        filled: described.flatMap(({ info }, at) => (info?.range ? [{ source: sources[at], info, at }] : [])),
        shared: { range: [1000, 2000], endsBy: 0 },
        view: { loading: false, reload: jest.fn() },
        cancelled: false,
        cost: undefined,
        cancel: jest.fn(),
        allow: jest.fn(),
        refresh: jest.fn(),
        retry: jest.fn(),
    };
    const handlers = { onColumn: jest.fn(), onRemove: jest.fn(), onAdd: jest.fn() };
    const Catalog = () => <output>{JSON.stringify(useRecoilValue(gCatalogTarget))}</output>;
    render(
        <RecoilRoot>
            <SourceTable sources={sources} data={data} {...handlers} {...props} />
            <Catalog />
        </RecoilRoot>,
    );
    return handlers;
};

it('renders the original tiny average and minimum and the exact 64-bit maximum, with only the source’s own unit', () => {
    const stats = {
        count: 2,
        average: 4e-7,
        rawAverage: '0.0000004',
        min: 1e-7,
        rawMin: '0.0000001',
        max: 7e-7,
        rawMax: '0.0000007',
    };
    showSources([first, { ...tag, value: 'TEMP' }], [
        { loading: false, error: undefined, info: info('TEMP', { tableKind: 'LOG' }), stats },
        { loading: false, error: undefined, info: info('TEMP', { unit: 'mm/s' }), stats: { count: 1, max: Number('9007199254740993'), rawMax: '9007199254740993' } },
    ]);
    const table = screen.getByTestId('studio-source-0');
    expect(table).toHaveTextContent('0.0000004');
    expect(table).toHaveTextContent('0.0000001');
    expect(table).toHaveTextContent('0.0000007');
    expect(table).not.toHaveTextContent('mm/s');
    expect(screen.getByTestId('studio-source-1')).toHaveTextContent('9,007,199,254,740,993');
    expect(screen.getByTestId('studio-source-1')).toHaveTextContent('mm/s');
});

const described = (value: string, extra?: Partial<SourceInfo>) => ({ loading: false, error: undefined, info: info(value, extra), stats: undefined });

it('labels sibling columns, lists all remaining columns in the Add column menu without duplicating the source, and shows Base only in keep mode', () => {
    const onAddColumn = jest.fn();
    const onColumnAt = jest.fn();
    const onRemoveAt = jest.fn();
    const values = ['TEMP', 'VIB', 'PRESSURE', 'CURRENT'];
    const temperature = { ...tag, value: 'TEMP' };
    const vibration = { ...tag, value: 'VIB' };
    const legacy = showSources([temperature, vibration], [described('TEMP', { values }), described('VIB', { values })], {
        missing: 'all',
        onAddColumn,
        onColumnAt,
        onRemoveAt,
    });
    expect(screen.getByText('m1 · TEMP', { selector: 'b' })).toBeTruthy();
    expect(screen.getByText('m1 · VIB', { selector: 'b' })).toBeTruthy();
    // Base badge stays hidden when missing is 'all'
    expect(screen.getByTestId('studio-source-0')).not.toHaveTextContent('Base');
    click('studio-add-column');
    const menu = screen.getByTestId('studio-add-column-menu');
    expect(menu).toHaveTextContent('PRESSURE');
    expect(menu).toHaveTextContent('CURRENT');
    expect(menu).not.toHaveTextContent('TEMP');
    expect(menu).not.toHaveTextContent('VIB');
    expect(screen.getAllByTestId(/^studio-add-column-0-/)).toHaveLength(2);
    click('studio-add-column-0-CURRENT');
    expect(onAddColumn).toHaveBeenCalledWith(temperature, 'CURRENT');
    click('studio-source-1-value');
    expect(screen.queryByTestId('option-TEMP')).toBeNull();
    expect(screen.getByTestId('option-VIB')).toBeTruthy();
    click('option-PRESSURE');
    expect(onColumnAt).toHaveBeenCalledWith(1, { value: 'PRESSURE' });
    click('studio-source-1-remove');
    expect(onRemoveAt).toHaveBeenCalledWith(1);
    expect(legacy.onColumn).not.toHaveBeenCalled();
    expect(legacy.onRemove).not.toHaveBeenCalled();
});

it('shows the Base badge only when missing is keep, and hides it for drop', () => {
    const two = [first, second];
    const twoInfo = [described('TEMP'), described('VIB')];
    showSources(two, twoInfo, { missing: 'drop' });
    expect(screen.getByTestId('studio-source-0')).not.toHaveTextContent('Base');
    cleanup();
    showSources(two, twoInfo, { missing: 'keep' });
    expect(screen.getByTestId('studio-source-0')).toHaveTextContent('Base');
    expect(screen.getByTestId('studio-source-1')).not.toHaveTextContent('Base');
});

it('opens the selected general table without tags and falls back to source callbacks for a legacy caller', () => {
    const legacy = showSources([first], [described(first.value, { tableKind: 'LOG', time: first.time, times: timeTables[0].times })]);
    expect(screen.queryByTestId('studio-add-column')).toBeNull();
    expect(screen.getByTestId('studio-source-0-place')).toHaveTextContent('LOG');
    click('studio-source-0-place');
    expect(mockOpen).toHaveBeenCalledWith('catalog', expect.anything());
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({ ...owner, table: log.name });
    click('studio-source-0-time');
    click('option-EVENT_AT');
    expect(legacy.onColumn).toHaveBeenCalledWith(first, { time: 'EVENT_AT' });
    click('studio-source-0-remove');
    expect(legacy.onRemove).toHaveBeenCalledWith(first);
    click('studio-add');
    expect(legacy.onAdd).toHaveBeenCalledTimes(1);
});

it('offers no add-column action once the sibling columns are exhausted, even without an explicit first value', () => {
    const values = ['TEMP', 'VIB'];
    showSources([file, { ...file, value: 'VIB' }], [described('TEMP', { values }), described('VIB', { values })], { onAddColumn: jest.fn() });
    expect(screen.getByText('sensor.csv · TEMP', { selector: 'b' })).toBeTruthy();
    expect(screen.queryByTestId('studio-add-column')).toBeNull();
    expect(screen.queryByTestId('studio-source-1-value')).toBeNull();
});

it('hides add controls at the four-source limit even with free columns', () => {
    const sources = [first, second, { ...tag, value: 'VIB' }, { ...file, value: 'TEMP' }];
    showSources(sources, sources.map(({ value }) => described(value)), { onAddColumn: jest.fn() });
    expect(screen.queryByTestId('studio-add-column')).toBeNull();
    expect(screen.queryByTestId('studio-add')).toBeNull();
});

it('disambiguates same-name tables across owners and same-name files across folders in Add column menu', () => {
    const sOtherAlarms = { ...first, user: 'OTHER' };
    const sFileA = { stage: 'SYS.RAW', path: 'a/log.csv', value: 'TEMP' };
    const sFileB = { stage: 'SYS.RAW', path: 'b/log.csv', value: 'TEMP' };
    showSources(
        [first, sOtherAlarms, sFileA, sFileB].slice(0, 3),
        [described('TEMP', { values: ['TEMP', 'VIB'] }), described('TEMP', { values: ['TEMP', 'VIB'] }), described('TEMP', { values: ['TEMP', 'VIB'] })],
        { onAddColumn: jest.fn() },
    );
    click('studio-add-column');
    const menu = screen.getByTestId('studio-add-column-menu');
    expect(menu).toHaveTextContent('ALARMS (MACHBASEDB.SYS)');
    expect(menu).toHaveTextContent('ALARMS (MACHBASEDB.OTHER)');
    expect(menu).not.toHaveTextContent('ALARMS · ALARMS');
    cleanup();

    showSources(
        [sFileA, sFileB],
        [described('TEMP', { values: ['TEMP', 'VIB'] }), described('TEMP', { values: ['TEMP', 'VIB'] })],
        { onAddColumn: jest.fn() },
    );
    click('studio-add-column');
    const fileMenu = screen.getByTestId('studio-add-column-menu');
    expect(fileMenu).toHaveTextContent('a/log.csv');
    expect(fileMenu).toHaveTextContent('b/log.csv');
});

it('picks the matching numeric column when searching for a non-first table column', async () => {
    const { onAdd } = showPicker();
    click('studio-add-tables');
    await row(log.name);
    search('vib');
    const alarms = await row(log.name);
    expect(alarms).toHaveTextContent('VIB');
    fireEvent.click(alarms);
    click('studio-add-confirm');
    expect(onAdd).toHaveBeenCalledWith([second]);
});

it('does not let an empty file be picked', async () => {
    jest.mocked(listStageFiles).mockResolvedValue({ ok: true, data: { files: [{ ...file, size: 0, modified: 1000, format: 'CSV' }], unread: [], cut: [] } });
    showPicker();
    click('studio-add-files');
    const empty = await row(file.path);
    expect(empty).toBeDisabled();
    expect(empty).toHaveTextContent('This file is empty');
});
