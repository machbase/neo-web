import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot, TabsStateObserver } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import type { GBoardListType } from '@/features/tabs/runtime';
import { DBTablePage } from './tablePage';
import { fetchQuery, fetchTqlWithoutConsole } from '@/api/repository/database';
import { E_COLUMN_FLAG } from './utils';

jest.mock('@/api/repository/database', () => ({ fetchQuery: jest.fn(), fetchTqlWithoutConsole: jest.fn() }));

jest.mock('./metaTablePage', () => ({ MetaTablePage: () => null }));

it('translates app-generated column descriptions without translating equal server strings', async () => {
    const raw = { columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], rows: [
        ['TAG_COL', 5, 32, E_COLUMN_FLAG.TAGNAME], ['RAW_DESC', 5, 32, 'tag name'],
        ['TIME_COL', 6, 8, E_COLUMN_FLAG.BASETIME], ['VALUE_COL', 5, 8, E_COLUMN_FLAG.SUMMARIZED],
    ], types: [] };
    const before = JSON.stringify(raw);
    (fetchQuery as jest.Mock).mockImplementation(async (sql: string) => sql.includes('M$SYS_COLUMNS') ? { svrState: true, svrData: raw } : { svrState: false });
    (fetchTqlWithoutConsole as jest.Mock).mockResolvedValue({ svrState: false });
    try {
        render(<TabsTestRoot><DBTablePage pCode={{ code: { tableInfo: ['MACHBASEDB', 'SYS', 42, 'SQL_TAG', 6, 0, 1] } }} pIsActiveTab /></TabsTestRoot>);
        expect((await screen.findAllByText('tag name')).length).toBe(2);
        const calls = (fetchQuery as jest.Mock).mock.calls.length;
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('태그 이름')).toBeInTheDocument();
        expect(screen.getByText('tag name')).toBeInTheDocument();
        expect(screen.getByText('기준 시간')).toBeInTheDocument();
        expect(screen.getByText('집계 대상')).toBeInTheDocument();
        expect(JSON.stringify(raw)).toBe(before);
        expect(fetchQuery).toHaveBeenCalledTimes(calls);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('uses the original table and column roles when opening Data Viewer in Korean', async () => {
    // Non-default column order exposes a fallback to positions if translated descriptions leak into computation.
    const raw = { columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], rows: [
        ['VALUE_COL', 5, 8, E_COLUMN_FLAG.SUMMARIZED],
        ['TAG_COL', 5, 32, E_COLUMN_FLAG.TAGNAME],
        ['TIME_COL', 6, 8, E_COLUMN_FLAG.BASETIME],
    ], types: [] };
    (fetchQuery as jest.Mock).mockImplementation(async (sql: string) => sql.includes('M$SYS_COLUMNS') ? { svrState: true, svrData: raw } : { svrState: false });
    (fetchTqlWithoutConsole as jest.Mock).mockResolvedValue({ svrState: false });
    let boards: GBoardListType[] = [];
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(
            <TabsTestRoot>
                <DBTablePage pCode={{ code: { tableInfo: ['MACHBASEDB', 'SYS', 42, 'SQL_TAG', 6, 0, 1] } }} pIsActiveTab />
                <TabsStateObserver onChange={state => { boards = state.boards; }} />
            </TabsTestRoot>
        );
        expect(await screen.findByText('기준 시간')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '데이터 뷰어 열기' }));
        await waitFor(() => expect(boards.find(board => board.type === 'DataViewer')?.code).toMatchObject({
            dbName: 'MACHBASEDB', userName: 'SYS', tableName: 'SQL_TAG', databaseId: '1',
            tagColumn: 'TAG_COL', timeColumn: 'TIME_COL', valueColumn: 'VALUE_COL',
        }));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates the logical length warning while retaining byte values and column names', async () => {
    const raw = { columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], rows: [['SQL_COLUMN', 173, 32, 0]], types: [] };
    (fetchQuery as jest.Mock).mockImplementation(async (sql: string) => sql.includes('M$SYS_COLUMNS') ? { svrState: true, svrData: raw } : { svrState: false });
    (fetchTqlWithoutConsole as jest.Mock).mockResolvedValue({ svrState: false });
    try {
        render(<TabsTestRoot><DBTablePage pCode={{ code: { tableInfo: ['MACHBASEDB', 'SYS', 42, 'SQL_TAG', 6, 0, 1] } }} pIsActiveTab /></TabsTestRoot>);
        expect((await screen.findAllByText('logical LENGTH lookup failed. showing catalog lengths.')).length).toBeGreaterThan(0);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getAllByText('논리적 LENGTH를 조회하지 못해 카탈로그의 길이를 표시합니다.').length).toBeGreaterThan(0);
        expect(screen.getAllByText('SQL_COLUMN').length).toBeGreaterThan(0);
        expect(screen.getByText('vector[32]')).toBeInTheDocument();
        expect(screen.getByText('128')).toBeInTheDocument();
        expect(raw.rows).toEqual([['SQL_COLUMN', 173, 32, 0]]);
        await waitFor(() => expect(fetchQuery).toHaveBeenCalled());
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates partial length warnings without changing returned column data', async () => {
    const raw = { columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], rows: [['SQL_COLUMN', 5, 32, 0], ['VALUE_COL', 5, 64, 0]], types: [] };
    const logical = { columns: ['NAME', 'LENGTH'], rows: [['SQL_COLUMN', 12]], types: [] };
    (fetchQuery as jest.Mock).mockImplementation(async (sql: string) => sql.includes('M$SYS_COLUMNS') ? { svrState: true, svrData: raw } : { svrState: false });
    (fetchTqlWithoutConsole as jest.Mock).mockResolvedValue({ svrState: true, svrData: logical });
    try {
        render(<TabsTestRoot><DBTablePage pCode={{ code: { tableInfo: ['MACHBASEDB', 'SYS', 42, 'SQL_TAG', 6, 0, 1] } }} pIsActiveTab /></TabsTestRoot>);
        expect(await screen.findByText('some logical LENGTH values are unavailable. showing catalog lengths for those columns.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('일부 논리적 LENGTH를 조회하지 못해 해당 컬럼에 카탈로그의 길이를 표시합니다.')).toBeInTheDocument();
        expect(screen.getByText('SQL_COLUMN')).toBeInTheDocument();
        expect(screen.getByText('VALUE_COL')).toBeInTheDocument();
        expect(raw.rows).toEqual([['SQL_COLUMN', 5, 32, 0], ['VALUE_COL', 5, 64, 0]]);
        expect(logical.rows).toEqual([['SQL_COLUMN', 12]]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates locally formatted rollup and retention periods without changing server data', async () => {
    const rawColumns = { columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], rows: [['SQL_COLUMN', 5, 32, 0]], types: [] };
    const rollup = { columns: ['ROLLUP', 'SRC', 'INTERVAL', 'GAP', 'ENABLED', 'PREDICATE'], rows: [['SQL_ROLLUP', 'SQL_SOURCE', 3600000, 0, 0, '']], types: [] };
    const retention = { columns: ['POLICY', 'DURATION', 'INTERVAL', 'STATE', 'LAST_DELETED_TIME'], rows: [['SQL_POLICY', 86400, 3600, 'ACTIVE', 0]], types: [] };
    const beforeRollup = JSON.stringify(rollup);
    const beforeRetention = JSON.stringify(retention);
    (fetchQuery as jest.Mock).mockImplementation(async (sql: string) => sql.includes('M$SYS_COLUMNS') ? { svrState: true, svrData: rawColumns } : sql.includes('V$ROLLUP C') ? { svrState: true, svrData: rollup } : { svrState: false });
    (fetchTqlWithoutConsole as jest.Mock).mockImplementation(async (query: string) => query.includes('M$retention') ? { svrState: true, svrData: retention } : { svrState: false });
    try {
        render(<TabsTestRoot><DBTablePage pCode={{ code: { tableInfo: ['MACHBASEDB', 'SYS', 42, 'SQL_TAG', 6, 0, -1] } }} pIsActiveTab /></TabsTestRoot>);
        expect(await screen.findByText('SQL_POLICY')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByText('SQL_ROLLUP')).toBeInTheDocument());
        expect(screen.getAllByText('1h').length).toBeGreaterThan(0);
        const calls = (fetchQuery as jest.Mock).mock.calls.length;
        const tqlCalls = (fetchTqlWithoutConsole as jest.Mock).mock.calls.length;
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getAllByText('1시간').length).toBeGreaterThan(0);
        expect(screen.getByText('1일')).toBeInTheDocument();
        expect(JSON.stringify(rollup)).toBe(beforeRollup);
        expect(JSON.stringify(retention)).toBe(beforeRetention);
        expect(fetchQuery).toHaveBeenCalledTimes(calls);
        expect(fetchTqlWithoutConsole).toHaveBeenCalledTimes(tqlCalls);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
