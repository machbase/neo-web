import { useTabListItem } from '@/features/tabs/runtime';
import { ErrorBoundary, Menu } from '@/design-system/components';
import { useTranslation } from 'react-i18next';
import { localizeTabTitle } from '@/i18n/tabTitle';
import icons from '@/utils/icons';
import { LuChevronDown } from 'react-icons/lu';
import styles from './TabBar.module.scss';

const OpenTabsItem = ({ tabId, onSelect }: { tabId: string; onSelect: (id: string) => void }) => {
    const { t } = useTranslation();
    const item = useTabListItem(tabId, 'tabBar');
    if (!item) return null;
    const title = localizeTabTitle(item, t);
    return (
        <Menu.Item
            className={item.isActive ? styles.current : undefined}
            aria-current={item.isActive || undefined}
            title={title}
            icon={icons(item.iconKey)}
            rightIcon={item.isSaved ? undefined : <i className={styles.dot} role="img" aria-label={t('workspace.controls.unsaved.label')} />}
            onClick={() => onSelect(tabId)}
        >
            {title}
        </Menu.Item>
    );
};

/** The tab bar's right end: how many tabs are open and, pressed, their list in the bar's order (#1610). */
export const OpenTabsMenu = ({ tabIds, onSelect }: { tabIds: readonly string[]; onSelect: (id: string) => void }) => {
    const { t } = useTranslation();
    const label = t('workspace.controls.open-tabs.label', { count: tabIds.length });
    return (
        <Menu.Root>
            <Menu.Trigger>
                {(isOpen) => (
                    <button
                        type="button"
                        className={styles.openTabs}
                        aria-label={label}
                        title={label}
                        aria-haspopup="true"
                        aria-expanded={isOpen}
                        data-testid="open-tabs-button"
                    >
                        {tabIds.length}
                        <LuChevronDown size={12} aria-hidden />
                    </button>
                )}
            </Menu.Trigger>
            <Menu.Content align="right" keyboard className={styles.openTabsMenu} data-testid="open-tabs-menu">
                {tabIds.map((tabId) => (
                    // a title that cannot be drawn takes its own row, as on the bar
                    <ErrorBoundary key={tabId} name={`tab-list:${tabId}`} variant="inline">
                        <OpenTabsItem tabId={tabId} onSelect={onSelect} />
                    </ErrorBoundary>
                ))}
            </Menu.Content>
        </Menu.Root>
    );
};
