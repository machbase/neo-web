import { resolveTabSaveStatus } from './concurrency';
import type { TabSaveStatusInput } from './concurrency';
import { TAB_KIND_RULES } from './rules';
import type { TabId, TabKind, TabRecord } from './types';
import { isPlainTitle, TAB_TITLE_MESSAGES } from './unions';
import type { TabTitle, TabTitleKey } from './unions';

export function resolveTabTitle<K extends TabKind>(tab: TabRecord<K>): TabTitle {
    return TAB_KIND_RULES[tab.payload.kind].resolveTitle(tab);
}

type FlatTitle =
    | { titleKind: 'plainText'; titleKey: undefined; titleText: string; titleParam: undefined }
    | {
        [K in TabTitleKey]: {
            titleKind: 'i18nKey';
            titleKey: K;
            titleText: undefined;
            titleParam: Extract<TabTitle, { key: K }> extends { values: object } ? string : undefined;
        };
    }[TabTitleKey];

function flattenTitle(title: TabTitle): FlatTitle {
    if (isPlainTitle(title)) {
        return { titleKind: title.kind, titleKey: undefined, titleText: title.text, titleParam: undefined };
    }
    const message = TAB_TITLE_MESSAGES[title.key];
    const values: Readonly<Record<string, string>> | undefined = title.values;
    const titleParam = typeof message === 'string' ? undefined : values?.[message[1]];
    return { titleKind: title.kind, titleKey: title.key, titleText: undefined, titleParam } as FlatTitle;
}

export function formatTabTitleForDisplay(title: TabTitle | FlatTitle): string {
    const flat = 'titleKind' in title ? title : flattenTitle(title);
    if (flat.titleKind === 'plainText') return flat.titleText;
    const message = TAB_TITLE_MESSAGES[flat.titleKey];
    return typeof message === 'string' ? message : message[0] + flat.titleParam;
}

export type TabListSurface = 'tabBar' | 'openEditors';
export type TabListItemView = Readonly<FlatTitle & {
    iconKey: string;
    isSaved: boolean;
    isUnconfirmed: boolean;
    isActive: boolean;
}>;

export function resolveTabListItemView(
    tab: TabRecord,
    activeTabId: TabId,
    surface: TabListSurface,
    input?: TabSaveStatusInput,
): TabListItemView {
    const { payload } = tab;
    return {
        ...flattenTitle(resolveTabTitle(tab)),
        iconKey: payload.kind === 'term' && surface === 'tabBar' ? payload.shell.icon
            : payload.kind === 'image' ? payload.extension : payload.kind,
        ...resolveTabSaveStatus(tab, input),
        isActive: tab.meta.id === activeTabId,
    };
}
