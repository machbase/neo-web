import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { fetchQuery } from '@/api/repository/database';
import { DBExplorer } from './DBExplorer';
import { ExplorerSearchBar } from './ExplorerSearchBar';

jest.mock('@/api/repository/database', () => ({ fetchQuery: jest.fn() }));
jest.mock('@/api/repository/api', () => ({ getTableList: jest.fn(async () => ({ data: { rows: [] } })), getConnectableDatabases: jest.fn(async () => []), getBackupDBList: jest.fn(async () => ({ success: true, data: [] })), backupStatus: jest.fn() }));
jest.mock('@/api/repository/currentDatabase', () => ({ refreshDatabases: jest.fn(async () => {}) }));
jest.mock('@/utils/currentDatabaseState', () => ({ getDatabases: () => [], isDatabaseWritable: () => true }));
jest.mock('./DBExplorerContextMenu', () => ({
    E_DB_DDL: { DELETE: 1 },
    TABLE_CONTEXT_MENU_INITIAL_VALUE: { open: false, x: 0, y: 0, options: { table: [], userNm: '', permissions: 0 } },
    DBExplorerContextMenu: ({ pCallback }: any) => <button onClick={() => pCallback(1, { table: [], userNm: '', permissions: 0 })}>drop unknown</button>,
}));
jest.mock('./TableInfo', () => ({ TableInfo: () => null, BackupTableInfo: () => null }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() } }));

it('explains an unknown database in Korean and does not send a DROP', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<RecoilRoot><DBExplorer /></RecoilRoot>);
        fireEvent.click(screen.getByText('drop unknown'));
        expect(Toast.error).toHaveBeenCalledWith('데이터베이스를 알 수 없어 이 항목을 삭제할 수 없습니다. 목록을 새로고침한 후 다시 시도하세요.', { content: expect.anything() });
        expect(fetchQuery).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

// issue #1610 — the count was of databases, so three types picked in one read as one filter
it.each([
    ['en', 'Type filter · 9/15 shown'],
    ['ko', '종류 필터 · 9/15 표시'],
    ['ja', '種別フィルター · 9/15件'],
    ['zh', '类型筛选 · 已显示 9/15'],
])('the filter summary says how much is shown, without a count of filters (%s)', async (code, text) => {
    await act(async () => { await i18n.changeLanguage(code); });
    try {
        for (const count of [1, 2]) {
            const { container, unmount } = render(<ExplorerSearchBar pQuery="" pOnQueryChange={jest.fn()} pMatched={0} pTotal={15} pFilteredDbCount={count} pFilteredShown={9} pFilteredTotal={15} pOnClearFilters={jest.fn()} />);
            expect(container.querySelector('.db-explorer-filter-summary-text')).toHaveTextContent(text);
            unmount();
        }
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
