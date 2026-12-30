import { fetchDashboardJsonColumnSamples, getTqlChart } from '@/api/repository/machiot';
import { dataScript, exportSeries, readPanelSeries, type DashboardVariables } from '@/utils/dashboardExport';
import { enterFullTyping } from '@/utils/fullTypingDateBin';
import { useEffect, useState } from 'react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { hasDirtyPanel } from '@/features/tabs/runtime/panelDialog';
import { useTabDialog, useTabsRuntimeStore } from '@/features/tabs/runtime';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import { CalcBlockTotal } from '@/utils/helpers/Dashboard/BlockHelper';
import { normalizeJsonPath } from '@/utils/dashboardJsonValue';
import { commitPanel, useEditorDraftSession } from './editorSession';
import { CanceledError } from 'axios';
import { emptyRows, reduceRows } from './Block/model';
import CreatePanelFooter from './CreatePanelFooter';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import { Block } from './Block';
import { GeomapOptions } from './option/GeomapOptions';
import { getTableInfo, getVirtualTableInfo } from '@/api/repository/api';
import { resetCurrentDatabase, setCurrentDatabase, setDatabases } from '@/utils/currentDatabaseState';

jest.mock('react-tooltip', () => ({ Tooltip: ({ content }: { content: string }) => <span role="tooltip">{content}</span> }));

jest.mock('@/api/repository/api', () => ({
    getFileList: jest.fn(async () => ({ data: { children: [] } })),
    getTableInfo: jest.fn(),
    getVirtualTableInfo: jest.fn(),
}));

jest.mock('@/api/repository/machiot', () => ({
    fetchDashboardJsonColumnSamples: jest.fn(),
    getRollupTableList: jest.fn(() => Promise.resolve([])),
    getTqlChart: jest.fn(),
}));

const TABLE_LIST = [['MACHBASEDB', 'MACHBASEDB', 1, 'TAG', 6, 0, -1]];
const TABLE_ROWS = [
    ['NAME', 5, 0, 0, 134217728],
    ['TIME', 6, 0, 1, 16777216],
    ['VALUE', 20, 0, 2, 0],
];

const createBlockInfo = (overrides: Record<string, any> = {}) => ({
    id: 'block-1',
    table: 'TAG',
    userName: 'MACHBASEDB',
    color: '#73BF69',
    type: 'tag',
    filter: [{ id: 'filter-1', column: 'NAME', operator: '', value: '', useFilter: false, useTyping: false, typingValue: '' }],
    values: [{ id: 'value-1', alias: '', value: 'VALUE', jsonKey: '', aggregator: 'avg' }],
    useRollup: false,
    name: 'NAME',
    time: 'TIME',
    useCustom: false,
    aggregator: 'avg',
    diff: 'none',
    tag: '',
    value: 'VALUE',
    jsonKey: '',
    alias: '',
    math: '',
    isValidMath: true,
    duration: { from: '', to: '' },
    customFullTyping: {
        use: false,
        text: '',
    },
    isVisible: true,
    tableInfo: TABLE_ROWS,
    ...overrides,
});

const renderBlock = (blockOverrides: Record<string, any> = {}, tableList: any[] = TABLE_LIST, panelType = 'Gauge', setPanelOption = jest.fn(), variables: DashboardVariables = []) => {
    const blockInfo = createBlockInfo(blockOverrides);
    const panelOption = {
        type: panelType,
        blockList: [blockInfo],
        transformBlockList: [],
    };

    return render(
        <RecoilRoot>
            <Block
                pBlockInfo={blockInfo}
                pPanelOption={panelOption}
                pVariables={variables}
                pTableList={tableList}
                pType="modify"
                pGetTables={jest.fn()}
                pSetPanelOption={setPanelOption}
                pBlockOrder={0}
                pBlockCount={{ addable: true }}
            />
        </RecoilRoot>
    );
};

describe.each(['Extension', 'Tql chart'])('legacy %s block fields', type => {
    test.each([{}, { length: 3 }, [createBlockInfo({})]])('keeps %p opaque and never tracks hidden rows', blockList => {
        const panel = { type, blockList, transformBlockList: { length: 3 } };
        const before = structuredClone(panel);
        const line = { type: 'Line', blockList: [createBlockInfo({})], transformBlockList: [{ alias: 'series' }] };
        const start = reduceRows(emptyRows(), { type: 'panel', panel: line });
        const hidden = reduceRows(start, { type: 'panel', panel });
        expect(hidden.panel).toBe(panel);
        expect(hidden.keys).toEqual([]);
        expect(hidden.transforms).toEqual([]);
        const restored = reduceRows(hidden, { type: 'panel', panel: line });
        expect(restored.keys).toHaveLength(1);
        expect(restored.transforms).toHaveLength(1);
        expect(restored.keys[0].rowKey).not.toBe(start.keys[0].rowKey);
        expect(panel).toEqual(before);
    });

    test('block counts and the footer ignore non-array fields', async () => {
        const panel = { type, blockList: { length: 3 }, transformBlockList: {}, tqlInfo: { path: 'keep.tql', params: [] } };
        expect(CalcBlockTotal(panel)).toMatchObject({ query: 0, trx: 0, total: 0 });
        await act(async () => {
            render(<TabsTestRoot><CreatePanelFooter pPanelOption={panel} pTableList={TABLE_LIST} pVariables={[]} /></TabsTestRoot>);
        });
        expect(screen.queryByTestId('add-series')).toBeNull();
        if (type === 'Tql chart') expect(screen.getByTestId('tql-path')).toHaveValue('keep.tql');
    });
});

test('a rows panel guards both the current and previous non-array lists', () => {
    const panel = { type: 'Line', blockList: { length: 3 }, transformBlockList: { length: 3 } };
    const state = reduceRows(emptyRows(), { type: 'panel', panel });
    expect(state).toMatchObject({ keys: [], transforms: [] });
    const next = reduceRows(state, { type: 'panel', panel: { ...panel, blockList: [createBlockInfo({})], transformBlockList: [{}] } });
    expect(next.keys).toHaveLength(1);
    expect(next.transforms).toHaveLength(1);
});

