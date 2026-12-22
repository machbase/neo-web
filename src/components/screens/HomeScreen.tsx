import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IconType } from 'react-icons';
import {
    LuArrowRight,
    LuArrowUpRight,
    LuChartSpline,
    LuCloudUpload,
    LuCodeXml,
    LuFile,
    LuLayoutDashboard,
    LuNotebookText,
    LuPlug,
    LuPlus,
    LuWorkflow,
} from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { Button, Screen } from '@/design-system/components';
import { SCREEN_ICONS } from '@/components/workspaceNav/menu';
import { requestSidePanel } from '@/components/workspaceNav/useNavActions';
import { STARTER_TEMPLATES, type StarterTemplate } from '@/components/newBoard/starterTemplates';
import { useStatzAccess } from '@/components/newBoard/widgetAccess';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { gServerVersion } from '@/recoil/appStore';
import { gShellList } from '@/recoil/recoil';
import { extractionExtension } from '@/utils';
import { useRecentFiles } from '@/utils/recentFiles';
import { useShortTime } from '@/utils/shortTime';
import { Relief } from './home/Relief';
import { ServerActivity } from './home/ServerActivity';
import { useHomeOpen, type HomeTool } from './home/useHomeOpen';
import styles from './home/Home.module.scss';

// Home (#1610) — the 148 build's home, drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.home and
// pages.css 「홈 148 짜임」): a banner, six cards that start a task, recent files and examples, the server's
// activity and the developer tools. Equipment and the query assistant are left out (not in the menu).
// No header row: the banner is the screen's title.
// Tables: none of its own; server activity reads `_NEO_STATZ` and `V$STORAGE_USAGE` (design 2.5).
// Register: features/tabs/core/screens.ts (kind 'home'), components/screens/index.ts (renderer).

/** A file type's icon, coloured by its file-type token (icon-sql, icon-tql…). */
const TYPE_ICONS: Readonly<Record<string, IconType>> = { sql: LuCodeXml, tql: LuWorkflow, dsh: LuLayoutDashboard, wrk: LuNotebookText, taz: LuChartSpline };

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

/** The editors of the tools row, in the mockup's order; JSH and Shell follow. */
const EDITORS: readonly HomeTool[] = [
    { type: 'sql', label: 'SQL' },
    { type: 'tql', label: 'TQL' },
    { type: 'taz', label: 'Tag Analyzer' },
    { type: 'dsh', label: 'Dashboard' },
    { type: 'wrk', label: 'Worksheet' },
];

type ListTab = 'recent' | 'examples';

const TypeIcon = ({ type }: { type: string }) => {
    const Icon = TYPE_ICONS[type] ?? LuFile;
    return (
        <i className={`${styles.typeIcon} ${styles[`type-${type}`] ?? ''}`} aria-hidden="true">
            <Icon />
        </i>
    );
};

const Row = ({ type, title, detail, onClick, testId }: { type: string; title: string; detail: string; onClick: () => void; testId: string }) => (
    <button type="button" className={styles.row} onClick={onClick} data-testid={testId}>
        <TypeIcon type={type} />
        <span className={styles.rowText}>
            <b>{title}</b>
            <em>{detail}</em>
        </span>
        <LuArrowUpRight className={styles.rowArrow} aria-hidden="true" />
    </button>
);

