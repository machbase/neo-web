// issue #1587 — what a package is, and the App Store's filter on it.
//
// A package says what it is in its package.json as `neoTypes`, an array:
//   app     — opened on its own (it has a screen)
//   library — used by other packages, through their `neoDependencies`
// Both at once is allowed. The hub copies it to the package's catalog entry (the
// hub's `packages.yaml` can set it for a package whose package.json does not yet).
// A package that says nothing is "Unspecified" — it is not guessed to be an app.
//
// The filter works like the DB explorer's table-type filter: a menu of types with
// how many packages each would show under the current search, any checked type
// shows a package, nothing checked is no filter, and the choice is kept per user
// in this browser.

import type { APP_INFO } from '@/api/repository/appStore';
import { getUserName } from '@/utils';

/** The types a package can declare. A value outside this list is dropped where it is read. */
export const PKG_TYPES = ['app', 'library'] as const;
export type PkgType = (typeof PKG_TYPES)[number];
/** The filter's bucket for a package that declares no known type. */
export const UNSPECIFIED = 'unspecified';
export type PkgTypeKey = PkgType | typeof UNSPECIFIED;
/** Menu order. */
export const PKG_TYPE_KEYS: PkgTypeKey[] = [...PKG_TYPES, UNSPECIFIED];

export const PKG_TYPE_LABEL: Record<PkgTypeKey, string> = { app: 'App', library: 'Library', unspecified: 'Unspecified' };

/** `neoTypes` as written → the known types in it, once each and in menu order; none → undefined. */
export function readNeoTypes(value: unknown): PkgType[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const known = PKG_TYPES.filter((t) => value.includes(t));
    return known.length > 0 ? known : undefined;
}

/**
 * A card's types: what the installed copy's package.json says, else the catalog's (the
 * hub entry, or the newest server archive). Empty — "Unspecified".
 */
export function typesOf(card: APP_INFO): PkgType[] {
    return (card.installed_frontend ? card.installed_neoTypes : undefined) ?? card.neoTypes ?? [];
}

const keysOf = (card: APP_INFO): PkgTypeKey[] => {
    const types = typesOf(card);
    return types.length > 0 ? types : [UNSPECIFIED];
};

/** The detail page's line: `Type: App, Library`, or `Type: Unspecified`. */
export const typesLine = (card: APP_INFO): string => `Type: ${keysOf(card).map((k) => PKG_TYPE_LABEL[k]).join(', ')}`;

/** Whether the filter shows `card`. Nothing selected shows everything. */
export function matchesTypes(card: APP_INFO, selected: PkgTypeKey[]): boolean {
    if (selected.length === 0) return true;
    return keysOf(card).some((k) => selected.includes(k));
}

export interface PkgTypeOption {
    type: PkgTypeKey;
    label: string;
    /** Packages of this type in `cards` (the list after the search) — what checking it would show. */
    count: number;
    checked: boolean;
    /** Nothing to show by checking it: dimmed, and only clickable while checked. */
    disabled: boolean;
}

/** The menu's rows: every known type, and "Unspecified" when a package is one or it is checked. */
export function typeOptions(cards: APP_INFO[], selected: PkgTypeKey[]): PkgTypeOption[] {
    const counts = new Map<PkgTypeKey, number>();
    for (const card of cards) for (const k of keysOf(card)) counts.set(k, (counts.get(k) ?? 0) + 1);
    return PKG_TYPE_KEYS.filter((k) => k !== UNSPECIFIED || counts.has(k) || selected.includes(k)).map((k) => {
        const count = counts.get(k) ?? 0;
        return { type: k, label: PKG_TYPE_LABEL[k], count, checked: selected.includes(k), disabled: count === 0 };
    });
}

/** `selected` with `type` turned on or off, in menu order. */
export const toggleType = (selected: PkgTypeKey[], type: PkgTypeKey): PkgTypeKey[] =>
    PKG_TYPE_KEYS.filter((k) => (k === type ? !selected.includes(k) : selected.includes(k)));

// ── kept per user in this browser, like the DB explorer's filter ─────────────
const STORE_KEY = 'neo-web.app-store.type-filter';
// the DB explorer's rule: one entry per user name, upper-cased; nobody logged in shares one
const userKey = (): string => String(getUserName() ?? '__anonymous__').toUpperCase();

const readStore = (): Record<string, unknown> => {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

/** The saved selection. A type this build does not know is dropped, so a stale entry cannot hide everything. */
export function readTypeFilter(): PkgTypeKey[] {
    const mine = readStore()[userKey()];
    return Array.isArray(mine) ? PKG_TYPE_KEYS.filter((k) => mine.includes(k)) : [];
}

export function writeTypeFilter(selected: PkgTypeKey[]): void {
    try {
        const store = readStore();
        if (selected.length > 0) store[userKey()] = selected;
        else delete store[userKey()];
        localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
        // storage full or blocked: the filter still works for this session
    }
}
