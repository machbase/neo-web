// issue #1587 — package types (neoTypes) and the App Store's filter on them.

import type { APP_INFO } from '@/api/repository/appStore';
import { matchesTypes, readNeoTypes, readTypeFilter, toggleType, typeKeysOf, typeOptions, typesOf, writeTypeFilter } from './pkgTypes';

jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: jest.fn(() => 'sys') }));

const card = (name: string, extra: Partial<APP_INFO> = {}): APP_INFO =>
    ({ name, latest_version: '1.0.0', published_at: '', github: { description: '' }, ...extra }) as APP_INFO;

const APP = card('neo-pkg-dash', { neoTypes: ['app'] });
const LIB = card('neo-pkg-data-core', { neoTypes: ['library'] });
const BOTH = card('neo-pkg-opcua', { neoTypes: ['app', 'library'] });
const NONE = card('neo-pkg-legacy');

test('only the known types are read, once each, in menu order; nothing known is undefined', () => {
    expect(readNeoTypes(['library', 'app', 'app'])).toEqual(['app', 'library']);
    expect(readNeoTypes(['plugin', 'library'])).toEqual(['library']);
    expect(readNeoTypes(['plugin'])).toBeUndefined();
    expect(readNeoTypes('app')).toBeUndefined();
    expect(readNeoTypes(undefined)).toBeUndefined();
});

test("an installed copy's own package.json decides; otherwise the catalog's", () => {
    expect(typesOf(card('x', { neoTypes: ['app'], installed_frontend: true, installed_neoTypes: ['library'] }))).toEqual(['library']);
    expect(typesOf(card('x', { neoTypes: ['app'], installed_frontend: true }))).toEqual(['app']);
    // a leftover installed_* on a card that is no longer installed is not read
    expect(typesOf(card('x', { neoTypes: ['app'], installed_neoTypes: ['library'] }))).toEqual(['app']);
    expect(typesOf(NONE)).toEqual([]);
});

test('any checked type shows a package; nothing checked shows everything; "unspecified" is its own bucket', () => {
    expect([APP, LIB, BOTH, NONE].filter((c) => matchesTypes(c, [])).map((c) => c.name)).toHaveLength(4);
    expect([APP, LIB, BOTH, NONE].filter((c) => matchesTypes(c, ['library'])).map((c) => c.name)).toEqual(['neo-pkg-data-core', 'neo-pkg-opcua']);
    expect([APP, LIB, BOTH, NONE].filter((c) => matchesTypes(c, ['unspecified'])).map((c) => c.name)).toEqual(['neo-pkg-legacy']);
    expect([APP, LIB, BOTH, NONE].filter((c) => matchesTypes(c, ['app', 'unspecified'])).map((c) => c.name)).toEqual(['neo-pkg-dash', 'neo-pkg-opcua', 'neo-pkg-legacy']);
});

test('the menu counts what each type would show; a type with none is dimmed; "Unspecified" only when it applies', () => {
    expect(typeOptions([APP, BOTH, NONE], [])).toEqual([
        { type: 'app', count: 2, checked: false, disabled: false },
        { type: 'library', count: 1, checked: false, disabled: false },
        { type: 'unspecified', count: 1, checked: false, disabled: false },
    ]);
    expect(typeOptions([APP], []).map((o) => [o.type, o.count, o.disabled])).toEqual([
        ['app', 1, false],
        ['library', 0, true],
    ]);
    // checked and now empty (the search narrowed it away): still listed, so it can be unchecked
    expect(typeOptions([APP], ['unspecified']).map((o) => [o.type, o.checked, o.disabled])).toEqual([
        ['app', false, false],
        ['library', false, true],
        ['unspecified', true, true],
    ]);
});

test('toggling keeps menu order', () => {
    expect(toggleType(['unspecified'], 'app')).toEqual(['app', 'unspecified']);
    expect(toggleType(['app', 'library'], 'app')).toEqual(['library']);
});

test('the detail and filter use the same ordered keys, including the unspecified bucket', () => {
    expect(typeKeysOf(BOTH)).toEqual(['app', 'library']);
    expect(typeKeysOf(NONE)).toEqual(['unspecified']);
});

test('the choice is kept per user in this browser; a type this build does not know is dropped', () => {
    localStorage.clear();
    expect(readTypeFilter()).toEqual([]);
    writeTypeFilter(['library']);
    expect(readTypeFilter()).toEqual(['library']);
    localStorage.setItem('neo-web.app-store.type-filter', JSON.stringify({ SYS: ['plugin', 'app'] }));
    expect(readTypeFilter()).toEqual(['app']);
    writeTypeFilter([]);
    expect(JSON.parse(localStorage.getItem('neo-web.app-store.type-filter') as string)).toEqual({});
});
