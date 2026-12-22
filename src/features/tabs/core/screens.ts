// The workspace screens (#1610): pages the left menu opens as tabs. Each is a singleton page tab with
// no state of its own yet; a screen that needs state later gives its kind a page type in documents.ts
// instead of this empty one.
//
// One list: the page-state map, the tab rules (title, singleton), the renderer map and the menu all
// read it, so a screen is added or removed here and nowhere else in the tab core.

export const SCREEN_KINDS = ['home', 'library', 'history', 'catalog', 'stages', 'import', 'loads', 'studio', 'system', 'collect'] as const;

export type ScreenKind = (typeof SCREEN_KINDS)[number];

/** A screen keeps nothing in its tab yet. */
export type ScreenPageState = Readonly<Record<string, never>>;

/** Each screen's name: its tab title and its menu label. */
export const SCREEN_TITLES: Readonly<Record<ScreenKind, string>> = {
    home: 'Home',
    library: 'My workspace',
    history: 'Query history',
    catalog: 'Data explorer',
    stages: 'Stages',
    import: 'Import data',
    loads: 'Load history',
    studio: 'Analysis studio',
    system: 'System status',
    collect: 'Collection health',
};

export const isScreenKind = (aKind: unknown): aKind is ScreenKind => typeof aKind === 'string' && (SCREEN_KINDS as readonly string[]).includes(aKind);
