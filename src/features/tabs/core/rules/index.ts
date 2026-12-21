import type { PageTabKind, TabKind, TabRecord } from '../types';
import type { TabTitle } from '../unions';
import { textFileTabs } from './textFileTabs';
import { structuredFileTabs } from './structuredFileTabs';
import { readonlyFileTabs } from './readonlyFileTabs';
import { toolPageTabs } from './toolPageTabs';
import { specialTabs } from './specialTabs';

export type SingletonTabKind = Exclude<PageTabKind, 'appView'>;

export interface TabKindRule<K extends TabKind> {
    readonly kind: K;
    readonly openPolicy: K extends SingletonTabKind ? 'singleton' : K extends 'appView' ? 'perApp' : 'multiple';
    readonly resolveTitle: (tab: TabRecord<K>) => TabTitle;
}

export type TabRules<K extends TabKind = TabKind> = { readonly [P in K]: TabKindRule<P> };

export const TAB_KIND_RULES: TabRules = {
    ...textFileTabs,
    ...structuredFileTabs,
    ...readonlyFileTabs,
    ...toolPageTabs,
    ...specialTabs,
};
