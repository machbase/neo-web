import { showTranslatedToast } from '@/i18n/LiveText';
import { backupStatus, getTableInfo } from '@/api/repository/api';
import { normalizeBackupStatus } from '@/components/database/backup/backupPayload';
import { Toast } from '@/design-system/components';
import { getTabSessionRevision } from '@/features/tabs/runtime';
import { pagePayload } from '@/features/tabs/runtime/boardProjection';
import { useTabStoreApi } from '@/features/tabs/store';
import { buildDataViewerColumnConfigFromColumnRows, CheckTableFlag, E_TABLE_INFO, E_TABLE_TYPE, type STR_NUM_ARR_TYPE } from './utils';

type ExplorerTab = 'DBTable' | 'DataViewer' | 'backupdb';

export function useExplorerTabs() {
    const { commands, latestRequests: controller, getState } = useTabStoreApi();

    // Issue both tickets before looking up columns, including when the detail page has them cached.
    function begin(type: ExplorerTab) {
        const work = controller.issue(['singletonTab', type]);
        const focus = controller.issue(['focus', 'main']);
        const session = getState().sessionRevision;
        const current = () => controller.isCurrent(work) && session === getTabSessionRevision() && session === getState().sessionRevision;

        function apply(name: string, code: unknown) {
            if (!current()) return;
            const payload = pagePayload(type, { name, code, savedCode: type === 'backupdb' ? undefined : false });
            commands.openTab(payload, controller.isCurrent(focus));
        }

        function release() {
            // release checks identity, so a late finally cannot revoke a newer click.
            controller.release(work);
            controller.release(focus);
        }
        return { current, apply, release };
    }

    function openTable(curUserNm: string, tableInfo: STR_NUM_ARR_TYPE) {
        const request = begin('DBTable');
        try {
            request.apply('TABLE: ' + tableInfo[E_TABLE_INFO.TB_NM], { curUserNm, tableInfo });
        } finally {
            request.release();
        }
    }

    async function openDataViewer(table: STR_NUM_ARR_TYPE, columns?: STR_NUM_ARR_TYPE[], canContinue?: () => boolean) {
        if (CheckTableFlag(Number(table[E_TABLE_INFO.TB_TYPE])) !== E_TABLE_TYPE.TAG) return;
        if (canContinue && !canContinue()) return;
        const request = begin('DataViewer');
        const alive = () => request.current() && (!canContinue || canContinue());
        try {
            const databaseId = String(table[E_TABLE_INFO.DB_ID] ?? '');
            const tableName = String(table[E_TABLE_INFO.TB_NM] ?? '');
            if (!columns) {
                try {
                    const response = await getTableInfo(databaseId, String(table[E_TABLE_INFO.TB_ID] ?? ''));
                    if (!alive()) return;
                    columns = response.data?.rows;
                } catch (error) {
                    if (!alive()) return;
                    showTranslatedToast(Toast.error, t => error instanceof Error ? error.message : t('db-tree.load-columns-error.error'));
                }
            }
            if (!alive()) return;
            request.apply('DATA: ' + tableName, {
                dbName: String(table[E_TABLE_INFO.DB_NM] ?? ''),
                userName: String(table[E_TABLE_INFO.USER_NM] ?? ''),
                tableName, tableType: E_TABLE_TYPE.TAG, databaseId,
                ...buildDataViewerColumnConfigFromColumnRows(columns),
            });
        } finally {
            request.release();
        }
    }

    async function openBackup(refresh: () => void) {
        const request = begin('backupdb');
        try {
            const response: { success?: boolean; data?: unknown } = await backupStatus();
            if (!request.current()) return;
            const status = normalizeBackupStatus(response?.success ? response.data : undefined);
            if (status.path === '') refresh();
            request.apply('DATABASE: backup', status);
        } finally {
            request.release();
        }
    }

    return { openTable, beginTable: () => begin('DBTable'), openDataViewer, openBackup };
}
