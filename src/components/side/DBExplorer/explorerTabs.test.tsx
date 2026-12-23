import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
    exitTabSession,
    SessionExitReason,
    useReadTabsTransaction,
    useTabRuntimeCommands,
    useTabTransaction,
    useTabPanels,
    useTabBoards,
    useSelectedTabId,
    type GBoardListType,
} from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { backupStatus, getTableInfo } from '@/api/repository/api';
import { fetchQuery } from '@/api/repository/database';
import { createTagAnalyzerBoardFromDatabaseSeries } from '@/components/tagAnalyzer/application/adapters';
import { Side } from '@/design-system/components';
import { BackupTableInfo, TableInfo } from './TableInfo';
import { DBTablePage } from './tablePage';
import { TableTypeOrderList } from './utils';

jest.mock('@/api/repository/api', () => ({
    getTableInfo: jest.fn(),
    backupStatus: jest.fn(),
    getColumnIndexInfo: jest.fn(async () => ({ data: { rows: [] } })),
    getRecordCount: jest.fn(async () => ({ success: true, data: { rows: [[1]] } })),
}));
jest.mock('@/api/repository/database', () => ({
    fetchQuery: jest.fn(async () => ({ svrState: false })),
    fetchTqlWithoutConsole: jest.fn(async () => ({ svrState: false })),
    fetchTqlQuery: jest.fn(async () => ({ svrState: true, svrData: { columns: ['_ID', 'NAME'], types: ['int64', 'string'], rows: [[1, 'SENSOR']] } })),
}));
jest.mock('@/components/tagAnalyzer/application/adapters', () => ({ createTagAnalyzerBoardFromDatabaseSeries: jest.fn() }));
jest.mock('@/design-system/components/Table/CommonTable', () => ({
    __esModule: true,
    default: ({ data, onRowAction, hideRowAction }: any) =>
        onRowAction && !hideRowAction ? <button onClick={() => onRowAction(data.rows[0])}>Analyze</button> : null,
}));

const a = ['MACHBASEDB', 'SYS', 1, 'A', 6, 0, -1, 15];
const b = ['MACHBASEDB', 'SYS', 2, 'B', 6, 0, -1, 15];
const tableList = { ...Object.fromEntries(TableTypeOrderList.map(type => [type, []])), tag: [a, b] };
const database = { dbName: 'MACHBASEDB', userList: [{ userName: 'SYS', total: 2, tableList }] };
const draft: GBoardListType = {
    id: 'draft', type: 'sql', name: 'draft.sql', code: 'select 1', savedCode: false, path: '', panels: [], range_bgn: '', range_end: '',
};
const columns = (base: string) => ({
    success: true,
    data: { rows: [['NAME', 5, 32, 0, 0], [base, 6, 8, 1, 0x01000000], ['VALUE', 20, 8, 2, 0]] },
});
let commands: ReturnType<typeof useTabRuntimeCommands>;
let read: ReturnType<typeof useReadTabsTransaction>;
let run: ReturnType<typeof useTabTransaction>;
const viewers = () => read.getBoards().filter(board => board.type === 'DataViewer');
const row = (name: string) => screen.getByTestId('db-table-MACHBASEDB.SYS.' + name);
const open = (source: 'tree' | 'detail', name: string) =>
    fireEvent.click(within(source === 'tree' ? row(name) : screen.getByTestId('db-table-detail')).getByRole('button', { name: 'Open Data Viewer' }));

function Explorer() {
    commands = useTabRuntimeCommands();
    read = useReadTabsTransaction();
    run = useTabTransaction();
    const panels = useTabPanels(useTabBoards());
    const selected = useSelectedTabId();
    return <>
        <Side.Root>
            <BackupTableInfo pValue={[]} pBackupRefresh={jest.fn()} />
            <TableInfo pValue={database} />
        </Side.Root>
        {panels.map(({ board }) => board.type === 'DBTable'
            ? <DBTablePage key={board.id} pCode={board} pIsActiveTab={board.id === selected} />
            : null)}
    </>;
}

async function setup(detail = a) {
    const table = { ...draft, id: 'table', type: 'DBTable', code: { curUserNm: 'SYS', tableInfo: detail } };
    await act(async () => {
        render(<TabsTestRoot initialBoards={[draft, table]} initialSelectedTab={table.id}><Explorer /></TabsTestRoot>);
    });
}