describe('Block full typing mode', () => {
    beforeEach(() => {
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        jest.mocked(getVirtualTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    test('the series card and formula portal use themed styles and keep the formula selector', async () => {
        await act(async () => { renderBlock(); });
        fireEvent.click(screen.getByTestId('formula-toggle'));
        expect(screen.getByTestId('series-block-block-1')).toHaveClass('series-card');
        expect(screen.getByTestId('dashboard-panel-editor-formula')).toHaveClass('math-typing-wrap', 'formula-popup');
    });

    test('the map series uses the themed marker card', () => {
        render(<GeomapOptions pPanelOption={{ blockList: [createBlockInfo()], chartOptions: {} }} pSetPanelOption={jest.fn()} />);
        fireEvent.click(within(screen.getByTestId('map-option-section')).getByTestId('toggle'));
        fireEvent.click(within(screen.getByTestId('series-section')).getByTestId('toggle'));
        expect(screen.getByTestId('marker-block-1')).toHaveClass('marker-card');
    });

    const validateFullSql = async (block: ReturnType<typeof createBlockInfo>, variables: DashboardVariables) => {
        const original = structuredClone(block);
        const time = { start: '1700000000', end: '1700000000', interval: { IntervalType: 'min', IntervalValue: 20 } };
        const panel = { type: 'Line', blockList: [block], transformBlockList: [] };
        const [slot] = readPanelSeries(panel, [], time, variables, 'live').slots;
        expect(exportSeries(panel, [], time, variables).slots[0].query.sql).toBe(slot.query.sql);
        jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows: block.tableInfo } } as any);
        jest.mocked(getTqlChart).mockResolvedValueOnce({ status: 200, data: { success: true, data: { rows: [] } } } as any);
        jest.useFakeTimers();
        try {
            await act(async () => { renderBlock(block, TABLE_LIST, 'Line', jest.fn(), variables); });
            await act(async () => { jest.advanceTimersByTime(999); });
            expect(getTqlChart).not.toHaveBeenCalled();
            await act(async () => { jest.advanceTimersByTime(1); });
            expect(getTqlChart).toHaveBeenCalledTimes(1);
            expect(getTqlChart).toHaveBeenCalledWith(dataScript(slot, 'json', time), 'dsh');
            expect(block).toEqual(original);
            return slot.query.sql;
        } finally {
            jest.useRealTimers();
        }
    };

    test.each([false, true])('delayed validation of reopened full SQL matches the chart (dirty = %s)', async dirty => {
        const variables = [{ key: '{{tag}}', use: { value: "'A','B'" } }];
        const form = createBlockInfo({ useCustom: true, tableInfo: [],
            filter: [{ id: 'f', column: 'NAME', operator: 'in', value: '{{tag}}', useFilter: true, useTyping: false }] });
        const block = { ...form, customFullTyping: { ...enterFullTyping(form), dirty } };
        const sql = await validateFullSql(block, variables);
        expect(sql).toContain(dirty ? "NAME in ('''A'',''B''')" : "NAME in ('A','B')");
    });

    describe.each([false, true])('delayed validation with CSV keys (expanded %s)', useCustom => {
        const variables = Object.entries({ VALUE: 'READING', RAW_TIME: 'TS', TIME: 'TS', AND: '17', CASE: 'X' })
            .map(([key, value]) => ({ key, use: { value } }));
        test.each([
            ['first', '"{{axis}}"', 'EVENT-TIME', '"EVENT-TIME"'],
            ['last', '"{{axis}}"', 'a"b', '"a""b"'],
            ['avg', '"{{axis}}"', 'TIME', '"TIME"'],
            ['value', '"{{axis}}"', 'OD-1', '"OD-1"'],
            ['first', '{{axis}}', 'OD-1', '"OD-1"'],
            ['last', '{{axis}}', 'TIME', 'TIME'],
        ])('validates %s with %s set to %s after one second', async (aggregator, time, value, axis) => {
            const tableInfo = [...TABLE_ROWS, ['EVENT-TIME', 6], ['a"b', 6], ['OD-1', 20, 0, 3, 16777216], ['READING', 20]];
            const form = createBlockInfo({ time, tableInfo, aggregator, useCustom, values: [{ id: 'v', aggregator, value: 'VALUE', alias: '' }] });
            const sql = await validateFullSql({ ...form, customFullTyping: enterFullTyping(form) }, [...variables, { key: '{{axis}}', use: { value } }]);
            if (aggregator === 'first' || aggregator === 'last') expect(sql).toContain(`${axis} AS RAW_TIME, READING AS VALUE`);
            if (value === 'OD-1') {
                expect(sql).toContain(`(${axis} / (CASE 'min'`);
                expect(sql).toContain(`WHERE (${axis} BETWEEN 1700000000000000 AND 1700000000000000)`);
            } else {
                expect(sql).toContain(`DATE_BIN('day', 20, ${axis})`);
                expect(sql).toContain(`WHERE (${axis} BETWEEN FROM_TIMESTAMP(1700000000000000) AND FROM_TIMESTAMP(1700000000000000))`);
            }
        });

        test.each([
            ['value', 'VALUE', ', (READING) AS VALUE'],
            ['avg', 'avg(VALUE)', ', READING AS VALUE'],
            ['first', 'first(RAW_TIME, VALUE)', ', TS AS RAW_TIME, READING AS VALUE'],
            ['last', 'last(RAW_TIME, VALUE)', ', TS AS RAW_TIME, READING AS VALUE'],
            ['count(*)', 'COUNT(*)', ''],
        ])('keeps generated %s names aligned with the chart and export', async (aggregator, outer, columns) => {
            const metric = { aggregator, value: aggregator === 'count(*)' ? '' : 'VALUE', alias: '', jsonKey: '' };
            const form = createBlockInfo({ ...metric, useCustom, values: [{ id: 'v', ...metric }], tableInfo: [...TABLE_ROWS, ['TS', 6], ['READING', 20]] });
            const sql = await validateFullSql({ ...form, customFullTyping: enterFullTyping(form) }, variables);
            expect(sql).toContain(`SELECT TIME, ${outer} AS 'SERIES(0)' FROM (SELECT TO_TIMESTAMP(CASE 'min' WHEN 'day' THEN DATE_BIN('day', 20, TS)`);
            expect(sql).toContain(`AS TIME${columns} FROM SYS.TAG WHERE (TS BETWEEN FROM_TIMESTAMP(1700000000000000) AND FROM_TIMESTAMP(1700000000000000))`);
        });
    });

    test.each(['generated', 'edited', 'stale flag'])('delayed validation resolves operations once and preserves %s SQL', async mode => {
        const variables = [{ key: '{{op}}', use: { value: '>' } }, { key: '{{agg}}', use: { value: 'max' } }];
        const form = createBlockInfo({ useCustom: true, values: [{ id: 'v', value: 'VALUE', aggregator: '{{agg}}', alias: '' }],
            filter: [
                { id: 'tag', column: 'NAME', operator: '=', value: 'T1', useFilter: true },
                { id: 'limit', column: 'VALUE', operator: '{{op}}', value: '5', useFilter: true },
            ] });
        const edited = { use: true, dirty: mode === 'edited', text: 'SELECT TIME, VALUE FROM SYS.TAG WHERE VALUE {{op}} 9 LIMIT 1' };
        const sql = await validateFullSql({ ...form, customFullTyping: mode === 'generated' ? enterFullTyping(form) : edited }, variables);
        if (mode === 'generated') {
            expect(sql).toContain('max(VALUE)');
            expect(sql).toContain("NAME = 'T1' AND VALUE > 5");
        } else expect(sql).toBe('SELECT TIME, VALUE FROM SYS.TAG WHERE VALUE > 9 LIMIT 1');
    });

    test.each([false, true])('updates series control names and deletion reason (linked = %s)', async (linked) => {
        const block = createBlockInfo({ isVisible: !linked });
        const option = {
            type: 'Line',
            blockList: linked ? [block, createBlockInfo({ id: 'other' })] : [block],
            transformBlockList: linked ? [{ selectedBlockIdxList: [0] }] : [],
        };
        render(
            <RecoilRoot>
                <Block pBlockInfo={block} pPanelOption={option} pVariables={[]} pTableList={TABLE_LIST} pType="modify"
                    pGetTables={jest.fn()} pSetPanelOption={jest.fn()} pBlockOrder={0} pBlockCount={{ addable: true }} />
            </RecoilRoot>
        );
        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        try {
            for (const language of ['en', 'ko', 'en']) {
                await act(async () => { await i18n.changeLanguage(language); });
                const ko = language === 'ko';
                expect(screen.getByTestId('formula-toggle')).toHaveAccessibleName(ko ? '수식' : 'Formula');
                expect(screen.getByText(ko ? '수식 입력' : 'Enter formula')).toBeInTheDocument();
                expect(screen.getByTestId('visibility-toggle')).toHaveAccessibleName(linked ? (ko ? '계열 표시' : 'Show series') : (ko ? '계열 숨기기' : 'Hide series'));
                expect(screen.getByTestId('fold-toggle')).toHaveAccessibleName(ko ? '펼치기' : 'Expand');
                const remove = screen.getByTestId('delete');
                expect(remove).toHaveAccessibleName(ko ? '계열 삭제' : 'Delete series');
                expect(remove).toBeDisabled();
                const reason = linked ? (ko ? /변환에서 이 계열/ : /a transform uses this series/) : (ko ? /계열이 하나 이상/ : /at least one series/);
                expect(screen.getByText(reason)).toBeInTheDocument();
            }
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    test('keeps mixed axes out of the panel and shows the translated explanation', async () => {
        const warn = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
        const block = createBlockInfo();
        const numeric = createBlockInfo({ id: 'distance', time: 'DIST', timeBaseTime: true, timeType: 20 });
        const option = { type: 'Line', blockList: [block, numeric], transformBlockList: [] };
        const saved = structuredClone(option);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            render(
                <RecoilRoot>
                    <Block pBlockInfo={block} pPanelOption={option} pVariables={[]} pTableList={TABLE_LIST} pType="modify"
                        pGetTables={jest.fn()} pSetPanelOption={jest.fn()} pBlockOrder={0} pBlockCount={{ addable: true }} />
                </RecoilRoot>
            );
            await waitFor(() => expect(warn).toHaveBeenCalledWith(i18n.t('tag-bridge.mixed-axis.error'), { content: expect.anything(), testId: 'dashboard-panel-editor-toast' }));
            expect(option).toEqual(saved);
        } finally {
            warn.mockRestore();
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('can return to selecting without deleting an edited query', async () => {
        const setPanelOption = jest.fn();
        const blockInfo = createBlockInfo({
            customFullTyping: { use: true, text: 'SELECT edited', dirty: true },
        });
        renderBlock(blockInfo, TABLE_LIST, 'Line', setPanelOption);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        setPanelOption.mockClear();

        const switchButton = screen.getByRole('button', { name: 'Switch to selecting' });
        expect(switchButton).toBeEnabled();
        fireEvent.click(switchButton);

        const updatePanel = setPanelOption.mock.calls[0][0];
        const nextPanel = updatePanel({ type: 'Line', blockList: [blockInfo] });
        expect(nextPanel.blockList[0].customFullTyping).toEqual({ use: false, text: 'SELECT edited', dirty: true });
    });
});

describe('Block column load', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    // The columns arrive after the user may already have typed into the block (a new series' tag).
    const columnUpdate = async (setPanelOption: jest.Mock) => {
        await waitFor(() => expect(setPanelOption.mock.calls.some(([aUpdate]) => typeof aUpdate === 'function')).toBe(true));
        return setPanelOption.mock.calls.map(([aUpdate]) => aUpdate).filter((aUpdate) => typeof aUpdate === 'function').at(-1);
    };

    test('keeps what was typed while the columns were loading', async () => {
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        const setPanelOption = jest.fn();
        renderBlock({ tableInfo: [], tag: '' }, TABLE_LIST, 'Line', setPanelOption);

        const update = await columnUpdate(setPanelOption);
        const typed = createBlockInfo({ tableInfo: [], tag: 'typed-tag' });
        const next = update({ type: 'Line', blockList: [typed], transformBlockList: [] });

        expect(next.blockList[0].tag).toBe('typed-tag');
        expect(next.blockList[0].tableInfo).toEqual(TABLE_ROWS);
    });

    test('leaves a block that moved to another table meanwhile alone', async () => {
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        const setPanelOption = jest.fn();
        renderBlock({ tableInfo: [], tag: '' }, TABLE_LIST, 'Line', setPanelOption);

        const update = await columnUpdate(setPanelOption);
        const moved = createBlockInfo({ table: 'OTHER', tableInfo: [] });
        const next = update({ type: 'Line', blockList: [moved], transformBlockList: [] });

        expect(next.blockList[0]).toBe(moved);
    });
});

const getTableRow = () => {
    const row = screen.getByText('Table').closest('.page-dp-row');
    expect(row).not.toBeNull();
    return row as HTMLElement;
};

describe('Block virtual stat table layout', () => {
    beforeEach(() => {
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        jest.mocked(getVirtualTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    test('shows Value field beside Table only once for virtual stat tables', async () => {
        renderBlock({
            table: 'V$TAG_STAT',
            useCustom: true,
        });

        await waitFor(() => expect(getVirtualTableInfo).toHaveBeenCalled());

        expect(screen.queryByText('Time field')).not.toBeInTheDocument();
        expect(within(getTableRow()).getByText('Value field')).toBeInTheDocument();
        expect(screen.getAllByText('Value field')).toHaveLength(1);
    });

    test('keeps Time field beside Table for normal tables', async () => {
        renderBlock();

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());

        expect(within(getTableRow()).getByText('Time field')).toBeInTheDocument();
    });

    test('does not show the moved virtual stat Value field in full typing mode', async () => {
        renderBlock({
            table: 'V$TAG_STAT',
            useCustom: true,
            customFullTyping: {
                use: true,
                text: 'select * from V$TAG_STAT',
            },
        });

        await waitFor(() => expect(getVirtualTableInfo).toHaveBeenCalled());

        expect(screen.queryByText('Value field')).not.toBeInTheDocument();
        expect(screen.queryByText('Time field')).not.toBeInTheDocument();
    });
});

/**
 * Since v8.7 a table-list row names its table in full — `database.owner.table` — because a
 * shorter name resolves against whichever database the session is in, and a server can now hold
 * several. Two things in this panel were written when that was not true.
 */
describe('Block resolves its row against fully qualified table names', () => {
    // One tag table in MACHBASEDB, exactly as parseDashboardTables now emits it. Index 1 is the
    // owner, 3 the qualified name, 6 the database id (text, since a mounted id overflows a
    // JavaScript number).
    const V87_TABLE_LIST = [['MACHBASEDB', 'SYS', 1, 'MACHBASEDB.SYS.TAG', 6, 0, '1']];

    beforeEach(() => {
        resetCurrentDatabase();
        setDatabases([{ id: '1', name: 'MACHBASEDB', kind: 'ACTIVE', accessMode: 'READ_WRITE', isDefault: true }]);
        setCurrentDatabase({ id: '1', name: 'MACHBASEDB' });
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        jest.mocked(getVirtualTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
    });

    afterEach(() => {
        resetCurrentDatabase();
        jest.clearAllMocks();
    });

    test('a qualified stat view is read on its own database and owner', async () => {
        // The bug this guards: the name was assembled as `owner.V$table_STAT` from a row that
        // already carried its database, giving `MACHBASEDB.V$SYS_STAT` — which the engine reads
        // as a user called MACHBASEDB and rejects with ERR-2080.
        renderBlock({ table: 'MACHBASEDB.SYS.V$TAG_STAT', useCustom: true }, V87_TABLE_LIST);

        await waitFor(() => expect(getVirtualTableInfo).toHaveBeenCalled());
        expect(getVirtualTableInfo).toHaveBeenCalledWith('1', 'V$TAG_STAT', 'SYS');
    });

    test('a qualified ordinary table finds its row', async () => {
        renderBlock({ table: 'MACHBASEDB.SYS.TAG' }, V87_TABLE_LIST);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('1', 1);
    });

    test('a config written before v8.7 still finds its row', async () => {
        // Saved dashboards hold whatever was unambiguous then — `TAG`, not the qualified name.
        // Rows are qualified now, so an exact comparison left those panels with no row at all
        // and therefore no column list.
        renderBlock({ table: 'TAG' }, V87_TABLE_LIST);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('1', 1);
    });

    test('a pre-v8.7 stat view name resolves too', async () => {
        renderBlock({ table: 'V$TAG_STAT', useCustom: true }, V87_TABLE_LIST);

        await waitFor(() => expect(getVirtualTableInfo).toHaveBeenCalled());
        expect(getVirtualTableInfo).toHaveBeenCalledWith('1', 'V$TAG_STAT', 'SYS');
    });

    test('a table the list does not carry is dropped rather than crashing the panel', async () => {
        // The row reads below the lookup are unguarded, so a stale config used to throw inside
        // a render and take the whole panel down with it.
        expect(() => renderBlock({ table: 'FACTORY_A.SYS.GONE' }, V87_TABLE_LIST)).not.toThrow();

        await waitFor(() => expect(getTableInfo).not.toHaveBeenCalled());
        expect(getVirtualTableInfo).not.toHaveBeenCalled();
    });
});

/**
 * An under-qualified name from a pre-v8.7 config no longer identifies one row on its own:
 * `ATABLE` exists in three databases on a test server, and `SYS.ATABLE` sits beside
 * `KEV.ATABLE` inside one of them. What the config *does* carry — its owner, and the database
 * the session is in — has to supply the missing parts, and when that still leaves a choice the
 * answer must be nothing rather than whichever row the engine happened to list first.
 */
describe('Block refuses to guess which row an ambiguous legacy name means', () => {
    const KEV_ROW = ['MACHBASEDB', 'KEV', 494, 'MACHBASEDB.KEV.ATABLE', 6, 0, '1'];
    const SYS_ROW = ['MACHBASEDB', 'SYS', 130, 'MACHBASEDB.SYS.ATABLE', 6, 0, '1'];
    const FACTORY_ROW = ['FACTORY_A', 'SYS', 291, 'FACTORY_A.SYS.ATABLE', 6, 0, '2'];
    const MOUNT_ROW = ['MOUNT_DDD', 'SYS', 130, 'MOUNT_DDD.SYS.ATABLE', 6, 0, '1073741825'];
    const LINE_B_ROW = ['LINE_B', 'SYS', 77, 'LINE_B.SYS.ATABLE', 6, 0, '3'];

    beforeEach(() => {
        resetCurrentDatabase();
        setDatabases([
            { id: '1', name: 'MACHBASEDB', kind: 'ACTIVE', accessMode: 'READ_WRITE', isDefault: true },
            { id: '2', name: 'FACTORY_A', kind: 'ACTIVE', accessMode: 'READ_WRITE', isDefault: false },
            { id: '3', name: 'LINE_B', kind: 'ACTIVE', accessMode: 'READ_WRITE', isDefault: false },
            { id: '1073741825', name: 'MOUNT_DDD', kind: 'MOUNTED', accessMode: 'READ_ONLY', isDefault: false },
        ]);
        setCurrentDatabase({ id: '1', name: 'MACHBASEDB' });
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        jest.mocked(getVirtualTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
    });

    afterEach(() => {
        resetCurrentDatabase();
        jest.clearAllMocks();
    });

    test('the block’s own owner breaks a tie between two owners in one database', async () => {
        // KEV's row is listed first, so a plain `find` bound the panel to table 494 — another
        // user's table — while the data query still read SYS's.
        renderBlock({ table: 'ATABLE', userName: 'SYS' }, [KEV_ROW, SYS_ROW]);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('1', 130);
    });

    test('the session’s database breaks a tie between databases', async () => {
        renderBlock({ table: 'SYS.ATABLE', userName: 'SYS' }, [FACTORY_ROW, SYS_ROW]);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('1', 130);
    });

    test('a mounted row is never chosen over an active one', async () => {
        // A mounted database has no V$ catalogue at all — measured, V$TABLES carries no rows
        // for it — so binding the panel there reads no columns and leaves the stale ones up.
        renderBlock({ table: 'SYS.ATABLE', userName: 'SYS' }, [MOUNT_ROW, FACTORY_ROW]);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('2', 291);
    });

    test('two candidates outside this database resolve to no row at all', async () => {
        // Nothing left to break the tie with. `find` would answer with whichever row the
        // engine listed first — measured, that order is not stable across table names — and
        // binding a panel's columns to a different table than its data query reads is worse
        // than showing none.
        renderBlock({ table: 'SYS.ATABLE', userName: 'SYS' }, [FACTORY_ROW, LINE_B_ROW]);

        await waitFor(() => expect(getTableInfo).not.toHaveBeenCalled());
        expect(getVirtualTableInfo).not.toHaveBeenCalled();
    });

    test('one surviving active candidate is still unambiguous', async () => {
        renderBlock({ table: 'SYS.ATABLE', userName: 'SYS' }, [FACTORY_ROW]);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('2', 291);
    });

    test('a lone mounted candidate is not accepted either', async () => {
        // The `< 2` shortcut used to return before any filtering, so a single mounted row was
        // bound outright. That is not a harmless miss: M$SYS_COLUMNS *does* answer for a mount,
        // so the panel fills a plausible column list — and `ATABLE` is table id 130 in both
        // MACHBASEDB and a mount of it, so nothing about the wrong bind looks wrong.
        renderBlock({ table: 'SYS.ATABLE', userName: 'SYS' }, [MOUNT_ROW]);

        await waitFor(() => expect(getTableInfo).not.toHaveBeenCalled());
        expect(getVirtualTableInfo).not.toHaveBeenCalled();
    });

    test('an exact qualified name never reaches the tie-break', async () => {
        renderBlock({ table: 'FACTORY_A.SYS.ATABLE', userName: 'SYS' }, [KEV_ROW, SYS_ROW, FACTORY_ROW]);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(getTableInfo).toHaveBeenCalledWith('2', 291);
    });
});

describe('Block filter operator', () => {
    beforeEach(() => {
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        jest.mocked(getVirtualTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    const getFilterRow = () => {
        const row = screen.getByText('Filter').closest('.page-dp-row');
        expect(row).not.toBeNull();
        return row as HTMLElement;
    };

    // An expanded block never passed through the fold path that writes `in`, so its operator stayed
    // at the `''` the defaults seeded and the select drew empty - see dashboardFilterOperators.
    test('a blank stored operator still shows the default in the select', async () => {
        renderBlock({ useCustom: true, filter: [{ id: 'filter-1', column: 'NAME', operator: '', value: '', useFilter: false, useTyping: false, typingValue: '' }] });

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        expect(within(getFilterRow()).getByDisplayValue('=')).toBeInTheDocument();
    });

    // The blank operator was not only a blank control: `useFilter` stayed false, so the filter the
    // user typed was dropped from the WHERE clause with nothing said about it.
    test('typing a value turns the filter on and writes the operator back', async () => {
        const blockInfo = createBlockInfo({
            useCustom: true,
            filter: [{ id: 'filter-1', column: 'NAME', operator: '', value: '', useFilter: false, useTyping: false, typingValue: '' }],
        });
        // The updater reads the event target, which React resets on the next render - so apply it the
        // way the real state setter would, right when the component hands it over.
        let panelState: any = { blockList: [blockInfo] };
        const setPanelOption = jest.fn((aUpdater: any) => {
            panelState = typeof aUpdater === 'function' ? aUpdater(panelState) : aUpdater;
        });
        renderBlock(blockInfo, TABLE_LIST, 'Line', setPanelOption);

        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());

        const valueInput = getFilterRow().querySelectorAll('input')[2];
        fireEvent.change(valueInput, { target: { value: 'wave.sin' } });

        expect(panelState.blockList[0].filter[0]).toMatchObject({ column: 'NAME', operator: '=', value: 'wave.sin', useFilter: true });
    });
});

test('translates editing controls while preserving a typed SQL query', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        const setPanelOption = jest.fn();
        const block = createBlockInfo({ customFullTyping: { use: true, text: 'SELECT * FROM TAG', dirty: true } });
        renderBlock(block, TABLE_LIST, 'Line', setPanelOption);
        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        setPanelOption.mockClear();
        fireEvent.click(screen.getByRole('button', { name: '선택 방식으로 전환' }));
        const next = setPanelOption.mock.calls[0][0]({ type: 'Line', blockList: [block] });
        expect(next.blockList[0].customFullTyping).toEqual({ use: false, text: 'SELECT * FROM TAG', dirty: true });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

describe('Block editor draft', () => {
    afterEach(() => { jest.clearAllMocks(); });

    test.each([
        { change: 'table ID', db: 5, id: 57 },
        { change: 'database', db: 6, id: 18 },
        { change: 'same table', db: 5, id: 18 },
        { change: 'pending conversion', db: 5, id: 57 },
    ])('refreshes converted stat columns after a new catalog ($change)', async ({ change, db, id }) => {
        const catalog = (database: number, table: number) => [['F', 'SYS', table, 'F.SYS.X', 6, 0, database]];
        const columns = (value: string) => [...TABLE_ROWS.slice(0, 2), [value, 20, 8, 2, 33554432]];
        const old = { success: true, data: { rows: columns('OLD_VAL') } };
        const fresh = { success: true, data: { rows: columns('NEW_VAL') } };
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        jest.mocked(getTableInfo).mockClear().mockResolvedValue(fresh as any).mockImplementationOnce(async () => {
            if (change === 'pending conversion') await pending;
            return old as any;
        });
        const original = createBlockInfo({ table: 'F.SYS.V$X_STAT', userName: 'SYS', tag: 'TAG1' });
        const panel = { id: 'p', type: 'Pie', blockList: [original], transformBlockList: [] };
        const board = { id: 'd', type: 'dsh', name: 'chart.dsh', dashboard: { panels: [panel] } };
        let session!: ReturnType<typeof useEditorDraftSession>;
        let dialog!: ReturnType<typeof useTabDialog>;
        function Draft() {
            const [tables, setTables] = useState(() => catalog(5, 18));
            dialog = useTabDialog('d', false, true);
            session = useEditorDraftSession(dialog, { status: 'ready', tables });
            useEffect(() => {
                session.sync(panel);
                session.selectBuiltIn('Line', 'edit');
            }, []);
            if (!session.rows.panel.type) return null;
            return <CreatePanelFooter pType="edit" pTableList={tables} pVariables={[]} pGetTables={() => setTables(catalog(db, id))}
                pPanelOption={session.rows.panel} pSetPanelOption={session.edit} session={session} />;
        }
        render(<TabsTestRoot initialBoards={[board] as any}><Draft /></TabsTestRoot>);
        await waitFor(() => expect(getTableInfo).toHaveBeenCalledWith(5, 18));
        if (change === 'pending conversion') expect(session.ready()).toBe(false);
        else {
            await waitFor(() => expect(session.rows.panel.blockList[0].value).toBe('OLD_VAL'));
            expect(session.ready()).toBe(true);
        }
        expect(getTableInfo).toHaveBeenCalledTimes(1);
        await act(async () => { fireEvent.click(screen.getByTestId('table-refresh')); });
        await act(async () => { release(); });
        expect(jest.mocked(getTableInfo).mock.calls).toEqual([[5, 18], [db, id]]);
        expect(session.ready()).toBe(true);
        expect(session.rows.panel.blockList[0]).toMatchObject({ table: 'F.SYS.X', value: 'NEW_VAL', tag: 'TAG1', tableInfo: fresh.data.rows });
        expect(screen.queryByDisplayValue('OLD_VAL')).toBeNull();
        act(() => {
            const saved = commitPanel(dialog, session.rows.panel, 'p');
            expect(saved.status).toBe('committed');
            if (saved.status === 'committed') expect(JSON.stringify(saved.nextBoard.dashboard.panels[0])).not.toContain('OLD_VAL');
        });
        expect(original.table).toBe('F.SYS.V$X_STAT');
        expect(original.tableInfo).toEqual(TABLE_ROWS);
    });

    test.each(['Gauge', 'Pie', 'Liquid fill'])('%s repairs a tag value exactly once', async type => {
        const block = createBlockInfo({ aggregator: 'value', values: [{ id: 'v', value: 'VALUE', aggregator: 'value' }] });
        // A bare "ready" without a conversion source still needs a lookup.
        jest.mocked(getTableInfo).mockRejectedValueOnce(new CanceledError('cancelled'));
        const sync = jest.fn();
        function Draft() {
            const [panel, setPanel] = useState({ type, blockList: [block] });
            sync.mockImplementation(update => {
                // Bound a broken effect so a regression fails instead of hanging the suite.
                if (sync.mock.calls.length <= 3) setPanel(update);
            });
            return <Block pBlockInfo={panel.blockList[0]} pPanelOption={panel} pTableList={TABLE_LIST} conversion="ready" pVariables={[]}
                pGetTables={jest.fn()} pSetPanelOption={jest.fn()} syncPanel={sync} pBlockOrder={0} pBlockCount={{ addable: true }} />;
        }
        await act(async () => { render(<RecoilRoot><Draft /></RecoilRoot>); });
        expect(getTableInfo).toHaveBeenCalledTimes(1);
        expect(sync).toHaveBeenCalledTimes(1);
        const repair = sync.mock.calls[0][0];
        const fixed = repair({ type, blockList: [block] });
        expect(fixed.blockList[0]).toMatchObject({ aggregator: 'last', values: [{ aggregator: 'last' }] });
        expect(repair(fixed)).toBe(fixed);
        expect(screen.getByDisplayValue('last')).toBeInTheDocument();
        expect(block.aggregator).toBe('value');
    });

    test.each([
        { useCustom: false, table: 'TAG' },
        { useCustom: true, table: 'TAG' },
        { useCustom: true, table: 'V$TAG_STAT' },
    ])('protects a JSON draft before blur (expanded $useCustom, $table)', async ({ useCustom, table }) => {
        const rows = [...TABLE_ROWS, ['DOC', 61, 0, 3, 0]];
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows } } as any);
        jest.mocked(getVirtualTableInfo).mockResolvedValue({ data: { rows } } as any);
        const value = { id: 'json', value: 'DOC', jsonKey: '$.old', aggregator: 'avg' };
        const block = createBlockInfo({ table, useCustom, value: 'DOC', jsonKey: '$.old', values: [value] });
        const board = { id: 'd', type: 'dsh', path: '/docs/', name: 'edit.dsh', dashboard: { panels: [] } };
        let session!: ReturnType<typeof useEditorDraftSession>;
        let store!: ReturnType<typeof useTabsRuntimeStore>;
        let approve!: ReturnType<typeof useExternalOverwrite>;
        function Draft() {
            const dialog = useTabDialog('d', false, true);
            store = useTabsRuntimeStore();
            session = useEditorDraftSession(dialog, { status: 'ready', tables: TABLE_LIST });
            approve = useExternalOverwrite();
            useEffect(() => {
                session.sync({ type: table === 'TAG' ? 'Line' : 'Gauge', blockList: [block], transformBlockList: [] });
            }, []);
            if (!session.rows.panel.type) return null;
            return <CreatePanelFooter pType="edit" pTableList={TABLE_LIST} pVariables={[]} pGetTables={jest.fn()}
                pPanelOption={session.rows.panel} pSetPanelOption={session.edit} session={session} />;
        }
        render(<TabsTestRoot initialBoards={[board] as any}><Draft /></TabsTestRoot>);
        const input = await screen.findByDisplayValue('old');
        const overwrite = approve(board.path, board.name, true);
        const committed = () => {
            const row = session.rows.panel.blockList[0];
            return (useCustom ? row.values[0] : row).jsonKey;
        };
        const before = committed();
        expect(before).toBe(normalizeJsonPath('$.old'));
        expect(hasDirtyPanel(store, board.id)).toBe(false);
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'new' } });
        expect(input).toHaveValue('new');
        expect(committed()).toBe(before);
        expect(hasDirtyPanel(store, board.id)).toBe(true);
        act(() => overwrite({ dashboard: { panels: [] } }));
        expect(store.getState().order).toContain(board.id);
        expect(input).toHaveValue('new');
        const toggle = within(input.parentElement!).getByRole('button');
        fireEvent.mouseDown(toggle);
        fireEvent.blur(input);
        expect(toggle.isConnected).toBe(true);
        fireEvent.mouseUp(toggle);
        fireEvent.click(toggle);
        expect(input).toHaveAttribute('aria-expanded', 'true');
        expect(committed()).toBe(normalizeJsonPath('$.new'));
        expect(value.jsonKey).toBe('$.old');
        fireEvent.click(toggle);
        fireEvent.change(input, { target: { value: 'stale' } });
        act(() => session.sync((panel: any) => ({ ...panel, blockList: panel.blockList.map((row: any) => useCustom
            ? { ...row, values: [{ ...row.values[0], jsonKey: '[external]' }] }
            : { ...row, jsonKey: '[external]' }) })));
        expect(input).toHaveValue('external');
        fireEvent.blur(input);
        expect(committed()).toBe('[external]');
    });

    test.each([false, true])('typing a fixed stat view preserves the tag and queues conversion (expanded %s)', async useCustom => {
        const block = createBlockInfo({ useCustom, tag: 'TAG1' });
        const setPanel = jest.fn();
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: TABLE_ROWS } } as any);
        renderBlock(block, TABLE_LIST, 'Gauge', setPanel);
        await waitFor(() => expect(getTableInfo).toHaveBeenCalled());
        setPanel.mockClear();
        fireEvent.change(screen.getByTestId('table'), { target: { value: 'F.SYS.V$X_STATION_STAT' } });
        const panel = setPanel.mock.calls[0][0]({ type: 'Gauge', blockList: [block] });
        expect(panel.blockList[0]).toMatchObject({ customTable: true, table: 'F.SYS.V$X_STATION_STAT', tag: 'TAG1' });
        const typed = reduceRows(emptyRows(), { type: 'panel', panel });
        const switched = reduceRows(typed, { type: 'panel', panel: { ...panel, type: 'Line' } });
        expect(switched.keys[0].conversion).toBe('awaiting-tables');
    });
});

describe('Geomap JSON key targeting', () => {
    afterEach(() => { jest.clearAllMocks(); });
    const rows = [...TABLE_ROWS, ['DOC', 61, 0, 3, 0]];
    const refreshCases = ['success', 'HTTP 500', 'network', 'cancel', 'empty'].flatMap(response =>
        ['unique', 'duplicate', undefined, 0].flatMap(id =>
            (response === 'success' ? [false] : [false, true]).map(retry => ({ response, id, retry }))));
    test.each(refreshCases)('saves a pending JSON key through a delayed $response table refresh with id $id (retry $retry)', async ({ response, id, retry }) => {
        let finish!: () => void;
        const success = () => ({ success: true, data: { rows: structuredClone(rows) } } as any);
        jest.mocked(getTableInfo).mockResolvedValue(success())
            .mockResolvedValueOnce(success())
            .mockImplementationOnce(() => new Promise((resolve, reject) => {
                finish = () => {
                    if (response === 'cancel') reject(new CanceledError('cancelled'));
                    else if (response === 'empty') resolve({ success: true, data: { rows: [] } } as any);
                    else if (response === 'network') resolve(new Error('Network Error') as any);
                    else if (response === 'HTTP 500') resolve({ status: 500, data: { success: false, reason: 'failed' } } as any);
                    else resolve(success());
                };
            }));
        const values = ['one', 'two'].map(key => ({
            ...(id !== undefined && { id: id === 'unique' ? key : id }), value: 'DOC', jsonKey: normalizeJsonPath(key), aggregator: 'value',
        }));
        const block = createBlockInfo({ useCustom: true, value: 'DOC', jsonKey: '[base]', values });
        const panel = { id: 'map', type: 'Geomap', blockList: [block], transformBlockList: [] };
        const board = { id: 'd', type: 'dsh', name: 'map.dsh', dashboard: { panels: [panel] } };
        let session!: ReturnType<typeof useEditorDraftSession>;
        let dialog!: ReturnType<typeof useTabDialog>;
        const edit = jest.fn((update: any) => session.edit(update));
        function Draft() {
            const [tables, setTables] = useState(TABLE_LIST);
            dialog = useTabDialog('d', false, true);
            session = useEditorDraftSession(dialog, { status: 'ready', tables });
            useEffect(() => { session.sync(panel); }, []);
            if (!session.rows.panel.type) return null;
            return <CreatePanelFooter pType="edit" pTableList={tables} pVariables={[]} pGetTables={() => setTables(structuredClone(tables))}
                pPanelOption={session.rows.panel} pSetPanelOption={edit} session={session} />;
        }
        render(<TabsTestRoot initialBoards={[board] as any}><Draft /></TabsTestRoot>);
        const input = await screen.findByDisplayValue('one');
        fireEvent.click(screen.getByTestId('table-refresh'));
        await waitFor(() => expect(getTableInfo).toHaveBeenCalledTimes(2));
        act(() => input.focus());
        fireEvent.change(input, { target: { value: 'NEW' } });
        await act(async () => { finish(); });
        expect(input).toBeInTheDocument();
        expect(input).toHaveFocus();
        expect(input).toHaveValue('NEW');
        expect(session.ready()).toBe(true);
        if (retry) {
            await act(async () => { fireEvent.click(screen.getByTestId('table-refresh')); });
            expect(getTableInfo).toHaveBeenCalledTimes(3);
        }
        expect(session.rows.panel.blockList[0].values).toEqual(values);
        expect(screen.getByDisplayValue('NEW')).toBe(input);
        expect(input).toHaveFocus();
        expect(edit).not.toHaveBeenCalled();
        act(() => input.blur());
        expect(edit).toHaveBeenCalledTimes(1);
        if (response === 'empty' && !retry) expect(screen.queryByTestId('json-key')).toBeNull();
        act(() => {
            const result = commitPanel(dialog, session.rows.panel, 'map');
            expect(result.status).toBe('committed');
            if (result.status === 'committed') {
                expect(result.nextBoard.dashboard.panels[0].blockList[0].values).toEqual([{ ...values[0], jsonKey: '[NEW]' }, values[1]]);
            }
        });
        expect(values[0].jsonKey).toBe('[one]');
    });

    test.each(['table', 'table ID', 'database', 'revision', 'empty', 'removed'])('drops old JSON columns on a successful change or a new source (%s)', async change => {
        let finish!: () => void;
        const setPanel = jest.fn();
        jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows } } as any)
            .mockImplementationOnce(() => new Promise(resolve => {
                finish = () => resolve(change === 'empty' || change === 'removed'
                    ? { success: true, data: { rows: change === 'empty' ? [] : TABLE_ROWS } } as any
                    : { status: 500 } as any);
            }));
        const block = createBlockInfo({ useCustom: true, values: [{ value: 'DOC', jsonKey: '[one]', aggregator: 'value' }] });
        const renderRow = (refresh: boolean) => {
            const table = refresh && change === 'table' ? 'OTHER' : 'TAG';
            const row = { ...block, table };
            const tables = [['MACHBASEDB', 'MACHBASEDB', refresh && change === 'table ID' ? 2 : 1, table, 6, 0, refresh && change === 'database' ? 2 : -1]];
            return <RecoilRoot><Block pBlockInfo={row} pPanelOption={{ type: 'Geomap', blockList: [row] }} pTableList={tables}
                tableRevision={refresh && change === 'revision' ? 1 : 0} pGetTables={jest.fn()} pVariables={[]}
                pSetPanelOption={setPanel} pBlockOrder={0} pBlockCount={{ addable: true }} /></RecoilRoot>;
        };
        const view = render(renderRow(false));
        const input = await screen.findByDisplayValue('one');
        const calls = setPanel.mock.calls.length;
        view.rerender(renderRow(true));
        if (change === 'empty' || change === 'removed') expect(input).toBeInTheDocument();
        else expect(screen.queryByTestId('json-key')).toBeNull();
        await act(async () => { finish(); });
        expect(screen.queryByTestId('json-key')).toBeNull();
        if (change === 'empty') {
            expect(setPanel).toHaveBeenCalledTimes(calls);
            expect(block.values[0].jsonKey).toBe('[one]');
        }
    });

    test('a failed stat view refresh keeps the current JSON input even if the error response contains rows', async () => {
        jest.mocked(getVirtualTableInfo).mockResolvedValueOnce({ success: true, data: { rows } } as any)
            .mockResolvedValueOnce({ status: 500, data: { rows: [] } } as any)
            .mockResolvedValueOnce({ success: false, data: { rows: [] } } as any);
        const block = createBlockInfo({ table: 'V$TAG_STAT', useCustom: true, values: [{ value: 'DOC', jsonKey: '[one]', aggregator: 'avg' }] });
        const renderRow = () => <RecoilRoot><Block pBlockInfo={block} pPanelOption={{ type: 'Gauge', blockList: [block] }}
            pTableList={structuredClone(TABLE_LIST)} pGetTables={jest.fn()} pVariables={[]}
            pSetPanelOption={jest.fn()} pBlockOrder={0} pBlockCount={{ addable: true }} /></RecoilRoot>;
        const view = render(renderRow());
        const input = await screen.findByDisplayValue('one');
        fireEvent.change(input, { target: { value: 'NEW' } });
        for (const calls of [2, 3]) {
            await act(async () => { view.rerender(renderRow()); });
            expect(getVirtualTableInfo).toHaveBeenCalledTimes(calls);
            expect(screen.getByDisplayValue('NEW')).toBe(input);
        }
    });

    for (const mode of ['select', 'blur']) test.each(['duplicate', undefined, 0])('edits just one value by ' + mode + ' with id %s', async id => {
        const rows = [...TABLE_ROWS, ['DOC', 61, 0, 3, 0]];
        jest.mocked(getTableInfo).mockResolvedValue({ data: { rows } } as any);
        jest.mocked(fetchDashboardJsonColumnSamples).mockResolvedValue({ data: { rows: [['{"NEW":1}']] } } as any);
        const values = ['one', 'two'].map(key => ({ id, value: 'DOC', jsonKey: normalizeJsonPath(key), aggregator: 'value' }));
        const block = createBlockInfo({ useCustom: true, value: 'DOC', jsonKey: '[base]', values });
        const setPanel = jest.fn();
        renderBlock(block, TABLE_LIST, 'Geomap', setPanel);
        const input = await screen.findByDisplayValue('one');
        setPanel.mockClear();
        if (mode === 'blur') {
            fireEvent.change(input, { target: { value: 'NEW' } });
            expect(screen.getByDisplayValue('two')).toBeInTheDocument();
            fireEvent.blur(input);
        } else {
            fireEvent.click(within(input.parentElement!).getByRole('button'));
            fireEvent.click(await screen.findByRole('option', { name: 'NEW' }));
        }
        const update = setPanel.mock.calls.at(-1)![0];
        const before = { type: 'Geomap', blockList: [block] };
        const [next] = update(before).blockList;
        expect(next.values).toEqual([{ ...values[0], jsonKey: '[NEW]' }, values[1]]);
        expect(next.jsonKey).toBe('[base]');
        for (const changed of [[values[1], values[0]], [{ ...values[0], value: 'OTHER' }], [{ ...values[0], jsonKey: '[external]' }]]) {
            const moved = { ...before, blockList: [{ ...block, values: changed }] };
            expect(update(moved)).toBe(moved);
        }
    });
});

