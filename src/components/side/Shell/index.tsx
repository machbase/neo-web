import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { getLogin as getShellList } from '@/api/repository/login';
import { MouseEvent, useEffect } from 'react';

import { gShellList, gShowShellList } from '@/recoil/recoil';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { resMessage } from '@/utils/resMessage';
import { useOpenShellCreate } from './useOpenShellCreate';
import { LuPlus, LuRefreshCw } from 'react-icons/lu';
import icons from '@/utils/icons';
import { Button, Side, Toast } from '@/design-system/components';

export const ShellSide = () => {
    const { t } = useTranslation();
    const getShowShellList = useRecoilValue<any>(gShowShellList);
    const setShellList = useSetRecoilState<any>(gShellList);

    /** Set key list */
    const shellList = async (aEvent?: MouseEvent) => {
        if (aEvent) aEvent.stopPropagation();
        const sResShellList: any = await getShellList();
        // keep the current list on failure — blanking it reads as "every shell was deleted"
        if (sResShellList.success) {
            const sTermTypeList = sResShellList.shells.filter((aShell: any) => aShell.type === 'term');
            setShellList(sTermTypeList);
        } else showTranslatedToast(Toast.error, t => resMessage(sResShellList, t('service-side.load-shell.error'), t), { id: 'shell-list' });
    };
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
        shellList();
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
                        <Button size="side" variant="ghost" icon={<LuRefreshCw size={16} />} isToolTip data-testid="shell-refresh" toolTipContent={t('dashboard-controls.refresh.label')} aria-label={t('dashboard-controls.refresh.label')} onClick={(aEvent: MouseEvent) => shellList(aEvent)} />
                    </Button.Group>
                </Side.HeaderActions>

                <Side.List>
                    {getShowShellList &&
                        getShowShellList.length !== 0 &&
                        getShowShellList.map((aShell: any, aIdx: number) => {
                            return (
                                <Side.Item key={aIdx} data-testid={`shell-item-${encodeURIComponent(aShell.label)}`} onClick={() => openShell(aShell)}>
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
