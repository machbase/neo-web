import { useState, memo } from 'react';
import {
    LuActivity,
    LuSettings2,
    LuArrowRight,
    LuArrowUpRight,
    LuChartSpline,
    LuCloudUpload,
    LuDatabase,
    LuFileClock,
    LuLayoutDashboard,
    LuPlus,
    LuRadio,
    LuSparkles,
    LuSquareTerminal,
    LuStar,
    LuTrash2,
} from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { gServerVersion } from '@/recoil/appStore';
import { useRecentFiles, removeRecentFile, type RecentFile } from '@/utils/recentFiles';
import { Toast } from '@/design-system/components';
import { STARTER_TEMPLATES, loadNeoStatzDashboard } from '../newBoard/starterTemplates';
import { useStatzAccess } from '../newBoard/widgetAccess';
import { type ToolInfo, readSetting, saveSetting, useWorkspace, toolBoard } from './workspace';
import { Metrics } from './Metrics';
import { Dialog, Empty } from './ui';

// A decorative isometric mesh, separate from the live server measurements.
const Relief = memo(function Relief() {
    const paths = Array.from({ length: 45 }, (_, j) => {
        const z = j / 44;
        return Array.from({ length: 121 }, (_, i) => {
            const x = i / 120;
            const height =
                0.75 * Math.exp(-((x - 0.42 - z * 0.15) ** 2 / 0.018 + (z - 0.42) ** 2 / 0.22)) +
                0.5 * Math.exp(-((x - 0.78 + z * 0.1) ** 2 / 0.02 + (z - 0.64) ** 2 / 0.11)) +
                0.09 * Math.sin(16 * x + z * 5) +
                0.04 * Math.cos(x * 19 - z * 7);
            return (i ? 'L' : 'M') + (x * 660 - z * 100).toFixed(1) + ' ' + (117 + z * 135 - height * 152).toFixed(1);
        }).join('');
    });
    return (
        <svg className="nw-relief" aria-hidden="true" viewBox="0 0 580 212" preserveAspectRatio="xMaxYMid slice">
            <defs>
                <linearGradient id="nw-spectrum">
                    <stop stopColor="var(--nw-inset)" stopOpacity="0" />
                    <stop offset=".38" stopColor="var(--nw-fill)" />
                    <stop offset=".71" stopColor="color-mix(in srgb,var(--nw-fill) 50%,var(--nw-blue))" />
                    <stop offset="1" stopColor="var(--nw-blue)" />
                </linearGradient>
            </defs>
            {paths.map((d, i) => (
                <path
                    key={i}
                    d={d}
                    fill="none"
                    stroke="url(#nw-spectrum)"
                    strokeWidth={i % 7 === 0 ? 1.35 : 0.85}
                    opacity={0.32 + Math.sin((i / 44) * Math.PI) * 0.61}
                />
            ))}
        </svg>
    );
});