beforeEach(() => {
    localStorage.setItem('accessToken', 'test.' + btoa(JSON.stringify({ sub: 'SYS' })) + '.test');
    jest.mocked(getTableInfo).mockReset().mockResolvedValue(columns('BASE_B') as any);
    jest.mocked(fetchQuery).mockReset().mockResolvedValue({ svrState: false } as any);
});
afterEach(() => localStorage.removeItem('accessToken'));

function pauseColumns() {
    let resume!: () => void;
    jest.mocked(getTableInfo).mockImplementationOnce(() => new Promise(resolve => {
        resume = () => resolve(columns('BASE_A') as any);
    }));
    return () => act(async () => { resume(); });
}

test.each([
    ['tree', 'tree'], ['tree', 'detail'], ['detail', 'tree'], ['detail', 'detail'],
] as const)('%s에서 시작한 A의 응답이 %s에서 고른 B를 덮어쓰지 않는다', async (first, last) => {
    await setup(first === 'tree' && last === 'detail' ? b : a);
    const release = pauseColumns();
    open(first, 'A');
    expect(getTableInfo).toHaveBeenCalledWith('-1', '1');
    if (first === 'detail' && last === 'detail') await act(async () => { fireEvent.click(row('B')); });
    await act(async () => { open(last, 'B'); });
    const [current] = viewers();
    expect(current.code).toMatchObject({ tableName: 'B', timeColumn: 'BASE_B' });
    await release();
    expect(viewers()).toEqual([current]);
    expect(read.getSelectedTabId()).toBe(current.id);
    expect(read.getBoards()[0]).toEqual(draft);
});

test.each(['tree', 'detail'] as const)('%s에서 A를 기다리며 선택하고 편집한 SQL 초안을 유지한다', async source => {
    await setup();
    const release = pauseColumns();
    open(source, 'A');
    expect(getTableInfo).toHaveBeenCalledWith('-1', '1');
    act(() => {
        commands.selectTab(draft.id);
        commands.updateBoards(boards => boards.map(board => board.id === draft.id ? { ...board, code: 'select 42' } : board));
    });
    await release();
    expect(read.getSelectedTabId()).toBe(draft.id);
    expect(read.getBoards()[0]).toEqual({ ...draft, code: 'select 42' });
    expect(viewers()).toMatchObject([{ code: { tableName: 'A', timeColumn: 'BASE_A' } }]);
});

test('A의 요청 정리가 대기 중인 B의 선택 권한을 지우지 않는다', async () => {
    await setup();
    const releaseA = pauseColumns();
    const releaseB = pauseColumns();
    open('tree', 'A');
    open('tree', 'B');
    await releaseA();
    expect(viewers()).toHaveLength(0);
    await releaseB();
    expect(viewers()).toMatchObject([{ id: read.getSelectedTabId(), code: { tableName: 'B' } }]);
});

test('세션이 끝난 뒤 도착한 열 정보는 새 탭 목록을 바꾸지 않는다', async () => {
    await setup();
    const release = pauseColumns();
    open('tree', 'A');
    act(() => exitTabSession(SessionExitReason.Logout));
    const next = read.getStateSnapshot();
    await release();
    expect(read.getStateSnapshot()).toEqual(next);
    expect(viewers()).toHaveLength(0);
});

test('다른 탭에 갔다가 처음 탭으로 돌아와도 대기 중인 뷰어는 뒤에서 열린다', async () => {
    await setup();
    const release = pauseColumns();
    open('tree', 'A');
    act(() => {
        commands.selectTab(draft.id);
        commands.selectTab('table');
    });
    await release();
    expect(read.getSelectedTabId()).toBe('table');
    expect(viewers()).toMatchObject([{ code: { tableName: 'A' } }]);
});

test('뷰어를 닫으면 아직 도착하지 않은 새 표가 닫은 탭을 다시 열지 않는다', async () => {
    await setup();
    await act(async () => { open('tree', 'B'); });
    const id = viewers()[0].id;
    const release = pauseColumns();
    open('tree', 'A');
    act(() => commands.closeTab(id));
    const before = read.getStateSnapshot();
    await release();
    expect(read.getStateSnapshot()).toEqual(before);
    expect(viewers()).toHaveLength(0);
});

