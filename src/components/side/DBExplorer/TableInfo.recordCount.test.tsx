import i18n from '@/i18n';
// issue #1570 F-180 — Refresh also re-reads every table's record count. When that read failed the
// count was set to 0, so a lost connection made every table look emptied.

jest.mock('@/api/repository/api', () => ({
    getTableInfo: jest.fn(),
    getColumnIndexInfo: jest.fn(),
    getRecordCount: jest.fn(),
    unMountDB: jest.fn(),
    mountDB: jest.fn(),
    backupStatus: jest.fn(),
}));
jest.mock('@/utils/currentDatabaseState', () => ({ isMountedDatabaseName: () => false, normalizeDatabaseId: (a: any) => a }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys', isCurUserEqualAdmin: () => true }));

import { render, screen, act } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { TableInfo } from './TableInfo';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getRecordCount } from '@/api/repository/api';
import { formatRowCount } from './utils';

// row: DB_NM, USER_NM, TB_NM, TB_ID, TB_TYPE, …
const ROW = ['MACHBASEDB', 'SYS', 'T1', 1, 6, 0, 0, 0, 1];
const VALUE = {
    dbName: 'MACHBASEDB',
    tableLen: 1,
    userList: [{ userName: 'SYS', total: 1, tableList: { log: [], transaction: [], fixed: [], volatile: [], lookup: [], keyValue: [], tag: [ROW], view: [], exception: [] } }],
};
const COUNT = (n: number | string) => ({ success: true, data: { rows: [[n]] } });

beforeEach(() => jest.clearAllMocks());

const renderAt = (aRefresh: number) => (
    <RecoilRoot>
        <TableInfo pShowHiddenObj pValue={VALUE} pRefresh={aRefresh} pUpdate={jest.fn()} pContextMenu={jest.fn()} />
    </RecoilRoot>
);

test.each([
    ['network failure', Object.assign(new Error('Network Error'), { isAxiosError: true, name: 'AxiosError' })],
    ['HTTP 500', { status: 500, statusText: 'Internal Server Error', headers: {}, data: { success: false, reason: 'server busy' } }],
])('a count read that fails (%s) keeps the count shown', async (_label, aFailure) => {
    (getRecordCount as jest.Mock).mockResolvedValueOnce(COUNT(1204)).mockResolvedValueOnce(aFailure);
    const { rerender } = await act(async () => render(renderAt(0)));
    expect(screen.getByText('1.2K')).toBeInTheDocument();

    await act(async () => {
        rerender(renderAt(1));
    });
    expect(getRecordCount).toHaveBeenCalledTimes(2);
    expect(screen.getByText('1.2K')).toBeInTheDocument();
});

test('a table that really is empty still reads 0', async () => {
    (getRecordCount as jest.Mock).mockResolvedValueOnce(COUNT(1204)).mockResolvedValueOnce(COUNT(0));
    const { rerender } = await act(async () => render(renderAt(0)));
    await act(async () => {
        rerender(renderAt(1));
    });
    expect(screen.queryByText('1.2K')).not.toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
});

// issue #1610 — the row says the count in three figures, its tooltip the exact one
test.each([
    [0, '0'],
    [999, '999'],
    [1000, '1K'],
    [5120, '5.12K'],
    [9999, '10K'],
    [820000, '820K'],
    [999499, '999K'],
    [999500, '1M'],
    [999999, '1M'],
    [18240112, '18.2M'],
    [999500000, '1G'],
    [3840000000, '3.84G'],
    [1234567890123, '1235G'],
    ['3840000000', '3.84G'],
    ['9223372036854775807', '9223372037G'],
])('%s rows read %s', (aCount, aText) => {
    expect(formatRowCount(aCount)).toBe(aText);
});

const TABLE = (aDb: string, aUser: string, aName: string, aPriv: number | string = 0) => [aDb, aUser, 1, aName, 6, 0, 1, aPriv];
const TREE = (aDb: string, aUsers: Record<string, any[]>, aType = 'tag') => ({
    dbName: aDb,
    userList: Object.entries(aUsers).map(([userName, rows]) => ({ userName, total: rows.length, tableList: { ...VALUE.userList[0].tableList, tag: [], [aType]: rows } })),
});

test.each([
    ['18240112', '18,240,112 rows'],
    ['9007199254740993', '9,007,199,254,740,993 rows'],
    [1, '1 row'],
])('the row tooltip has the name, the type, the exact count of %s and the privileges', async (aCount, aText) => {
    (getRecordCount as jest.Mock).mockResolvedValue(COUNT(aCount));
    await act(async () => {
        render(
            <RecoilRoot>
                <TableInfo pShowHiddenObj pValue={TREE('MACHBASEDB', { DEMO: [TABLE('MACHBASEDB', 'DEMO', 'T1', 3)] })} pRefresh={0} />
            </RecoilRoot>
        );
    });
    expect(screen.getByTestId('db-table-MACHBASEDB.DEMO.T1')).toHaveAttribute('data-tooltip-content', `MACHBASEDB.DEMO.T1\ntag table · ${aText}\nPrivileges: SELECT, INSERT`);
});

test('a table of an unknown type keeps its row, without a count', async () => {
    await act(async () => {
        render(
            <RecoilRoot>
                <TableInfo pShowHiddenObj pValue={TREE('MACHBASEDB', { SYS: [TABLE('MACHBASEDB', 'SYS', 'ODD')] }, 'exception')} pRefresh={0} />
            </RecoilRoot>
        );
    });
    const row = screen.getByTestId('db-table-MACHBASEDB.SYS.ODD');
    expect(row).toHaveAttribute('data-tooltip-content', 'MACHBASEDB.SYS.ODD\nUnknown table type');
    expect(row).toHaveTextContent(/^ODD$/);
    expect(getRecordCount).not.toHaveBeenCalled();
});

describe('the open table', () => {
    const page = { id: 'table', type: 'DBTable', name: 'TABLE: T1', code: { curUserNm: 'SYS', tableInfo: TABLE('MACHBASEDB', 'SYS', 'T1') }, savedCode: false, path: '', panels: [], range_bgn: '', range_end: '' };
    const sql = { ...page, id: 'sql', type: 'sql', name: 'a.sql', code: '' };
    const same = { SYS: [TABLE('MACHBASEDB', 'SYS', 'T1'), TABLE('MACHBASEDB', 'SYS', 'T2')], DEMO: [TABLE('MACHBASEDB', 'DEMO', 'T1')] };
    const show = async (aSelected: string) => {
        (getRecordCount as jest.Mock).mockResolvedValue(COUNT(1));
        await act(async () => {
            render(
                <TabsTestRoot initialBoards={[page, sql] as any} initialSelectedTab={aSelected}>
                    <TableInfo pShowHiddenObj pValue={TREE('MACHBASEDB', same)} pRefresh={0} />
                    <TableInfo pShowHiddenObj pValue={TREE('FACTORY_A', { SYS: [TABLE('FACTORY_A', 'SYS', 'T1')] })} pRefresh={0} />
                </TabsTestRoot>
            );
        });
        return screen
            .getAllByTestId(/^db-table-/)
            .filter((aRow) => aRow.getAttribute('aria-current') === 'true')
            .map((aRow) => aRow.getAttribute('data-testid'));
    };

    test("marks its row alone, not another user's or database's table of the same name", async () => {
        expect(await show('table')).toEqual(['db-table-MACHBASEDB.SYS.T1']);
    });

    test('marks nothing while another tab is open', async () => {
        expect(await show('sql')).toEqual([]);
    });
});

test('a translated tooltip keeps every digit of a large row count and the SQL privileges', async () => {
    (getRecordCount as jest.Mock).mockResolvedValue(COUNT('9007199254740993'));
    await act(async () => {
        render(<RecoilRoot><TableInfo pShowHiddenObj pValue={TREE('MACHBASEDB', { DEMO: [TABLE('MACHBASEDB', 'DEMO', 'T1', 3)] })} pRefresh={0} /></RecoilRoot>);
    });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('db-table-MACHBASEDB.DEMO.T1')).toHaveAttribute('data-tooltip-content', 'MACHBASEDB.DEMO.T1\ntag 테이블 · 9,007,199,254,740,993행\n권한: SELECT, INSERT');
        expect(getRecordCount).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