test.each(['TAG1', ''])('manual expansion uses only the visible tag %p and retains the value settings', async tag => {
    const block = createBlockInfo({ tag, alias: 'speed', filter: [
        { id: 'hidden', value: 'OLD', useFilter: false, useTyping: true, typingValue: '  ' },
        { id: 'second', useFilter: true, value: 'OLD' },
    ] });
    jest.mocked(getTableInfo).mockResolvedValueOnce({ data: { rows: TABLE_ROWS } } as any);
    const set = jest.fn();
    await act(async () => { renderBlock(block, TABLE_LIST, 'Line', set); });
    set.mockClear();
    fireEvent.click(screen.getByTestId('fold-toggle'));
    const [next] = set.mock.calls[0][0]({ blockList: [block] }).blockList;
    expect(next).toMatchObject({ useCustom: true, tag: '', values: [{ alias: 'speed', aggregator: 'avg' }] });
    expect(next.filter).toEqual([expect.objectContaining({ id: 'hidden', useTyping: false, useFilter: !!tag,
        value: tag, typingValue: tag ? "NAME in ('TAG1')" : '' })]);
    expect(block.tag).toBe(tag);
});

test('a same-source empty response clears the editor column list without overwriting JSON values', async () => {
    const rows = [...TABLE_ROWS, ['DOC', 61, 0, 3, 0]];
    jest.mocked(getTableInfo).mockResolvedValueOnce({ data: { rows } } as any).mockResolvedValueOnce({ data: { rows: [] } } as any);
    const block = createBlockInfo({ useCustom: true, values: [{ value: 'DOC', jsonKey: '[one]', aggregator: 'value' }] });
    const panel = { id: 'map', type: 'Geomap', blockList: [block], transformBlockList: [] };
    const board = { id: 'd', type: 'dsh', name: 'map.dsh', dashboard: { panels: [panel] } };
    let session!: ReturnType<typeof useEditorDraftSession>;
    function Draft() {
        const [tables, setTables] = useState(TABLE_LIST);
        session = useEditorDraftSession(useTabDialog('d', false, true), { status: 'ready', tables });
        useEffect(() => { session.sync(panel); }, []);
        if (!session.rows.panel.type) return null;
        return <CreatePanelFooter pType="edit" pTableList={tables} pVariables={[]} pGetTables={() => setTables([...tables])}
            pPanelOption={session.rows.panel} pSetPanelOption={session.edit} session={session} />;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><Draft /></TabsTestRoot>);
    await screen.findByDisplayValue('one');
    await act(async () => { fireEvent.click(screen.getByTestId('table-refresh')); });
    expect(screen.queryByTestId('json-key')).toBeNull();
    expect(session.ready()).toBe(true);
    expect(session.rows.panel.blockList[0]).toMatchObject({ tableInfo: rows, values: block.values });
    expect(session.rows.panel.blockList[0].values[0].jsonKey).toBe('[one]');
    expect(block.tableInfo).toEqual(TABLE_ROWS);
});
