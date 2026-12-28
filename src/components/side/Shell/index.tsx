import { useTranslation } from 'react-i18next';
import { useActiveShell } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { getLogin as getShellList } from '@/api/repository/login';
import { MouseEvent, useEffect } from 'react';

import { gShellList, gShowShellList } from '@/recoil/recoil';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { useSideRead } from '@/hooks/useSideRead';
import { getFileRequestFailure } from '@/utils/fileRequestResult';
import { useOpenShellCreate } from './useOpenShellCreate';
import { LuPlus } from 'react-icons/lu';
import icons from '@/utils/icons';
import { Button, Side } from '@/design-system/components';

const readShells = async () => {
    const sRes: any = await getShellList();
    // the request layer resolves a network failure or an HTTP error instead of rejecting
    const sFailure = getFileRequestFailure(sRes, '');
    if (sFailure || !sRes.success) return { success: false, reason: sFailure?.reason };
    return { success: true, data: sRes.shells.filter((aShell: any) => aShell.type === 'term') };
};

export const ShellSide = () => {
    const { t } = useTranslation();
    const getShowShellList = useRecoilValue<any>(gShowShellList);
    const setShellList = useSetRecoilState<any>(gShellList);
    const sActiveShell = useActiveShell();
    // a failed read keeps the current list — blanking it reads as "every shell was deleted" — and says so over it
    const sRead = useSideRead('shells', readShells, setShellList, t('service-side.load-shell.error'));
    const { open } = useManagementTabs();
    const openShell = (shell: any) => open('shell-manage', detailFields('SHELL', shell));
    const openShellCreate = useOpenShellCreate();
    /** Handle create shell — opens the create form (see useOpenShellCreate). */
    const handleCreateShell = (aEvent?: MouseEvent) => {
        if (aEvent) aEvent.stopPropagation();
        openShellCreate();
    };

    /** init key list */
    useEffect(() => {
        sRead.reload();
    }, []);

    return (
        <Side.Container data-testid="shell-side">
            <Side.Section>
                <Side.HeaderActions>
                    <Button.Group>
                        <Button
                            size="side"
                            variant="ghost"
                            icon={<LuPlus size={16} />}
                            isToolTip
                            data-testid="shell-new" toolTipContent={t('service-side.new-shell.label')} aria-label={t('service-side.new-shell.label')}
                            onClick={(aEvent: MouseEvent) => handleCreateShell(aEvent)}
                        />
                        <Side.Refresh data-testid="shell-refresh" pLoading={sRead.loading} onClick={sRead.reload} />
                    </Button.Group>
                </Side.HeaderActions>
                <Side.State data-testid="shell-load-error" pLoading={sRead.loading} pError={sRead.error} pLoadedAt={sRead.loadedAt} pIsEmpty={!getShowShellList?.length} pEmpty={t('workspace.controls.no-shells.message')} pOnRetry={sRead.reload} />
                <Side.List>
                    {getShowShellList &&
                        getShowShellList.length !== 0 &&
                        getShowShellList.map((aShell: any, aIdx: number) => {
                            return (
                                <Side.Item key={aIdx} data-testid={`shell-item-${encodeURIComponent(aShell.label)}`} active={aShell.id === sActiveShell} onClick={() => openShell(aShell)}>
                                    <Side.ItemContent>
                                        <Side.ItemIcon>{icons(aShell.icon)}</Side.ItemIcon>
                                        <Side.ItemText>{aShell.label}</Side.ItemText>
                                    </Side.ItemContent>
                                </Side.Item>
                            );
                        })}
                </Side.List>
            </Side.Section>
        </Side.Container>
    );
};