test('백업 상태를 기다리며 선택한 SQL 탭을 유지하며 백업 창은 한 번만 연다', async () => {
    await setup();
    let finish!: () => void;
    const status = { success: true, data: { type: 'database', path: 'archive' } };
    (backupStatus as jest.Mock).mockResolvedValue(status).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve(status);
    }));
    const backup = screen.getByRole('button', { name: 'Database backup' });
    fireEvent.click(backup);
    act(() => { commands.selectTab(draft.id); });
    await act(async () => { finish(); });
    expect(read.getSelectedTabId()).toBe(draft.id);
    const id = read.getBoards().find(board => board.type === 'backupdb')?.id;
    await act(async () => { fireEvent.click(backup); });
    expect(read.getBoards().filter(board => board.type === 'backupdb')).toMatchObject([{ id, code: { path: 'archive' } }]);
    expect(read.getSelectedTabId()).toBe(id);
});

test('A → B → B → A에서 같은 탭의 표 번호가 두 번만 증가한다', async () => {
    await setup();
    await act(async () => { open('tree', 'A'); });
    const id = viewers()[0].id;
    await act(async () => { open('tree', 'B'); });
    expect(read.getTabMeta(id)).toMatchObject({ remountRevision: 0, selectedTableRevision: 1 });
    await act(async () => { open('tree', 'B'); });
    expect(read.getTabMeta(id)?.selectedTableRevision).toBe(1);
    await act(async () => { open('tree', 'A'); });
    expect(viewers()).toMatchObject([{ id, code: { tableName: 'A' } }]);
    expect(read.getTabMeta(id)).toMatchObject({ remountRevision: 0, selectedTableRevision: 2 });
});

test('DBTable 상세는 같은 탭에서 A → B → A 교체를 구분한다', async () => {
    await setup();
    await act(async () => { fireEvent.click(row('B')); });
    await act(async () => { fireEvent.click(row('A')); });
    expect(read.getBoards()).toMatchObject([draft, { id: 'table', code: { tableInfo: a } }]);
    expect(read.getTabMeta('table')?.remountRevision).toBe(2);
});

// issue #1610 — folding a table changed the page to it
test('꺾쇠와 ← → 는 접고 펴기만 하고 보고 있는 표를 바꾸지 않는다', async () => {
    await setup(a);
    const opened = () => (read.getBoards()[1].code as any).tableInfo[3];
    const isOpen = (name: string) => row(name).getAttribute('aria-expanded');
    const arrow = (name: string) => row(name).querySelector('[data-side-fold]')!;
    const press = (name: string, key: string) => act(async () => { fireEvent.keyDown(row(name), { key }); });

    await act(async () => { fireEvent.click(arrow('B')); });
    expect([isOpen('B'), opened()]).toEqual(['true', 'A']);
    await press('B', 'ArrowLeft');
    expect([isOpen('B'), opened()]).toEqual(['false', 'A']);
    await press('B', 'ArrowRight');
    expect([isOpen('B'), opened()]).toEqual(['true', 'A']);

    // unfolded already, and another table is on screen: a press shows it and leaves it unfolded
    await act(async () => { fireEvent.click(row('B')); });
    expect([isOpen('B'), opened()]).toEqual(['true', 'B']);
    // the one on screen: a press folds it, another unfolds it
    await act(async () => { fireEvent.click(row('B')); });
    expect([isOpen('B'), opened()]).toEqual(['false', 'B']);
    await press('B', 'Enter');
    expect([isOpen('B'), opened()]).toEqual(['true', 'B']);
});

function provideDetailColumns() {
    (fetchQuery as jest.Mock).mockImplementation(async (sql: string) => {
        if (sql.includes('FROM M$SYS_COLUMNS')) return {
            svrState: true, svrData: {
                columns: ['NAME', 'TYPE', 'LENGTH', 'DESC'], types: ['string', 'int32', 'int32', 'int32'],
                rows: [['NAME', 5, 32, 0], ['BASE_B', 6, 8, 0x01000000], ['VALUE', 20, 8, 0]],
            },
        };
        return { svrState: true, svrData: { columns: ['CNT'], types: ['int64'], rows: sql.includes('COUNT(*)') ? [[1]] : [] } };
    });
}

