import { useTranslation } from 'react-i18next';
import { Fragment, type ReactNode } from 'react';
import { Checkmark, MdLink } from '@/assets/icons/Icon';
import { Button, Menu } from '@/design-system/components';
import { openBoard } from '@machbase/neo-web';
import { exactBoardLink } from '@/utils/filePath';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';
import { isPanelMenuAnchor, panelMenuAnchors, useHasPanelMenuEntries, usePanelMenuEntries, type PanelMenuEntry } from '@/extensions/host/panelMenu';

interface HostMenuItem {
    id: string;
    node: ReactNode;
}

export function PanelMenuItems({ host }: { host: HostMenuItem[] }) {
    const entries = usePanelMenuEntries();
    const rows: ReactNode[] = [];
    const addEntries = (position: PanelMenuEntry['position']) => {
        for (const item of entries) {
            if (item.position !== position) continue;
            const context = item.iconContext;
            const icon = context
                ? <ExtensionPanelProvider {...context.info} timeEnabled={context.timeEnabled} isSuspended={context.isSuspended}>{item.icon}</ExtensionPanelProvider>
                : item.icon;
            rows.push(<Menu.Item key={'ext-' + item.id} data-testid={'extension-menu-' + item.id} onClick={item.select}
                icon={icon} disabled={item.disabled} aria-pressed={item.checked} rightIcon={item.checked ? <Checkmark /> : undefined}>{item.label}</Menu.Item>);
        }
    };
    addEntries('top');
    for (const { id, node } of host) {
        const anchor = isPanelMenuAnchor(id) ? id : undefined;
        if (anchor) addEntries(`before-${anchor}`);
        if (node) rows.push(<Fragment key={'host-' + id}>{node}</Fragment>);
        if (anchor) addEntries(`after-${anchor}`);
    }
    addEntries('bottom');
    return <>{rows}</>;
}

export function LinkedBoardItem({ path, canOpen }: { path: string; canOpen?: () => boolean }) {
    const { t } = useTranslation();
    return <Menu.Item data-testid="child-board" icon={<MdLink />} onClick={() => { if (!canOpen || canOpen()) openBoard(exactBoardLink(path)); }}>{t('extension-ui.open-linked.label')}</Menu.Item>;
}

export function ReadOnlyPanelMenu({ surface, childBoard, color, dark }: { dark?: boolean; surface: 'standalone' | 'public'; childBoard: string; color?: string }) {
    const { t } = useTranslation();
    const hasEntries = useHasPanelMenuEntries();
    const linked = !!childBoard.trim();
    if (!hasEntries && !linked) return null;
    const control = hasEntries ? <Menu.Root>
        <Menu.Trigger><Button size="side" variant="ghost" data-testid="menu-trigger" aria-label={t('extension-ui.panel-menu.label')} style={{ color }} icon={<span aria-hidden="true">⋮</span>} /></Menu.Trigger>
        <Menu.Content className={dark ? 'neo-dark-island' : undefined} data-testid="dashboard-panel-menu"><PanelMenuItems host={panelMenuAnchors.map(id => ({
            id, node: id === 'child-board' && linked && <LinkedBoardItem path={childBoard} />,
        }))} /></Menu.Content>
    </Menu.Root> : <Button size="side" variant="ghost" data-testid="child-board" aria-label={t('extension-ui.open-linked.label')} isToolTip toolTipContent={t('extension-ui.open-linked.label')}
        onClick={() => openBoard(exactBoardLink(childBoard))} icon={<MdLink size={16} color={color} />} />;
    return surface === 'public'
        ? control
        : <div className="draggable-panel-header draggable-panel-header--readonly" data-testid="readonly-toolbar"><div className="draggable-panel-header-menu">{control}</div></div>;
}