export const HomeScreen = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const open = useHomeOpen();
    const sActive = useActiveTabKind() === 'home';
    const sVersion = useRecoilValue(gServerVersion);
    const sShells: HomeTool[] = useRecoilValue<any>(gShellList) ?? [];
    const sRecents = useRecentFiles();
    const sStatz = useStatzAccess();
    const [sList, setList] = useState<ListTab>('recent');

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
    const sExamples = EXAMPLES.filter((aTemplate) => !aTemplate.needsStatz || sStatz === 'yes');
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

    return (
        <Screen.Root data-testid="screen-home">
            <Screen.Body>
                <div className={styles.home}>
                    <section className={styles.hero}>
                        <Relief />
                        <div className={styles.heroText}>
                            <small className={styles.overline}>
                                <i aria-hidden="true" />
                                {t('workspace.home.brand.label')} {sVersion ? <span>{sVersion}</span> : null}
                            </small>
                            {/* the screen's focus target, as Screen.Header's title is on the other screens */}
                            <h1 tabIndex={-1} data-screen-title>
                                {t('workspace.home.title')}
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
                            </div>
                        </div>
                    </section>

                    <div className={styles.columns}>
                        <div className={styles.side}>
                            <section aria-labelledby="home-tasks-title">
                                <h2 id="home-tasks-title" className={styles.heading}>
                                    {t('workspace.home.tasks.title')}
                                </h2>
                                <div className={styles.tasks}>
                                    {sTasks.map(({ key, icon: Icon, title, detail, onClick }) => (
                                        <button key={key} type="button" className={styles.task} onClick={onClick} data-testid={`home-task-${key}`}>
                                            <Icon className={styles.taskIcon} aria-hidden="true" />
                                            <LuArrowUpRight className={styles.taskArrow} aria-hidden="true" />
                                            <b>{title}</b>
                                            <em>{detail}</em>
                                        </button>
                                    ))}
                                </div>
                            </section>

                            <section>
                                <div className={styles.listHead}>
                                    <div className={styles.listTabs} role="tablist" aria-label={t('group-kind.file.many.label')}>
                                        {(['recent', 'examples'] as const).map((aTab) => (
                                            <button
                                                key={aTab}
                                                type="button"
                                                role="tab"
                                                aria-selected={sList === aTab}
                                                className={sList === aTab ? styles.listTabMarker : styles.listTab}
                                                onClick={() => setList(aTab)}
                                                data-testid={`home-list-${aTab}`}
                                            >
                                                {aTab === 'recent' ? t('workspace.home.recent.label') : t('workspace.home.examples.label')}
                                            </button>
                                        ))}
                                    </div>
                                    <button type="button" className={styles.more} onClick={() => open.screen('library')} data-testid="home-my-workspace">
                                        {t('workspace.library.title')} <LuArrowRight aria-hidden="true" />
                                    </button>
                                </div>
                                <div role="tabpanel" className={styles.list}>
                                    {sList === 'examples' ? (
                                        examples
                                    ) : sRecents.length ? (
                                        sRecents.map((aFile) => (
                                            <Row
                                                key={aFile.path + aFile.name}
                                                type={extractionExtension(aFile.name).toLowerCase()}
                                                title={aFile.name}
                                                detail={`${aFile.path} · ${shortTime(aFile.openedAt)}`}
                                                onClick={() => open.recent(aFile)}
                                                testId={`home-recent-${encodeURIComponent(aFile.path + aFile.name)}`}
                                            />
                                        ))
                                    ) : (
                                        <>
                                            <p className={styles.empty}>{t('workspace.home.empty.message')}</p>
                                            {examples}
                                        </>
                                    )}
                                </div>
                            </section>
                        </div>

                        <div className={styles.aside}>
                            <ServerActivity active={sActive} onDetails={() => open.screen('system')} />
                            <section aria-labelledby="home-tools-title">
                                <h2 id="home-tools-title" className={styles.heading}>
                                    {t('workspace.home.tools.title')}
                                </h2>
                                <div className={styles.tools}>
                                    {EDITORS.map((aTool) => (
                                        <Button
                                            key={aTool.type}
                                            variant="secondary"
                                            size="sm"
                                            className={`${styles.button} ${styles.buttonQuiet}`}
                                            onClick={() => open.tool(aTool)}
                                            data-testid={`home-tool-${aTool.type}`}
                                        >
                                            {aTool.type === 'taz' ? t('workspace.nav.taz.label') : t(`new-board.card.${aTool.type}.title`)}
                                        </Button>
                                    ))}
                                    {sJsh ? (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            className={`${styles.button} ${styles.buttonQuiet}`}
                                            onClick={() => open.tool(sJsh)}
                                            data-testid="home-tool-jsh"
                                        >
                                            {sJsh.id}
                                        </Button>
                                    ) : null}
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        className={`${styles.button} ${styles.buttonQuiet}`}
                                        onClick={() => requestSidePanel('SHELL')}
                                        data-testid="home-tool-shell"
                                    >
                                        {t('group-kind.shell.one.label')}
                                    </Button>
                                </div>
                            </section>
                        </div>
                    </div>
                </div>
            </Screen.Body>
        </Screen.Root>
    );
};
