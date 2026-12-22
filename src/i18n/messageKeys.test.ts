import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAvailableLanguages } from './languages';

// A UI message ends in its purpose, after the screen and at least one element or action.
// i18next v4 adds a plural category to the purpose, not to the action.
const purposes = new Set([
    'label', 'title', 'description', 'body', 'tooltip', 'placeholder', 'aria-label', 'hint',
    'message', 'summary', 'success', 'error', 'warning',
]);
const segment = /^[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*$/u;

function validKey(key: string) {
    const parts = key.split('.');
    const purpose = parts.pop()!.replace(/_(zero|one|two|few|many|other)$/, '');
    return parts.length >= 2 && purposes.has(purpose) && parts.every((part, index) =>
        // Chart type IDs come directly from the stored chart model, e.g. "Adv scatter".
        parts[0] === 'chart-type-choice' && index === 1 ? part.split(' ').every(word => segment.test(word)) : segment.test(part)
    );
}

function messageKeys(value: unknown, path: string[] = []): string[] {
    if (typeof value === 'string') return [path.join('.')];
    // Arrays are reference data (columns, rows, hints), not individually addressed messages.
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    return Object.entries(value).flatMap(([part, child]) => {
        // DatePicker and Moment consume these complete objects using their own field names.
        if (!path.length && (part === 'calendar-locale' || part === 'relative-time')) return [];
        return messageKeys(child, [...path, part]);
    });
}

test.each(getAvailableLanguages())('$code UI keys identify the screen, target and purpose', ({ code }) => {
    const bundle = JSON.parse(readFileSync(join(__dirname, 'locales', code + '.json'), 'utf8'));
    expect(messageKeys(bundle).filter(key => !validKey(key))).toEqual([]);
});

test.each(['tab.dashboard.variables-toggle.tooltip', 'tab.dashboard.save.error', 'menu.dbexplorer-table-context.drop.confirm.body', 'db-explorer.filters.label_other'])(
    'accepts a named UI message %s', key => expect(validKey(key)).toBe(true),
);
test.each(['save.error', 'settings.language.select-failed', 'view..label', 'query.start.unknown', 'query.run.label_wrong', 'query.bad name.label'])(
    'rejects an incomplete UI message %s', key => expect(validKey(key)).toBe(false),
);
