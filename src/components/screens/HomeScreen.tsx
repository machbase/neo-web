import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuArrowRight, LuArrowUpRight, LuBraces, LuCloudUpload, LuLayoutDashboard, LuPlug, LuPlus, LuSlidersHorizontal, LuSquareTerminal, LuStar, LuX } from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { Button, IconButton, Screen, Toast } from '@/design-system/components';
import { SCREEN_ICONS } from '@/components/workspaceNav/menu';
import { requestSidePanel } from '@/components/workspaceNav/useNavActions';
import { STARTER_TEMPLATES, type StarterTemplate } from '@/components/newBoard/starterTemplates';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { gServerVersion } from '@/recoil/appStore';
import { gShellList } from '@/recoil/recoil';
import { extractionExtension } from '@/utils';
import { showTranslatedToast } from '@/i18n/LiveText';
import icons from '@/utils/icons';
import { toggleFavoriteFile, useFavoriteFiles, type FavoriteFile } from '@/utils/favoriteFiles';
import { documentIdOf, removeRecentFile, restoreRecentFile, sameFile, useRecentFilesAndDocuments, type RecentFile } from '@/utils/recentFiles';
import { useShortTime } from '@/utils/shortTime';
import { HOME_LISTS, homeListLabel, useHomeSettings, type HomeList, type HomeSettings } from './home/homeSettings';
import { HomeSettingsModal } from './home/HomeSettingsModal';
import { IntakeArt } from './home/IntakeArt';
import { ServerActivity } from './home/ServerActivity';
import { useFileDrop } from './home/useFileDrop';
import { useHomeOpen, type HomeTool } from './home/useHomeOpen';
import { useMetricsAccess } from './home/useMetricsAccess';
import { useLibrary } from './library/useLibrary';
import styles from './home/Home.module.scss';

// Home (#1610) — the 148 build's home, drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.home and
// pages.css 「홈 148 짜임」): a banner, six cards that start a task, recent files, favorites and examples, the
// server's activity and the developer tools (the last two can be put away in Home settings). Equipment and the query assistant are left out (not in the menu).
// No header row: the banner is the screen's title.
// Tables: none of its own; server activity reads `_NEO_STATZ` and `V$STORAGE_USAGE` (design 2.5).
// Register: features/tabs/core/screens.ts (kind 'home'), components/screens/index.ts (renderer).

/** The 148 build's first example: one measurement, to learn the SQL result tools. */
const PLOT_EXAMPLE: StarterTemplate = {
    id: 'plot-measurement',
    snippet: '',
    build: () => ({
        type: 'sql',
        name: 'vibration.sql',
        path: '',
        code: "SELECT TO_CHAR(NOW, 'HH24:MI:SS') AS T_MEASURE, 2.4 AS VIBRATION;",
        savedCode: false,
        autoRun: true,
    }),
};
const EXAMPLES: readonly StarterTemplate[] = [PLOT_EXAMPLE, ...STARTER_TEMPLATES];
const exampleType = (aTemplate: StarterTemplate) => (aTemplate.build ? String(aTemplate.build().type) : 'dsh');

/** The editors of the developer tools' first row, in the mockup's order; JSH and Shell are the second. */
const EDITORS: readonly HomeTool[] = [
    { type: 'sql', label: 'SQL' },
    { type: 'tql', label: 'TQL' },
    { type: 'taz', label: 'Tag Analyzer' },
    { type: 'dsh', label: 'Dashboard' },
    { type: 'wrk', label: 'Worksheet' },
];

/** The file tree's icon of the type. */
const TypeIcon = ({ type }: { type: string }) => (
    <i className={styles.typeIcon} aria-hidden="true">
        {icons(type)}
    </i>
);

const Row = ({ type, title, detail, time, onClick, testId }: { type: string; title: string; detail: string; time?: string; onClick: () => void; testId: string }) => (
    <button type="button" className={styles.row} onClick={onClick} data-testid={testId}>
        <TypeIcon type={type} />
        <span className={styles.rowText}>
            <b title={title}>{title}</b>
            <em>
                <span title={detail}>{detail}</span>
                {time ? <time>{` · ${time}`}</time> : null}
            </em>
        </span>
        <LuArrowUpRight className={styles.rowArrow} aria-hidden="true" />
    </button>
);

