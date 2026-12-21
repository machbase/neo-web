import i18n from '@/i18n';
import { useState } from 'react';
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';
import { TableListLocalError, tableMetadataApi } from '../../api/tableMetadataApi';
import {
    PanelSeriesCalculationMode,
    type PanelSeriesDefinition,
} from '../../seriesModel';
import { PanelSeriesEditor } from './PanelSeriesEditor';

const SERIES: PanelSeriesDefinition = {
    key: 'series-1',
    table: 'TAG',
    sourceTagName: 'TAG_A',
    alias: 'Tag A',
    calculationMode: PanelSeriesCalculationMode.Average,
    useSecondaryAxis: false,
    id: undefined,
    useRollupTable: false,
    sourceColumns: {
        name: 'NAME',
        time: 'TIME',
        value: 'VALUE',
        timeBaseTime: false,
    },
};
const NUMERIC_SERIES: PanelSeriesDefinition = {
    ...SERIES,
    key: 'numeric-series',
    sourceColumns: {
        ...SERIES.sourceColumns,
        timeBaseTime: true,
        timeType: 4,
    },
};

describe('PanelSeriesEditor', () => {
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('retains the selected table, time and value elements across a language change', async () => {
        const fetch = jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([]);
        const onChange = jest.fn();
        render(<PanelSeriesEditor seriesList={[SERIES]} rollupTableList={{}} onFooterMessageChange={jest.fn()} onSeriesListChange={onChange} />);
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        const values = ['TAG', 'TIME', 'VALUE'];
        const before = values.map(value => screen.getByText(value));
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            values.forEach((value, i) => expect(screen.getByText(value)).toBe(before[i]));
            expect(fetch).toHaveBeenCalledTimes(1);
            expect(onChange).not.toHaveBeenCalled();
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    it('updates a selected series calculation mode', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([]);
        const onSeriesListChange = jest.fn();

        render(
            <PanelSeriesEditor
                seriesList={[SERIES]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={jest.fn()}
                onSeriesListChange={onSeriesListChange}
            />,
        );

        expect(screen.getByLabelText('Table')).toHaveRole('combobox');
        await waitFor(() =>
            expect(tableMetadataApi.fetchTableNames).toHaveBeenCalledTimes(1),
        );
        fireEvent.click(screen.getByRole('button', { name: 'AVG' }));
        fireEvent.click(screen.getByRole('option', { name: 'SUM' }));

        expect(onSeriesListChange).toHaveBeenCalledWith([
            {
                ...SERIES,
                calculationMode: PanelSeriesCalculationMode.Sum,
            },
        ]);
    });

    it('allows clearing a locked list but blocks selecting another x-axis kind', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([]);
        const onFooterMessageChange = jest.fn();
        const onSeriesListChange = jest.fn();

        const view = render(
            <PanelSeriesEditor
                seriesList={[SERIES]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={onFooterMessageChange}
                onSeriesListChange={onSeriesListChange}
            />,
        );

        await waitFor(() =>
            expect(tableMetadataApi.fetchTableNames).toHaveBeenCalledTimes(1),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
        expect(onSeriesListChange).toHaveBeenCalledWith([]);

        view.rerender(
            <PanelSeriesEditor
                seriesList={[NUMERIC_SERIES]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={onFooterMessageChange}
                onSeriesListChange={onSeriesListChange}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'AVG' }));
        fireEvent.click(screen.getByRole('option', { name: 'SUM' }));

        expect(onSeriesListChange).toHaveBeenCalledTimes(1);
        expect(onFooterMessageChange).toHaveBeenLastCalledWith(
            'The panel x-axis type cannot be changed.',
        );
    });

    it('selects the first user and table when the database changes', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([
            'MACHBASEDB.SYS.SYS_FIRST',
            'FACTORY_A.USER_A.A_FIRST',
            'FACTORY_A.USER_A.A_SECOND',
            'FACTORY_A.USER_B.B_FIRST',
            'FACTORY_A.USER_B.B_SECOND',
        ]);
        const fetchColumns = jest
            .spyOn(tableMetadataApi, 'fetchTableColumns')
            .mockImplementation(async (tableName) => {
                const owner = tableName.split('.')[1];
                return [
                    { name: `NAME_${owner}`, type: 5, flag: 0 },
                    {
                        name: `TIME_${owner}`,
                        type: 6,
                        flag: 0x01000000,
                    },
                    { name: `VALUE_${owner}`, type: 20, flag: 0 },
                ];
            });

        render(
            <PanelSeriesEditor
                seriesList={[]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={jest.fn()}
                onSeriesListChange={jest.fn()}
            />,
        );

        const sourceLocation = screen.getByRole('group', {
            name: 'Source location',
        });
        const sourceFields = screen.getByRole('group', {
            name: 'Source fields',
        });
        const database = within(sourceLocation).getByLabelText('Database');
        const user = within(sourceLocation).getByLabelText('User');
        const table = within(sourceLocation).getByLabelText('Table');
        const time = within(sourceFields).getByLabelText('Time');
        const value = within(sourceFields).getByLabelText('Value');

        expect(user).toHaveRole('combobox');
        await waitFor(() => expect(database).toHaveValue('MACHBASEDB'));
        await waitFor(() => expect(table).toHaveValue('SYS_FIRST'));
        expect(user).toHaveValue('SYS');
        await waitFor(() => {
            expect(time).toHaveValue('TIME_SYS (DateTime)');
            expect(value).toHaveValue('VALUE_SYS');
        });

        fireEvent.focus(database);
        fireEvent.change(database, { target: { value: 'FACTORY_A' } });
        fireEvent.click(
            await screen.findByTestId(
                'tag-analyzer-database-option-FACTORY_A',
            ),
        );
        await waitFor(() => expect(user).toHaveValue('USER_A'));
        await waitFor(() => expect(table).toHaveValue('A_FIRST'));
        expect(fetchColumns).toHaveBeenLastCalledWith(
            'FACTORY_A.USER_A.A_FIRST',
        );
        await waitFor(() => {
            expect(time).toHaveValue('TIME_USER_A (DateTime)');
            expect(value).toHaveValue('VALUE_USER_A');
        });

        fireEvent.focus(user);
        expect(
            await screen.findByTestId('tag-analyzer-user-option-USER_A'),
        ).toBeInTheDocument();
        fireEvent.click(
            screen.getByTestId('tag-analyzer-user-option-USER_B'),
        );

        await waitFor(() => expect(user).toHaveValue('USER_B'));
        await waitFor(() => expect(table).toHaveValue('B_FIRST'));
        expect(table).toBeEnabled();
        expect(fetchColumns).toHaveBeenLastCalledWith(
            'FACTORY_A.USER_B.B_FIRST',
        );
        await waitFor(() => {
            expect(time).toHaveValue('TIME_USER_B (DateTime)');
            expect(value).toHaveValue('VALUE_USER_B');
        });

        fireEvent.change(user, { target: { value: 'USER_A' } });
        fireEvent.click(
            await screen.findByTestId('tag-analyzer-user-option-USER_A'),
        );
        await waitFor(() => expect(table).toHaveValue('A_FIRST'));
        expect(fetchColumns).toHaveBeenLastCalledWith(
            'FACTORY_A.USER_A.A_FIRST',
        );
        await waitFor(() => {
            expect(time).toHaveValue('TIME_USER_A (DateTime)');
            expect(value).toHaveValue('VALUE_USER_A');
        });

        fireEvent.focus(table);
        expect(
            await screen.findByTestId(
                'tag-analyzer-table-option-FACTORY_A.USER_A.A_FIRST',
            ),
        ).toHaveTextContent('A_FIRST');
        expect(
            screen.getByTestId(
                'tag-analyzer-table-option-FACTORY_A.USER_A.A_SECOND',
            ),
        ).toHaveTextContent('A_SECOND');
        expect(
            screen.queryByTestId(
                'tag-analyzer-table-option-FACTORY_A.USER_B.B_FIRST',
            ),
        ).not.toBeInTheDocument();
    });

    it('offers tables from every database, mounted backups included', async () => {
        // The picker used to be fed by `GET /api/tables`, which measured against a v8.7 server
        // returns only the session database — so another database's tables, and a mounted backup's,
        // were not merely hard to tell apart, they were absent. `fetchTableNames` now reads the same
        // catalogue query the dashboard uses; this pins that the whole list reaches the field and
        // that picking a row keeps the database it names.
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([
            'MACHBASEDB.SYS.ATABLE',
            'FACTORY_A.SYS.ATABLE',
            'EEEEE.SYS.ATABLE',
        ]);
        jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([]);

        render(
            <PanelSeriesEditor
                seriesList={[]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={jest.fn()}
                onSeriesListChange={jest.fn()}
            />,
        );

        const database = await screen.findByLabelText('Database');
        const user = screen.getByLabelText('User');
        const table = screen.getByLabelText('Table');
        await waitFor(() => expect(database).toHaveValue('MACHBASEDB'));

        fireEvent.focus(database);
        fireEvent.change(database, { target: { value: 'EEEEE' } });
        fireEvent.click(
            await screen.findByTestId(
                'tag-analyzer-database-option-EEEEE',
            ),
        );
        await waitFor(() => expect(table).toHaveValue('ATABLE'));
        expect(user).toHaveValue('SYS');

        fireEvent.focus(table);
        expect(
            await screen.findByTestId(
                'tag-analyzer-table-option-EEEEE.SYS.ATABLE',
            ),
        ).toBeInTheDocument();
        expect(database).toHaveValue('EEEEE');
        expect(user).toHaveValue('SYS');
    });

    it('keeps the picked table when the list cannot account for it', async () => {
        // The behaviour replaced: anything the list did not contain verbatim was swapped for
        // `availableSourceTableNames[0]` without a word, so the next tag added went to a table the
        // user never chose. An empty list is the reachable form of that here — nothing to swap to,
        // and nothing should be swapped.
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([]);
        jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([]);
        const onSeriesListChange = jest.fn();

        render(
            <PanelSeriesEditor
                seriesList={[SERIES]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={jest.fn()}
                onSeriesListChange={onSeriesListChange}
            />,
        );

        await waitFor(() =>
            expect(tableMetadataApi.fetchTableNames).toHaveBeenCalledTimes(1),
        );
        expect(await screen.findByRole('combobox', { name: /^Table/ })).toHaveValue('');
        expect(onSeriesListChange).not.toHaveBeenCalled();
    });

    it('does not add the same source and calculation twice', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([
            'TAG',
        ]);
        jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([
            { name: 'NAME', type: 5, flag: 0 },
            { name: 'TIME', type: 6, flag: 0x01000000 },
            { name: 'VALUE', type: 20, flag: 0 },
        ]);
        jest.spyOn(tableMetadataApi, 'fetchTags').mockResolvedValue({
            tags: ['TAG_A'],
            total: 1,
        });
        const onFooterMessageChange = jest.fn();
        const onSeriesListChange = jest.fn();

        render(
            <PanelSeriesEditor
                seriesList={[SERIES]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={onFooterMessageChange}
                onSeriesListChange={onSeriesListChange}
            />,
        );

        await waitFor(() =>
            expect(screen.getByLabelText('Table')).toHaveValue('TAG'),
        );
        expect(screen.getByLabelText('User')).toBeDisabled();
        fireEvent.click(
            await screen.findByTestId('tag-analyzer-series-option-TAG_A'),
        );

        expect(onSeriesListChange).not.toHaveBeenCalled();
        expect(onFooterMessageChange).toHaveBeenLastCalledWith(
            'This series has already been added.',
        );
    });

    it('adds the same tag again to compare MIN and MAX', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue(['TAG']);
        jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([
            { name: 'NAME', type: 5, flag: 0 },
            { name: 'TIME', type: 6, flag: 0x01000000 },
            { name: 'VALUE', type: 20, flag: 0 },
        ]);
        jest.spyOn(tableMetadataApi, 'fetchTags').mockResolvedValue({
            tags: ['TAG_A'],
            total: 1,
        });
        const onFooterMessageChange = jest.fn();
        const onSeriesListChange = jest.fn();

        function EditorHarness() {
            const [seriesList, setSeriesList] = useState([SERIES]);
            return (
                <PanelSeriesEditor
                    seriesList={seriesList}
                    rollupTableList={{}}
                    lockedAxisKind="time"
                    onFooterMessageChange={onFooterMessageChange}
                    onSeriesListChange={(nextSeriesList) => {
                        setSeriesList(nextSeriesList);
                        onSeriesListChange(nextSeriesList);
                    }}
                />
            );
        }

        render(<EditorHarness />);
        const tag = await screen.findByTestId('tag-analyzer-series-option-TAG_A');
        fireEvent.click(screen.getByRole('button', { name: 'AVG' }));
        fireEvent.click(screen.getByRole('option', { name: 'MIN' }));
        fireEvent.click(tag);

        expect(screen.getAllByTestId('calculation-mode')).toHaveLength(2);
        fireEvent.click(screen.getByRole('button', { name: 'AVG' }));
        fireEvent.click(screen.getByRole('option', { name: 'MAX' }));
        expect(onSeriesListChange).toHaveBeenLastCalledWith([
            expect.objectContaining({
                table: 'TAG',
                sourceTagName: 'TAG_A',
                calculationMode: PanelSeriesCalculationMode.Minimum,
            }),
            expect.objectContaining({
                table: 'TAG',
                sourceTagName: 'TAG_A',
                calculationMode: PanelSeriesCalculationMode.Maximum,
            }),
        ]);

        expect(onFooterMessageChange).toHaveBeenLastCalledWith(undefined);
    });

    it('applies an explicit tag search after the initial tag load', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([
            'MACHBASEDB.SYS.TAG',
        ]);
        jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([
            { name: 'NAME', type: 5, flag: 0 },
            { name: 'TIME', type: 6, flag: 0x01000000 },
            { name: 'VALUE', type: 20, flag: 0 },
        ]);
        const fetchTags = jest
            .spyOn(tableMetadataApi, 'fetchTags')
            .mockImplementation(async (_table, _column, searchText) =>
                searchText
                    ? { tags: ['use'], total: 1 }
                    : { tags: ['barn'], total: 1 },
            );

        render(
            <PanelSeriesEditor
                seriesList={[]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={jest.fn()}
                onSeriesListChange={jest.fn()}
            />,
        );

        await waitFor(() =>
            expect(screen.getByLabelText('Table')).toHaveValue('TAG'),
        );
        await waitFor(() => expect(fetchTags).toHaveBeenCalledTimes(1));
        fireEvent.change(screen.getByLabelText('Tag'), {
            target: { value: 'use' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Search tags' }));

        expect(
            await screen.findByTestId('tag-analyzer-series-option-use'),
        ).toBeInTheDocument();

        await waitFor(() => expect(fetchTags).toHaveBeenCalledTimes(2));
        expect(fetchTags.mock.calls.map((call) => call[2])).toEqual([
            '',
            'use',
        ]);
        expect(
            screen.getByTestId('tag-analyzer-series-option-use'),
        ).toBeInTheDocument();
        expect(
            screen.queryByTestId('tag-analyzer-series-option-barn'),
        ).not.toBeInTheDocument();
    });

    it('reloads columns and tags when the current table is selected again', async () => {
        jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([
            'MACHBASEDB.SYS.TAG',
        ]);
        const fetchColumns = jest
            .spyOn(tableMetadataApi, 'fetchTableColumns')
            .mockResolvedValue([
                { name: 'NAME', type: 5, flag: 0 },
                { name: 'TIME', type: 6, flag: 0x01000000 },
                { name: 'VALUE', type: 20, flag: 0 },
            ]);
        const fetchTags = jest
            .spyOn(tableMetadataApi, 'fetchTags')
            .mockResolvedValueOnce({ tags: ['TAG_OLD'], total: 1 })
            .mockResolvedValueOnce({ tags: ['TAG_NEW'], total: 1 });

        render(
            <PanelSeriesEditor
                seriesList={[]}
                rollupTableList={{}}
                lockedAxisKind="time"
                onFooterMessageChange={jest.fn()}
                onSeriesListChange={jest.fn()}
            />,
        );

        expect(
            await screen.findByTestId('tag-analyzer-series-option-TAG_OLD'),
        ).toBeInTheDocument();
        expect(fetchColumns).toHaveBeenCalledTimes(1);
        expect(fetchTags).toHaveBeenCalledTimes(1);

        fireEvent.focus(screen.getByLabelText('Table'));
        fireEvent.click(
            await screen.findByTestId(
                'tag-analyzer-table-option-MACHBASEDB.SYS.TAG',
            ),
        );

        expect(
            screen.queryByTestId('tag-analyzer-series-option-TAG_OLD'),
        ).not.toBeInTheDocument();
        expect(
            await screen.findByTestId('tag-analyzer-series-option-TAG_NEW'),
        ).toBeInTheDocument();
        expect(fetchColumns).toHaveBeenCalledTimes(2);
        expect(fetchTags).toHaveBeenCalledTimes(2);
    });
});

it('shows Korean labels while retaining selected series data and calculation values', async () => {
    const { act } = await import('@testing-library/react');
    const i18n = (await import('@/i18n')).default;
    jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([]);
    const onSeriesListChange = jest.fn();
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<PanelSeriesEditor seriesList={[SERIES]} rollupTableList={{}} onFooterMessageChange={jest.fn()} onSeriesListChange={onSeriesListChange} />);
        expect(screen.getByRole('group', { name: '데이터 위치' })).toBeInTheDocument();
        expect(screen.getByLabelText('태그')).toHaveAttribute('placeholder', '태그 검색');
        expect(screen.getByText('선택됨')).toBeInTheDocument();
        expect(screen.getByText('TAG_A')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'AVG' }));
        fireEvent.click(screen.getByRole('option', { name: 'SUM' }));
        expect(onSeriesListChange).toHaveBeenCalledWith([{ ...SERIES, calculationMode: PanelSeriesCalculationMode.Sum }]);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('updates a local axis warning when language changes without modifying the series', async () => {
    const fetchTables = jest.spyOn(tableMetadataApi, 'fetchTableNames').mockResolvedValue([]);
    fetchTables.mockClear();
    const onMessage = jest.fn();
    const onChange = jest.fn();
    render(<PanelSeriesEditor seriesList={[NUMERIC_SERIES]} rollupTableList={{}} lockedAxisKind="time" onFooterMessageChange={onMessage} onSeriesListChange={onChange} />);
    await waitFor(() => expect(fetchTables).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'AVG' }));
    fireEvent.click(screen.getByRole('option', { name: 'SUM' }));
    expect(onMessage).toHaveBeenLastCalledWith('The panel x-axis type cannot be changed.');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(onMessage).toHaveBeenLastCalledWith('패널의 X축 종류는 변경할 수 없습니다.');
        expect(onChange).not.toHaveBeenCalled();
        expect(fetchTables).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); fetchTables.mockRestore(); }
});

it('translates a local table-list failure on language change without fetching again', async () => {
    const fetchTables = jest.spyOn(tableMetadataApi, 'fetchTableNames').mockRejectedValue(new TableListLocalError('Failed to fetch table names.', 'table-list-failed'));
    fetchTables.mockClear();
    const onMessage = jest.fn();
    render(<PanelSeriesEditor seriesList={[]} rollupTableList={{}} onFooterMessageChange={onMessage} onSeriesListChange={jest.fn()} />);
    await waitFor(() => expect(onMessage).toHaveBeenLastCalledWith('Failed to fetch table names.'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(onMessage).toHaveBeenLastCalledWith('테이블 목록을 불러오지 못했습니다.');
        expect(fetchTables).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); fetchTables.mockRestore(); }
});

it('keeps an identical table-list server error unchanged on language change', async () => {
    const fetchTables = jest.spyOn(tableMetadataApi, 'fetchTableNames').mockRejectedValue(new Error('Failed to fetch table names.'));
    fetchTables.mockClear();
    const onMessage = jest.fn();
    render(<PanelSeriesEditor seriesList={[]} rollupTableList={{}} onFooterMessageChange={onMessage} onSeriesListChange={jest.fn()} />);
    await waitFor(() => expect(onMessage).toHaveBeenLastCalledWith('Failed to fetch table names.'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(onMessage).toHaveBeenLastCalledWith('Failed to fetch table names.');
        expect(fetchTables).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); fetchTables.mockRestore(); }
});
