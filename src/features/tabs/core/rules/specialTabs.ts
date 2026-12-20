import { createI18nTitle, createPlainTitle } from '../unions';
import type { TabRules } from './index';

export const specialTabs = {
    new: {
        kind: 'new', openPolicy: 'multiple',
        resolveTitle: () => createI18nTitle('tabs.new.title'),
    },
    term: {
        kind: 'term', openPolicy: 'multiple',
        resolveTitle: ({ payload }) => createPlainTitle(payload.shell.label),
    },
} satisfies TabRules<'new' | 'term'>;
