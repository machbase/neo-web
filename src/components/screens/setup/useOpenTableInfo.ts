import { getTableList } from '@/api/repository/api';
import { accountName, ownTable } from '@/api/repository/sysTable';
import { useExplorerTabs } from '@/components/side/DBExplorer/useExplorerTabs';
import { E_TABLE_INFO, type STR_NUM_ARR_TYPE } from '@/components/side/DBExplorer/utils';
import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';

/** Opens the database tree's page of a table of the account signed in. */
export const useOpenTableInfo = () => {
    const { openTable } = useExplorerTabs();
    return async (aName: string) => {
        const sList: { data?: { rows?: STR_NUM_ARR_TYPE[] } } | undefined = await getTableList().catch(() => undefined);
        const sTable = sList?.data?.rows?.find(
            (aRow) => [E_TABLE_INFO.DB_NM, E_TABLE_INFO.USER_NM, E_TABLE_INFO.TB_NM].map((aIndex) => aRow[aIndex]).join('.') === ownTable(aName),
        );
        if (sTable) openTable(accountName(), sTable);
        else showTranslatedToast(Toast.error, (t) => t('workspace.setup.open-table.error', { name: aName }));
    };
};