interface FileRowProps {
    file: FavoriteFile;
    /** When it was last opened, for one still in the recent files. */
    openedAt?: number;
    starred: boolean;
    onOpen: () => void;
    onStar: () => void;
    /** Takes it off the recent files. */
    onRemove?: () => void;
    /** The workspace a document is in, once that is known. */
    workspace?: string;
}

const FileRow = ({ file, openedAt, starred, onOpen, onStar, onRemove, workspace }: FileRowProps) => {
    const { t } = useTranslation();
    const sKey = encodeURIComponent(file.path + file.name);
    const shortTime = useShortTime();
    const sStarTip = starred ? t('workspace.home.favorite-remove.tooltip') : t('workspace.home.favorite-add.tooltip');
    return (
        <div className={styles.fileRow}>
            <Row
                type={extractionExtension(file.name).toLowerCase()}
                title={file.name}
                detail={documentIdOf(file) === undefined ? file.path : (workspace ?? t('workspace.library.title'))}
                time={openedAt ? shortTime(openedAt) : undefined}
                onClick={onOpen}
                testId={`home-${onRemove ? 'recent' : 'favorite'}-${sKey}`}
            />
            <span className={styles.rowActions}>
                {onRemove ? (
                    <IconButton
                        variant="ghost"
                        size="icon"
                        className={styles.buttonSmall}
                        icon={<LuX size={16} />}
                        aria-label={t('workspace.home.recent-remove.aria-label', { name: file.name })}
                        title={t('workspace.home.recent-remove.tooltip')}
                        onClick={onRemove}
                        data-testid={`home-remove-${sKey}`}
                    />
                ) : null}
                <IconButton
                    variant="ghost"
                    size="icon"
                    className={`${styles.buttonSmall} ${starred ? styles.starred : ''}`}
                    icon={<LuStar size={16} />}
                    aria-label={t('workspace.home.favorite.aria-label', { name: file.name })}
                    aria-pressed={starred}
                    title={sStarTip}
                    onClick={onStar}
                    data-testid={`home-star-${sKey}`}
                />
            </span>
        </div>
    );
};

