import type { TFunction } from 'i18next';
import type { IconType } from 'react-icons';
import {
    LuActivity,
    LuBookOpen,
    LuBoxes,
    LuBraces,
    LuChartSpline,
    LuCloudUpload,
    LuCodeXml,
    LuDatabase,
    LuFiles,
    LuFolders,
    LuGauge,
    LuHistory,
    LuHouse,
    LuLayoutDashboard,
    LuListChecks,
    LuListTree,
    LuMicroscope,
    LuNotebookText,
    LuPlug,
    LuShieldCheck,
    LuSquareTerminal,
    LuStore,
    LuTimer,
    LuWorkflow,
} from 'react-icons/lu';
import { HIDDEN_SCREENS, SCREEN_TITLES, type ScreenKind } from '@/features/tabs/core/screens';
import { localizeScreenTitle } from '@/i18n/tabTitle';

// The left menu (#1610): the 148 build's nine groups and names, without Equipment and Query assistant.
// Names, order and icons follow the mockup (neo-web-1610-시안소스/v3/core.js, NAV).
//
// What an item does is its `opens`:
//   screen  a workspace screen's tab (features/tabs/core/screens.ts)
//   tool    the editor of a file kind: the last tab of that kind, or a new one
//   jsh     the JSH shell, a terminal tab
//   panel   only the side panel; it is never the current item (a panel is not a tab)
// `panel` on a screen or a panel item names the side panel it opens (gSelectedExtension); an item with
// one is marked while that panel is open.

export type ToolKind = 'sql' | 'tql' | 'wrk' | 'taz' | 'dsh';

/** The side panels: the existing ones keep their ids; the new ones are the workspace screens' lists. */
export type PanelId = 'DBEXPLORER' | 'BRIDGE' | 'TIMER' | 'EXPLORER' | 'SHELL' | 'APPSTORE' | 'KEY' | 'REFERENCE' | 'LIBRARY' | 'CATALOG' | 'STAGES';

export type NavItem =
    | { readonly key: ScreenKind; readonly opens: 'screen'; readonly label: string; readonly icon: IconType; readonly panel?: PanelId }
    | { readonly key: ToolKind; readonly opens: 'tool'; readonly label: string; readonly icon: IconType; readonly panel?: never }
    | { readonly key: 'jsh'; readonly opens: 'jsh'; readonly label: string; readonly icon: IconType; readonly panel?: never }
    | { readonly key: string; readonly opens: 'panel'; readonly label: string; readonly icon: IconType; readonly panel: PanelId };

// The English group titles are also the saved fold keys. Only translate them at display time.
const GROUP_LABELS = {
    Workspace: 'workspace.home.title',
    Data: 'workspace.nav.group.data.label',
    Collect: 'workspace.nav.group.collect.label',
    Analyze: 'workspace.nav.group.analyze.label',
    Visualize: 'workspace.nav.group.visualize.label',
    Monitor: 'workspace.nav.group.monitor.label',
    Develop: 'workspace.nav.group.develop.label',
    Manage: 'workspace.nav.group.manage.label',
    Help: 'workspace.nav.group.help.label',
} as const;

const TOOL_LABELS = {
    sql: 'workspace.nav.sql.label',
    tql: 'workspace.nav.tql.label',
    wrk: 'new-board.card.wrk.title',
    taz: 'workspace.nav.taz.label',
    dsh: 'new-board.card.dsh.title',
} as const satisfies Record<ToolKind, string>;

export interface NavGroup {
    readonly title: keyof typeof GROUP_LABELS;
    readonly items: readonly NavItem[];
}

const screen = (key: ScreenKind, icon: IconType, panel?: PanelId): NavItem => ({ key, opens: 'screen', label: SCREEN_TITLES[key], icon, panel });
const tool = (key: ToolKind, label: string, icon: IconType): NavItem => ({ key, opens: 'tool', label, icon });
const panel = (key: string, label: string, icon: IconType, id: PanelId): NavItem => ({ key, opens: 'panel', label, icon, panel: id });