test('상세에서 이미 읽은 열로 즉시 B를 열어도 목록의 늦은 A를 무효화한다', async () => {
    provideDetailColumns();
    await setup(b);
    await screen.findByText('Analyze');
    const release = pauseColumns();
    open('tree', 'A');
    open('detail', 'B');
    expect(getTableInfo).toHaveBeenCalledTimes(1);
    expect(viewers()).toMatchObject([{ code: { tableName: 'B', timeColumn: 'BASE_B' } }]);
    await release();
    expect(viewers()).toMatchObject([{ code: { tableName: 'B' } }]);
});

test.each(['A → B → A', '한 렌더에서 A → B → A', '닫기', '교체'])('분석을 기다리는 동안 DBTable %s 이후 도착한 결과를 버린다', async change => {
    provideDetailColumns();
    await setup();
    let finish!: () => void;
    const result = { ...draft, type: 'taz', id: 'analysis' };
    const analyze = createTagAnalyzerBoardFromDatabaseSeries as jest.Mock;
    analyze.mockReset().mockResolvedValue(result).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(result); }));
    fireEvent.click(await screen.findByText('Analyze'));
    expect(analyze).toHaveBeenCalledWith(expect.objectContaining({ table: 'MACHBASEDB.SYS.A', tag: 'SENSOR' }));
    if (change === '닫기') act(() => commands.closeTab('table'));
    else if (change === '교체') act(() => { commands.replaceTabById('table', draft); });
    else if (change.startsWith('한 렌더')) {
        await act(async () => {
            fireEvent.click(row('B'));
            fireEvent.click(row('A'));
        });
    } else {
        await act(async () => { fireEvent.click(row('B')); });
        await act(async () => { fireEvent.click(row('A')); });
    }
    await act(async () => { finish(); });
    expect(read.getBoards().filter(board => board.type === 'taz')).toHaveLength(0);
    if (change.endsWith('A → B → A')) {
        await act(async () => { fireEvent.click(screen.getByText('Analyze')); });
        expect(read.getBoards().filter(board => board.type === 'taz')).toHaveLength(1);
        expect(read.getSelectedTabId()).toMatch(/^s\d+-t\d+$/);
    }
});

test('닫힌 DBTable 상세에서 요청한 DataViewer는 열 목록이 늦게 와도 열리지 않는다', async () => {
    await setup();
    const release = pauseColumns();
    open('detail', 'A');
    act(() => commands.closeOtherTabs(draft.id));
    expect(read.getBoards()).toEqual([draft]);
    await release();
    expect(read.getBoards()).toEqual([draft]);
    expect(viewers()).toHaveLength(0);
});

test.each([
    ['DataViewer', false],
    ['DataViewer', true],
    ['backupdb', false],
    ['backupdb', true],
] as const)('%s 열기 중 카메라 탭 닫기(userAction=%s)는 자동 닫기에서만 선택을 유지한다', async (target, userAction) => {
    const cam = { ...draft, id: 'cam', type: 'camera', name: 'CAMERA: A', mode: 'edit', code: { camera_id: 'A' } };
    const existing = target === 'DataViewer'
        ? { ...draft, id: 'existing', type: 'DataViewer', name: 'DATA: A', code: { tableName: 'A' } }
        : { ...draft, id: 'existing', type: 'backupdb', name: 'DATABASE: backup', code: { path: '/old' } };
    await act(async () => {
        render(
            <TabsTestRoot initialBoards={[existing, draft, cam] as any} initialSelectedTab={cam.id}>
                <Explorer />
            </TabsTestRoot>
        );
    });

    let finish!: () => void;
    if (target === 'DataViewer') {
        jest.mocked(getTableInfo).mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve(columns('BASE_B') as any);
        }));
        open('tree', 'B');
    } else {
        jest.mocked(backupStatus).mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve({ success: true, data: { path: '/new' } } as any);
        }));
        fireEvent.click(screen.getByRole('button', { name: 'Database backup' }));
    }

    act(() => { run(tx => tx.closeTab(cam.id, userAction)); });
    expect(read.getSelectedTabId()).toBe(draft.id);

    await act(async () => { finish(); });
    expect(read.getSelectedTabId()).toBe(userAction ? draft.id : existing.id);
});