export const HomeScreen = () => {
    const { t } = useTranslation();
    const open = useHomeOpen();
    const sActive = useActiveTabKind() === 'home';
    const sVersion = useRecoilValue(gServerVersion);
    const sShells: HomeTool[] = useRecoilValue<any>(gShellList) ?? [];
    const sRecents = useRecentFilesAndDocuments();
    const metrics = useMetricsAccess();
    const sFavorites = useFavoriteFiles();
    const { loadedAt, loading, reload, workspaceNameOf } = useLibrary();
    // a document's row names the workspace it is in, which only the list tells
    const sHasDocuments = [...sRecents, ...sFavorites].some((aFile) => documentIdOf(aFile) !== undefined);
    useEffect(() => {
        if (sActive && sHasDocuments && loadedAt === undefined && !loading) void reload();
        // once a visit: one that failed is not asked for again and again
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sActive, sHasDocuments]);
    const workspaceOf = (aFile: FavoriteFile) => workspaceNameOf(documentIdOf(aFile) ?? '');
    const [sSettings, saveSettings] = useHomeSettings();
    const [sList, setList] = useState<HomeList>(sSettings.list);
    const [sIsSettingsOpen, setIsSettingsOpen] = useState(false);
    const drop = useFileDrop(open.dropped);
    const sListTabs = useRef<HTMLDivElement>(null);

    const sTasks = [
        { key: 'import', icon: SCREEN_ICONS.import, title: t('workspace.home.import.label'), detail: t('workspace.home.import.description'), onClick: () => open.screen('import') },
        { key: 'catalog', icon: SCREEN_ICONS.catalog, title: t('workspace.home.catalog.label'), detail: t('workspace.home.catalog.description'), onClick: () => open.screen('catalog') },
        { key: 'studio', icon: SCREEN_ICONS.studio, title: t('workspace.home.studio.label'), detail: t('workspace.home.studio.description'), onClick: () => open.screen('studio') },
        {
            key: 'dashboard',
            icon: LuLayoutDashboard,
            title: t('workspace.home.dashboard.label'),
            detail: t('workspace.home.dashboard.description'),
            onClick: () => open.tool({ type: 'dsh', label: 'Dashboard' }),
        },
        { key: 'bridge', icon: LuPlug, title: t('workspace.home.bridge.label'), detail: t('workspace.home.bridge.description'), onClick: () => requestSidePanel('BRIDGE') },
        { key: 'collect', icon: SCREEN_ICONS.collect, title: t('workspace.home.collect.label'), detail: t('workspace.home.collect.description'), onClick: () => open.screen('collect') },
    ];
    const sExamples = EXAMPLES.filter((aTemplate) => !aTemplate.needsStatz || metrics.access === 'yes');
    const sHasAside = sSettings.activity || sSettings.tools;
    const sJsh = (Array.isArray(sShells) ? sShells : []).find((aShell) => aShell.id === 'JSH');

    const examples = sExamples.map((aTemplate) => (
        <Row
            key={aTemplate.id}
            type={exampleType(aTemplate)}
            title={t(`new-board.template.${aTemplate.id}.title`)}
            detail={t(`new-board.template.${aTemplate.id}.summary`, { chartTab: t('sql-ui.chart.label') })}
            onClick={() => open.example(aTemplate)}
            testId={`home-example-${aTemplate.id}`}
        />
    ));

    const changeSettings = (aSettings: HomeSettings) => {
        saveSettings(aSettings);
        setList(aSettings.list);
        setIsSettingsOpen(false);
    };
    // the row goes away with its buttons: the focus moves to the list's tab
    const focusList = () => sListTabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    /** One that is gone leaves the list, with the button pressed. Focus that has moved on by then stays. */
    const openRecent = async (aFile: RecentFile) => {
        const sPressed = document.activeElement;
        const sIsGone = await open.file(aFile);
        if (sIsGone && (document.activeElement === sPressed || document.activeElement === document.body)) focusList();
    };
    const removeRecent = (aFile: RecentFile) => {
        removeRecentFile(aFile);
        focusList();
        showTranslatedToast(Toast.info, (t) => t('workspace.home.recent-remove.success'), { id: 'home-recent-remove', action: { label: t('new-board.undo.label'), onClick: () => restoreRecentFile(aFile) } });
    };
    const star = (aFile: FavoriteFile) => {
        if (!toggleFavoriteFile(aFile) && sList === 'favorites') focusList();
    };
    const isStarred = (aFile: FavoriteFile) => sFavorites.some((aItem) => sameFile(aItem, aFile));

    const list = () => {
        if (sList === 'examples') return examples;
        if (sList === 'favorites')
            return sFavorites.length ? (
                sFavorites.map((aFile) => (
                    <FileRow
                        key={aFile.path + aFile.name}
                        file={aFile}
                        openedAt={sRecents.find((aRecent) => sameFile(aRecent, aFile))?.openedAt}
                        starred
                        workspace={workspaceOf(aFile)}
                        onOpen={() => open.file(aFile)}
                        onStar={() => star(aFile)}
                    />
                ))
            ) : (
                <p className={styles.empty}>{t('workspace.home.favorites.message')}</p>
            );
        return sRecents.length ? (
            sRecents.map((aFile) => (
                <FileRow
                    key={aFile.path + aFile.name}
                    file={aFile}
                    openedAt={aFile.openedAt}
                    starred={isStarred(aFile)}
                    workspace={workspaceOf(aFile)}
                    onOpen={() => openRecent(aFile)}
                    onStar={() => star(aFile)}
                    onRemove={() => removeRecent(aFile)}
                />
            ))
        ) : (
            <>
                <p className={styles.empty}>{t('workspace.home.empty.message')}</p>
                {examples}
            </>
        );
    };

    const screen = (
        <Screen.Root data-testid="screen-home">
            <Screen.Body>
                <div className={styles.home}>
                    <section className={styles.hero}>
                        <IntakeArt />
                        <div className={styles.heroText}>
                            <small className={styles.overline}>
                                <i aria-hidden="true" />
                                {t('workspace.home.brand.label')} {sVersion ? <span>{sVersion}</span> : null}
                            </small>
                            {/* the screen's focus target, as Screen.Header's title is on the other screens */}
                            <h1 tabIndex={-1} data-screen-title>
                                {t('workspace.nav.home.label')}
                            </h1>
                            <div className={styles.heroActions}>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    className={styles.button}
                                    icon={<LuPlus size={15} />}
                                    onClick={() => open.tool({ type: 'sql', label: 'SQL' })}
                                    data-testid="home-new-sql"
                                >
                                    {t('workspace.home.new-sql.label')}
                                </Button>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    className={`${styles.button} ${styles.buttonQuiet}`}
                                    icon={<LuCloudUpload size={15} />}
                                    onClick={() => open.screen('import')}
                                    data-testid="home-import"
                                >
                                    {t('workspace.home.import.label')}
                                </Button>
                                <IconButton
                                    variant="ghost"
                                    size="icon"
                                    className={styles.buttonIcon}
                                    icon={<LuSlidersHorizontal size={16} />}
                                    aria-label={t('workspace.home.settings.title')}
                                    title={t('workspace.home.settings.title')}
                                    aria-haspopup="dialog"
                                    onClick={() => setIsSettingsOpen(true)}
                                    data-testid="home-settings"
                                />
                            </div>
                        </div>
                    </section>

                    <div className={sHasAside ? styles.columns : styles.column}>
                        <div className={styles.side}>
                            <section aria-labelledby="home-tasks-title">
                                <h2 id="home-tasks-title" className={styles.heading}>
                                    {t('workspace.home.tasks.title')}
                                </h2>
                                <div className={styles.tasks}>
                                    {sTasks.map(({ key, icon: Icon, title, detail, onClick }) => (
                                        <button key={key} type="button" className={styles.task} onClick={onClick} data-testid={`home-task-${key}`}>
                                            <Icon className={styles.taskIcon} aria-hidden="true" />
                                            <span className={styles.taskText}>
                                                <b title={title}>{title}</b>
                                                <em title={detail}>{detail}</em>
                                            </span>
                                            <LuArrowUpRight className={styles.taskArrow} aria-hidden="true" />
                                        </button>
                                    ))}
                                </div>
                            </section>

                            <section>
                                <div className={styles.listHead}>
                                    <div ref={sListTabs} className={styles.listTabs} role="tablist" aria-label={t('group-kind.file.many.label')}>
                                        {HOME_LISTS.map((key) => (
                                            <button
                                                key={key}
                                                type="button"
                                                role="tab"
                                                aria-selected={sList === key}
                                                className={sList === key ? styles.listTabMarker : styles.listTab}
                                                onClick={() => setList(key)}
                                                data-testid={`home-list-${key}`}
                                            >
                                                {homeListLabel(key, t)}
                                            </button>
                                        ))}
                                    </div>
                                    <button type="button" className={styles.more} onClick={() => open.screen('library')} data-testid="home-my-workspace">
                                        {t('workspace.library.title')} <LuArrowRight aria-hidden="true" />
                                    </button>
                                </div>
                                <div role="tabpanel" className={styles.list}>
                                    {list()}
                                </div>
                            </section>
                        </div>

                        {sHasAside ? (
                            <div className={styles.aside}>
                                {sSettings.activity ? <ServerActivity active={sActive} access={metrics.access} onAskAccess={metrics.askAgain} onDetails={() => open.screen('system')} /> : null}
                                {sSettings.tools ? (
                                    <section aria-labelledby="home-tools-title">
                                        <h2 id="home-tools-title" className={styles.heading}>
                                            {t('workspace.home.tools.title')}
                                        </h2>
                                        <div className={styles.tools}>
                                            <div className={styles.toolNew}>
                                                {EDITORS.map((aTool) => (
                                                    <button key={aTool.type} type="button" onClick={() => open.tool(aTool)} data-testid={`home-tool-${aTool.type}`}>
                                                        <TypeIcon type={aTool.type} />
                                                        {aTool.type === 'taz' ? t('workspace.nav.taz.label') : t(`new-board.card.${aTool.type}.title`)}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className={styles.toolOpen}>
                                                {sJsh ? (
                                                    <button type="button" onClick={() => open.tool(sJsh)} data-testid="home-tool-jsh">
                                                        <LuBraces aria-hidden="true" />
                                                        {sJsh.id}
                                                    </button>
                                                ) : null}
                                                <button type="button" onClick={() => requestSidePanel('SHELL')} data-testid="home-tool-shell">
                                                    <LuSquareTerminal aria-hidden="true" />
                                                    {t('group-kind.shell.one.label')}
                                                </button>
                                            </div>
                                        </div>
                                    </section>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                </div>
            </Screen.Body>
        </Screen.Root>
    );

    return (
        <div className={styles.dropArea} {...drop.handlers}>
            {screen}
            {drop.isOver ? (
                <div className={styles.dropOverlay} aria-hidden="true" data-testid="home-drop-overlay">
                    <b>{t('workspace.home.drop.title')}</b>
                    <span>{t('workspace.home.drop.body')}</span>
                </div>
            ) : null}
            {sIsSettingsOpen ? <HomeSettingsModal settings={sSettings} onSave={changeSettings} onClose={() => setIsSettingsOpen(false)} /> : null}
        </div>
    );
};