/** The workspace screens' icons: the menu's, and their tabs' (utils/icons.tsx). */
export const SCREEN_ICONS: Readonly<Record<ScreenKind, IconType>> = {
    home: LuHouse,
    library: LuFolders,
    history: LuHistory,
    catalog: LuDatabase,
    stages: LuBoxes,
    import: LuCloudUpload,
    loads: LuListChecks,
    studio: LuMicroscope,
    system: LuGauge,
    collect: LuActivity,
};

const ALL_GROUPS: readonly NavGroup[] = [
    {
        title: 'Workspace',
        items: [screen('home', SCREEN_ICONS.home), screen('library', SCREEN_ICONS.library, 'LIBRARY'), screen('history', SCREEN_ICONS.history)],
    },
    {
        title: 'Data',
        items: [screen('catalog', SCREEN_ICONS.catalog, 'CATALOG'), screen('stages', SCREEN_ICONS.stages, 'STAGES'), panel('tree', 'Database tree', LuListTree, 'DBEXPLORER')],
    },
    {
        title: 'Collect',
        items: [
            screen('import', SCREEN_ICONS.import),
            screen('loads', SCREEN_ICONS.loads),
            panel('bridge', 'Bridges', LuPlug, 'BRIDGE'),
            panel('timer', 'Timers', LuTimer, 'TIMER'),
        ],
    },
    {
        title: 'Analyze',
        items: [
            screen('studio', SCREEN_ICONS.studio),
            tool('sql', 'SQL editor', LuCodeXml),
            tool('tql', 'TQL editor', LuWorkflow),
            tool('wrk', 'Worksheet', LuNotebookText),
            tool('taz', 'Tag Analyzer', LuChartSpline),
        ],
    },
    { title: 'Visualize', items: [tool('dsh', 'Dashboard', LuLayoutDashboard)] },
    { title: 'Monitor', items: [screen('system', SCREEN_ICONS.system), screen('collect', SCREEN_ICONS.collect)] },
    {
        title: 'Develop',
        items: [
            panel('files', 'Files & Git', LuFiles, 'EXPLORER'),
            { key: 'jsh', opens: 'jsh', label: 'JSH', icon: LuBraces },
            panel('shell', 'Shells', LuSquareTerminal, 'SHELL'),
            panel('apps', 'App Store', LuStore, 'APPSTORE'),
        ],
    },
    { title: 'Manage', items: [panel('sec', 'Security', LuShieldCheck, 'KEY')] },
    { title: 'Help', items: [panel('ref', 'Reference', LuBookOpen, 'REFERENCE')] },
];

export const NAV_GROUPS: readonly NavGroup[] = ALL_GROUPS.map((aGroup) => ({
    ...aGroup,
    items: aGroup.items.filter((aItem) => aItem.opens !== 'screen' || !HIDDEN_SCREENS.includes(aItem.key)),
}));

/** Every item, in menu order. */
export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((aGroup) => aGroup.items);

export const groupLabel = (group: NavGroup, t: TFunction) => t(GROUP_LABELS[group.title]);

export const itemLabel = (item: NavItem, t: TFunction) => {
    switch (item.opens) {
        case 'screen': return localizeScreenTitle(item.key, t);
        case 'tool': return t(TOOL_LABELS[item.key]);
        case 'panel': return t(`navigation.${item.panel.toLowerCase()}.label`);
        case 'jsh': return item.label;
    }
};

/** The new side panels (the workspace screens' lists); the others are the existing panels, drawn as they are. */
export const NEW_PANELS: readonly PanelId[] = ['LIBRARY', 'CATALOG', 'STAGES'];

/** The panel each screen with a list opens. */
export const SCREEN_PANEL: Readonly<Record<string, PanelId>> = Object.fromEntries(
    NAV_ITEMS.filter((aItem) => aItem.opens === 'screen' && aItem.panel).map((aItem) => [aItem.key, aItem.panel as PanelId]),
);

/** Keep the same name in the menu, quick find and the panel header. */
export const panelTitle = (id: PanelId, t: TFunction) => {
    const item = NAV_ITEMS.find(entry => entry.panel && entry.panel === id);
    return item ? itemLabel(item, t) : undefined;
};
