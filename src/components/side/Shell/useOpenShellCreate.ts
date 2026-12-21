import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { useRecoilValue } from 'recoil';
import { gShellList } from '@/recoil/recoil';
import { SHELL_ICON_LIST } from '@/components/ShellManage/constants';

/**
 * Opens the shell create form (ShellManage in create mode) in the one shell-manage tab, reusing that
 * tab when it is already open. The actual creation happens there via shell.add (+ shell.update when
 * theme/icon are customized). Shared by the Shell side panel and the New tab.
 */
export const useOpenShellCreate = () => {
    const { open } = useManagementTabs();
    const sShellList = useRecoilValue<any>(gShellList);

    return () => {
        // prefill command from the built-in SHELL entry (the server's default shell command,
        // e.g. `<machbase-neo path> shell`) — same source the old copy flow cloned from
        const sDefaultShell = sShellList?.find((aShell: any) => aShell.id === 'SHELL');
        // no `id` → ShellManage renders in create mode; the first icon comes preselected
        const sCreateTemplate = {
            label: '',
            command: sDefaultShell?.command ?? '',
            theme: 'default',
            icon: SHELL_ICON_LIST[0],
        };
        open('shell-manage', { ...detailFields('SHELL'), code: sCreateTemplate });
    };
};
