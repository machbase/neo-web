import { useEffect, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import {
    LuActivity,
    LuGauge,
    LuBookOpen,
    LuBoxes,
    LuChartSpline,
    LuChevronDown,
    LuChevronRight,
    LuCloudUpload,
    LuDatabase,
    LuFileClock,
    LuFolderOpen,
    LuHouse,
    LuLayoutDashboard,
    LuNotebookText,
    LuPanelLeft,
    LuPlug,
    LuSearch,
    LuShieldCheck,
    LuSparkles,
    LuSquareTerminal,
    LuTimer,
    LuWorkflow,
    LuX,
    LuLibrary,
    LuWaypoints,
    LuBraces,
    LuFolders,
    LuArrowUpRight,
    LuPanelsTopLeft,
    LuCodeXml,
} from 'react-icons/lu';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { gBoardList, gSelectedBoard, gSelectedExtension, gSelectedTab } from '@/recoil/recoil';
import { getUserName } from '@/utils';
import { readSetting, saveSetting, useWorkspace } from './workspace';
import { useTables } from './catalog';
import { matchTarget, useDataSearch, type DataMatch } from './dataSearch';
import { SearchLabel, SearchStatus, SearchIcon } from './SearchLabel';
import { useRecentFiles } from '@/utils/recentFiles';

interface Destination {
    title: string;
    icon: IconType;
    action: () => void;
    active?: boolean;
    hit?: DataMatch;
    key: string;
}

export function Navigation({ account, canUse }: { account: React.ReactNode; canUse: () => boolean }) {
    const { page, side, tool, recent, shells } = useWorkspace();
    const current = useRecoilValue(gSelectedBoard);
    const boards = useRecoilValue(gBoardList);
    const select = useSetRecoilState(gSelectedTab);
    const extension = useRecoilValue(gSelectedExtension);
    const [collapsed, setCollapsed] = useState(
        () => window.innerWidth < 800 || readSetting('compact', window.innerWidth < 1040),
    );
    useEffect(() => {
        const narrow = () => {
            if (window.innerWidth < 800) setCollapsed(true);
        };
        window.addEventListener('resize', narrow);
        return () => window.removeEventListener('resize', narrow);
    }, []);
    const [folded, setFolded] = useState<string[]>([]);
    const [search, setSearch] = useState(false);
    const [query, setQuery] = useState('');
    const [focus, setFocus] = useState(0);
    const dialog = useRef<HTMLDialogElement>(null);
    const recents = useRecentFiles();
    const user = getUserName();
    const active = current?.type === 'workbench' ? current.code.page : current?.type;
    const dest = (title: string, icon: IconType, key: string, action: () => void): Destination => ({
        title,
        icon,
        key,
        action,
        active: extension ? extension === key : active === key,
    });
    const panel = (title: string, icon: IconType, key: string) =>
        dest(title, icon, key, () => side(extension === key ? '' : key));
    const groups = [
        {
            title: 'Workspace',
            items: [
                dest('Home', LuHouse, 'home', () => page('home')),
                dest('My workspace', LuFolders, 'library', () => page('library')),
                dest('Query history', LuFileClock, 'history', () => page('history')),
            ],
        },
        {
            title: 'Data',
            items: [
                dest('Data explorer', LuDatabase, 'catalog', () => page('catalog')),
                panel('Database tree', LuLibrary, 'DBEXPLORER'),
                dest('Equipment', LuBoxes, 'assets', () => page('assets')),
            ],
        },
        {
            title: 'Collect',
            items: [
                dest('Import data', LuCloudUpload, 'import', () => page('import')),
                panel('Bridges & MQTT', LuPlug, 'BRIDGE'),
                panel('Timers', LuTimer, 'TIMER'),
            ],
        },
        {
            title: 'Analyze',
            items: [
                dest('SQL editor', LuSquareTerminal, 'sql', () => tool('sql')),
                dest('TQL editor', LuWorkflow, 'tql', () => tool('tql')),
                dest('Worksheet', LuNotebookText, 'wrk', () => tool('wrk')),
                dest('Tag Analyzer', LuChartSpline, 'taz', () => tool('taz')),
                dest('Query assistant', LuSparkles, 'assistant', () => page('assistant')),
            ],
        },
        { title: 'Visualize', items: [dest('Dashboard', LuLayoutDashboard, 'dsh', () => tool('dsh'))] },
        {
            title: 'Monitor',
            items: [
                dest('System status', LuGauge, 'system', () => page('system')),
                dest('Collection health', LuActivity, 'monitor', () => page('monitor')),
            ],
        },
        {
            title: 'Develop',
            items: [
                panel('Files & Git', LuFolderOpen, 'EXPLORER'),
                ...(shells.some((s: { id: string }) => s.id === 'JSH')
                    ? [dest('JSH', LuBraces, 'JSH', () => tool('term', 'JSH'))]
                    : []),
                panel('Shells', LuCodeXml, 'SHELL'),
                panel('App Store', LuPanelsTopLeft, 'APPSTORE'),
            ],
        },
        { title: 'Manage', items: [panel('Security', LuShieldCheck, 'KEY')] },
        { title: 'Help', items: [panel('Reference', LuBookOpen, 'REFERENCE')] },
    ];
    const searching = search && query.trim().length > 0;
    const catalog = useTables(searching);
    const data = useDataSearch(catalog.tables, searching && !catalog.busy && !catalog.error ? query : '');
    const commands: Destination[] = search
        ? [
              ...groups.flatMap((g) => g.items),
              ...boards.map((b) => dest(b.name, LuArrowUpRight, b.id, () => select(b.id))),
              ...recents.map((f) => dest(f.path + f.name, LuFileClock, f.path + f.name, () => recent(f))),
          ].filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()))
        : [];
    for (const hit of data.hits) {
        commands.push({
            key: hit.table.full + hit.title,
            title: hit.title,
            icon: LuDatabase,
            hit,
            action: () => page('catalog', matchTarget(hit)),
        });
    }
    const activate = (item?: Destination) => {
        if (!item || !canUse()) return;
        setSearch(false);
        item.action();
        if (window.innerWidth < 800) setCollapsed(true);
    };
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (
                (e.metaKey || e.ctrlKey) &&
                e.key.toLowerCase() === 'k' &&
                !document.querySelector('dialog[open]:not(.nw-palette)')
            ) {
                e.preventDefault();
                if (canUse()) setSearch((v) => !v);
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [canUse]);
    useEffect(() => {
        if (search) {
            setQuery('');
            setFocus(0);
            dialog.current?.showModal();
            dialog.current?.querySelector('input')?.focus();
        } else dialog.current?.close();
    }, [search]);
    useEffect(() => {
        dialog.current?.querySelector('.is-selected')?.scrollIntoView?.({ block: 'nearest' });
    }, [focus]);
    return (
        <nav className={'nw-nav' + (collapsed ? ' is-compact' : '')} aria-label="Workspace navigation">
            <div className="nw-brand">
                <button className="nw-logo" aria-label="Machbase Neo home" onClick={() => activate(groups[0].items[0])}>
                    <svg viewBox="0 0 32 32" aria-hidden="true">
                        <path
                            d="M3 23V10l7 5v11M10 26V7l7 5v13M17 25V4l7 5v12l5-4"
                            stroke="currentColor"
                            fill="none"
                            strokeWidth="3"
                            strokeLinejoin="round"
                            strokeLinecap="round"
                        />
                    </svg>
                    <span>
                        Machbase <b>Neo</b>
                    </span>
                </button>
                <button
                    className="nw-icon"
                    onClick={() => {
                        setCollapsed(!collapsed);
                        saveSetting('compact', !collapsed);
                    }}
                    aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
                    title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
                >
                    <LuPanelLeft />
                </button>
            </div>
            <button
                className="nw-find"
                title="Quick search (Ctrl+K)"
                aria-label="Quick search"
                onClick={() => canUse() && setSearch(true)}
            >
                <LuSearch />
                <span>Quick search</span>
                <kbd>Ctrl K</kbd>
            </button>
            <div className="nw-nav-scroll">
                {groups.map((g) => (
                    <section key={g.title}>
                        <button
                            className="nw-nav-label"
                            onClick={() =>
                                setFolded((old) =>
                                    old.includes(g.title) ? old.filter((t) => t !== g.title) : [...old, g.title],
                                )
                            }
                            aria-expanded={!folded.includes(g.title)}
                        >
                            {g.title}
                            {folded.includes(g.title) ? <LuChevronRight /> : <LuChevronDown />}
                        </button>
                        {(collapsed || !folded.includes(g.title)) &&
                            g.items.map((item) => (
                                <button
                                    key={item.key}
                                    data-testid={'nav-' + item.key}
                                    aria-label={item.title}
                                    title={item.title}
                                    aria-current={item.active ? 'page' : undefined}
                                    className={'nw-nav-link' + (item.active ? ' is-active' : '')}
                                    onClick={() => activate(item)}
                                >
                                    <item.icon />
                                    <span>{item.title}</span>
                                </button>
                            ))}
                    </section>
                ))}
            </div>
            <div className="nw-account">
                <span className="nw-avatar">
                    {String(user || '?')
                        .slice(0, 2)
                        .toUpperCase()}
                </span>
                <div>
                    <strong>{String(user || '').toUpperCase()}</strong>
                    <small>{window.location.host}</small>
                </div>
                {account}
            </div>
            <dialog
                ref={dialog}
                className="nw-palette"
                aria-label="Quick search"
                onCancel={() => setSearch(false)}
                onClick={(e) => {
                    if (e.target === dialog.current) setSearch(false);
                }}
            >
                <div className="nw-form">
                    <div className="nw-line">
                        <LuWaypoints />
                        <input
                            placeholder="Find tables, columns, tags, equipment or tools"
                            aria-label="Search data and tools"
                            maxLength={120}
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value);
                                setFocus(0);
                            }}
                            onKeyDown={(e) => {
                                if (e.nativeEvent.isComposing) return;
                                if (e.key === 'Enter') activate(commands[focus]);
                                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    setFocus(
                                        (f) =>
                                            (f + (e.key === 'ArrowDown' ? 1 : -1) + commands.length) %
                                            (commands.length || 1),
                                    );
                                }
                            }}
                        />
                        <button className="nw-icon" aria-label="Close search" onClick={() => setSearch(false)}>
                            <LuX />
                        </button>
                    </div>
                    <div className="nw-options">
                        {commands.map((c, i) => (
                            <button key={c.key + i} className={focus === i ? 'is-selected' : ''} onClick={() => activate(c)}>
                                {c.hit ? <SearchIcon hit={c.hit} /> : <c.icon />}
                                {c.hit ? <SearchLabel hit={c.hit} /> : c.title}
                            </button>
                        ))}
                        {searching && (
                            <SearchStatus
                                data={data}
                                loading={catalog.busy}
                                error={catalog.error}
                                empty={!commands.length}
                            />
                        )}
                    </div>
                </div>
            </dialog>
        </nav>
    );
}
