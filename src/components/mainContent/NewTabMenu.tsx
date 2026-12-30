import { useTranslation } from 'react-i18next';
import { LuPlus } from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { useHomeOpen, type HomeTool } from '@/components/screens/home/useHomeOpen';
import { useOpenShellCreate } from '@/components/side/Shell/useOpenShellCreate';
import { itemLabel, NAV_ITEMS } from '@/components/workspaceNav/menu';
import { Menu } from '@/design-system/components';
import { gShellList } from '@/recoil/recoil';
import icons from '@/utils/icons';
import styles from './TabBar.module.scss';

/** The editors in the menu's order. `label` is the new tab's name, as from the home screen; the menu shows the left menu's name of the kind. */
const EDITORS = [
    { type: 'sql', label: 'SQL' },
    { type: 'tql', label: 'TQL' },
    { type: 'wrk', label: 'Worksheet' },
    { type: 'dsh', label: 'Dashboard' },
    { type: 'taz', label: 'Tag Analyzer' },
].map((tool) => ({ tool, item: NAV_ITEMS.find(({ key }) => key === tool.type)! }));

const SHELL = NAV_ITEMS.find(({ key }) => key === 'shell')!;

/** The + beside the home tab: an empty editor of the picked kind, or a shell, opened as the last tab (#1610). */
export const NewTabMenu = () => {
    const { t } = useTranslation();
    const open = useHomeOpen();
    const openShellCreate = useOpenShellCreate();
    const shells: HomeTool[] = useRecoilValue<any>(gShellList) ?? [];
    const label = t('workspace.controls.new.label');
    return (
        <Menu.Root>
            <Menu.Trigger className={styles.newTabTrigger}>
                {(isOpen) => (
                    <button type="button" className={styles.newTab} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={isOpen} data-testid="new-tab-button">
                        <LuPlus size={16} aria-hidden />
                    </button>
                )}
            </Menu.Trigger>
            <Menu.Content align="start" keyboard className={styles.newTabMenu} data-testid="new-tab-menu">
                {EDITORS.map(({ tool, item }) => (
                    <Menu.Item key={tool.type} icon={icons(tool.type)} onClick={() => open.tool(tool)} data-testid={`new-tab-${tool.type}`}>
                        {itemLabel(item, t)}
                    </Menu.Item>
                ))}
                <Menu.Divider />
                <Menu.Sub
                    label={itemLabel(SHELL, t)}
                    icon={<SHELL.icon aria-hidden />}
                    className={styles.newTabShells}
                    footer={
                        <>
                            {shells.length ? <Menu.Divider /> : null}
                            <Menu.Item icon={<LuPlus aria-hidden />} onClick={openShellCreate} data-testid="new-tab-shell-create">
                                {t('service-side.new-shell.label')}
                            </Menu.Item>
                        </>
                    }
                    data-testid="new-tab-shell"
                >
                    {shells.map((shell) => (
                        <Menu.Item key={shell.id} icon={icons(shell.icon ?? '')} title={shell.label} onClick={() => open.tool(shell)} data-testid={`new-tab-shell-${encodeURIComponent(shell.id ?? '')}`}>
                            {shell.label}
                        </Menu.Item>
                    ))}
                </Menu.Sub>
            </Menu.Content>
        </Menu.Root>
    );
};