export function Overview({ active, tools }: { active: boolean; tools: ToolInfo[] }) {
    const { page, open, tool, side, recent } = useWorkspace();
    const version = useRecoilValue(gServerVersion);
    const access = useStatzAccess();
    const recents = useRecentFiles();
    const [favorites, setFavorites] = useState<RecentFile[]>(() => {
        const files = readSetting<RecentFile[]>('stars', []);
        return Array.isArray(files)
            ? files.filter((f) => f && typeof f.path === 'string' && typeof f.name === 'string')
            : [];
    });
    const [preferences, save] = useState(() => readSetting('home', { activity: true, tools: true, recentFirst: false }));
    const [editing, customize] = useState(false);
    const toggle = (key: keyof typeof preferences) => {
        const next = { ...preferences, [key]: !preferences[key] };
        save(next);
        saveSetting('home', next);
    };
    const [which, setWhich] = useState<'recent' | 'favorites' | 'examples'>('recent');
    const [dragging, setDragging] = useState(false);
    const list = which === 'favorites' ? favorites : recents;
    const isStarred = (f: RecentFile) => favorites.some((a) => a.name === f.name && a.path === f.path);
    const star = (f: RecentFile) => {
        const next = isStarred(f) ? favorites.filter((a) => a.name !== f.name || a.path !== f.path) : [f, ...favorites];
        setFavorites(next);
        saveSetting('stars', next);
    };
    const tasks = [
        { title: 'Import data', detail: 'Preview and map a file', icon: LuCloudUpload, action: () => page('import') },
        { title: 'Explore tables', detail: 'Browse data and tags', icon: LuDatabase, action: () => page('catalog') },
        {
            title: 'Analyze signals',
            detail: 'Compare sensor trends',
            icon: LuChartSpline,
            action: () => page('catalog', { view: 'Analyze' }),
        },
        {
            title: 'Build a dashboard',
            detail: 'Create a monitoring view',
            icon: LuLayoutDashboard,
            action: () => tool('dsh'),
        },
        { title: 'Connect a source', detail: 'Set up bridges and MQTT', icon: LuRadio, action: () => side('BRIDGE') },
        { title: 'Check collection', detail: 'Find gaps and delays', icon: LuActivity, action: () => page('monitor') },
    ];
    const examples = [
        {
            id: 'result',
            title: 'Plot a measurement',
            summary: 'Learn the SQL result tools with a single point',
            build: () => ({
                type: 'sql',
                name: 'vibration.sql',
                code: "SELECT TO_CHAR(NOW, 'HH24:MI:SS') AS T_MEASURE, 2.4 AS VIBRATION;",
                autoRun: true,
            }),
        },
        ...STARTER_TEMPLATES.filter((t) => !t.needsStatz || access === 'yes'),
    ];
    return (
        <div
            className="nw-home"
            onDragOver={(e) => {
                if (e.dataTransfer.types.includes('Files')) {
                    e.preventDefault();
                    setDragging(true);
                }
            }}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
            }}
            onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) page('import', { file });
            }}
        >
            {dragging && <div className="nw-drop-overlay">Drop a file to preview it</div>}
            <header className="nw-hero">
                <Relief />
                <div className="nw-overline">
                    <i />
                    MACHBASE NEO <span>{version}</span>
                </div>
                <h1>Workspace overview</h1>
                <div className="nw-line">
                    <button className="nw-btn primary" onClick={() => tool('sql')}>
                        <LuPlus />
                        New SQL
                    </button>
                    <button className="nw-btn" onClick={() => page('assistant')}>
                        <LuSparkles />
                        Query assistant
                    </button>
                </div>
            </header>
            {editing && (
                <Dialog title="Customize Home" onClose={() => customize(false)}>
                    <p>Remember these preferences for this account on this browser.</p>
                    <label className="nw-check">
                        <input type="checkbox" checked={preferences.recentFirst} onChange={() => toggle('recentFirst')} />
                        Show recent files above tasks
                    </label>
                    <label className="nw-check">
                        <input type="checkbox" checked={preferences.activity} onChange={() => toggle('activity')} />
                        Show server activity
                    </label>
                    <label className="nw-check">
                        <input type="checkbox" checked={preferences.tools} onChange={() => toggle('tools')} />
                        Show developer tools
                    </label>
                    <button className="nw-btn primary" onClick={() => customize(false)}>
                        Done
                    </button>
                </Dialog>
            )}
            <div
                className="nw-columns"
                style={{ gridTemplateColumns: !preferences.activity && !preferences.tools ? '1fr' : undefined }}
            >
                <div className="nw-stack">
                    <section style={{ order: preferences.recentFirst ? 1 : 0 }}>
                        <div className="nw-between">
                            <h2>Start a task</h2>
                            <button
                                className="nw-icon"
                                aria-label="Customize Home"
                                title="Customize Home"
                                onClick={() => customize(true)}
                            >
                                <LuSettings2 />
                            </button>
                        </div>
                        <div className="nw-tasks">
                            {tasks.map((task) => (
                                <button key={task.title} onClick={task.action}>
                                    <task.icon />
                                    <LuArrowUpRight />
                                    <strong>{task.title}</strong>
                                    <small>{task.detail}</small>
                                </button>
                            ))}
                        </div>
                    </section>
                    <section>
                        <div className="nw-between">
                            <div className="nw-tabs">
                                {(['recent', 'favorites', 'examples'] as const).map((k) => (
                                    <button key={k} aria-pressed={which === k} onClick={() => setWhich(k)}>
                                        {k === 'recent' ? 'Recent files' : k === 'favorites' ? 'Favorites' : 'Examples'}
                                    </button>
                                ))}
                            </div>
                            <button className="nw-text" onClick={() => page('library')}>
                                My workspace <LuArrowRight />
                            </button>
                        </div>
                        {which === 'examples' || (which === 'recent' && !recents.length) ? (
                            <>
                                {which === 'recent' && (
                                    <p>Open or save a file to find it here. Try an example to get started.</p>
                                )}
                                {examples.map((ex) => (
                                    <button
                                        className="nw-row"
                                        key={ex.id}
                                        onClick={async () => {
                                            try {
                                                const fields = ex.build ? ex.build() : await loadNeoStatzDashboard();
                                                open({ ...fields, type: fields.type, name: fields.name || ex.title });
                                            } catch (e) {
                                                Toast.error(String(e));
                                            }
                                        }}
                                    >
                                        <LuSquareTerminal />
                                        <span>
                                            <strong>{ex.title}</strong>
                                            <small>{ex.summary}</small>
                                        </span>
                                        <LuArrowUpRight />
                                    </button>
                                ))}
                            </>
                        ) : list.length ? (
                            list.map((file) => (
                                <div className="nw-line nw-file" key={file.path + file.name}>
                                    <button className="nw-row" onClick={() => recent(file)}>
                                        <LuFileClock />
                                        <span>
                                            <strong>{file.name}</strong>
                                            <small>{file.path}</small>
                                        </span>
                                        <small>{new Date(file.openedAt).toLocaleDateString()}</small>
                                    </button>
                                    <button
                                        className="nw-icon"
                                        title="Favorite"
                                        aria-label={'Favorite ' + file.name}
                                        aria-pressed={isStarred(file)}
                                        onClick={() => star(file)}
                                    >
                                        <LuStar />
                                    </button>
                                    {which === 'recent' && (
                                        <button
                                            className="nw-icon"
                                            title="Remove from recent"
                                            aria-label={'Remove ' + file.name + ' from recent'}
                                            onClick={() => removeRecentFile(file)}
                                        >
                                            <LuTrash2 />
                                        </button>
                                    )}
                                </div>
                            ))
                        ) : (
                            <Empty>Star a recent file to keep it here.</Empty>
                        )}
                    </section>
                </div>
                <aside className="nw-stack">
                    {preferences.activity && <Metrics active={active} compact />}
                    {preferences.tools && (
                        <section>
                            <h2>Developer tools</h2>
                            <div className="nw-tools">
                                {tools.map((t) => (
                                    <button key={t.id} className="nw-btn" onClick={() => open(toolBoard(t))}>
                                        {t.label}
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}
                </aside>
            </div>
        </div>
    );
}
