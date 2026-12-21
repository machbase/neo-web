import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { TabTitleKey } from '@/features/tabs/core/unions';

type TabNameKey = keyof (typeof en)['tab-names'];

const LOCALIZED_TAB_TITLES = {
    'tabs.new.title': 'new',
    'tabs.timer.create': 'timer-create',
    'tabs.timer.detail': 'timer-detail',
    'tabs.bridge.create': 'bridge-create',
    'tabs.bridge.detail': 'bridge-detail',
    'tabs.subscriber.create': 'subscriber-create',
    'tabs.subscriber.detail': 'subscriber-detail',
    'tabs.token.create': 'token-create',
    'tabs.token.detail': 'token-detail',
    'tabs.certificate.create': 'cert-create',
    'tabs.certificate.detail': 'cert-detail',
    'tabs.shell.create': 'shell-create',
    'tabs.shell.detail': 'shell-detail',
    'tabs.sshKeys.title': 'sshkey',
    'tabs.language.title': 'language',
    'tabs.database.backup': 'backup',
    'tabs.package.detail': 'package-detail',
    'tabs.app.title': 'app',
    'tabs.table.title': 'table',
    'tabs.data.title': 'data',
    'tabs.camera.create': 'camera-create',
    'tabs.camera.detail': 'camera-detail',
    'tabs.event.title': 'event',
    'tabs.blackbox.title': 'blackbox',
} as const satisfies Record<TabTitleKey, TabNameKey>;

/** Only the label is localized. Names come from the tab model, never from parsing the display title. */
export function localizeTabTitle(
    item: { titleKind: 'plainText' | 'i18nKey'; titleKey?: TabTitleKey; titleParam?: string; title: string },
    t: TFunction,
): string {
    if (item.titleKind !== 'i18nKey' || !item.titleKey) return item.title;
    const key = LOCALIZED_TAB_TITLES[item.titleKey];
    return t(`tab-names.${key}.title`, { name: item.titleParam });
}
