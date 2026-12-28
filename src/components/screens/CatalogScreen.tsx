import { useTranslation } from 'react-i18next';
import { Fragment, useEffect, useRef, useState } from 'react';
import { LuArrowUpRight, LuCloudUpload, LuCodeXml, LuDatabase, LuDownload, LuMicroscope, LuRefreshCw, LuSlidersHorizontal, LuTriangleAlert } from 'react-icons/lu';
import { useSetRecoilState } from 'recoil';
import { newestRowsSql, type CatalogTable } from '@/api/repository/catalog';
import { STUDIO_TABLE_KINDS, studioNumericColumns } from '@/api/repository/studio';
import { formatRowCount } from '@/components/side/DBExplorer/utils';
import { chooseFromList } from '@/components/workspaceNav/useNavActions';
import { Button, IconButton, Menu, Screen } from '@/design-system/components';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs } from '@/features/tabs/runtime';
import type { CatalogTarget } from '@/recoil/catalog';
import { gStudioSources } from '@/recoil/stages';
import icons from '@/utils/icons';
import { formatAgo, formatCount, formatPlace } from './catalog/catalogModel';
import { DataTab } from './catalog/DataTab';
import { ColumnsTab, DdlTab, IndexesTab } from './catalog/DefinitionTabs';
import { ExportModal } from './catalog/ExportModal';
import { FileScreen } from './catalog/FileScreen';
import { OverviewTab } from './catalog/OverviewTab';
import { ColumnStatsTab, TagStatsTab } from './catalog/StatsTab';
import { TagsTab } from './catalog/TagsTab';
import { useCatalogTables } from './catalog/useCatalogTables';
import { shownColumns, useRows } from './catalog/useRows';
import { useTableData } from './catalog/useTableData';
import { MonitorTabs } from './monitor/MonitorTabs';
import { TOOL_LABELS } from './shared/openInTool';
import { OpenInToolModal } from './shared/OpenInToolModal';
import { useOpenEditor, useOpenInTool } from './shared/useOpenInTool';
import { useRowFilter } from './shared/useRowFilter';
import { Waiting } from './shared/Waiting';
import { FileGate } from './stages/FileGate';
import { TableLoad } from './stages/LoadRecord';
import { versionOf } from './stages/useFileRows';
import { useStages } from './stages/useStages';
import styles from './catalog/Catalog.module.scss';
import stageStyles from './stages/Stages.module.scss';

// Data explorer (#1610): the table picked in the side panel (side/Catalog) — its rows and chart, tags, statistics and
// definition. Drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.catalog) without what this server has nothing
// for. A stage file picked there is shown in the same frame (catalog/FileScreen).

type Tab = 'data' | 'tags' | 'stat' | 'info' | 'cols' | 'idx' | 'ddl';

export const CatalogScreen = () => {
    const { t } = useTranslation();
    const { tables, target, current, file, loading, loadedAt, error, reload } = useCatalogTables();
    const stages = useStages();
    const { open } = useManagementTabs();
    // the side panel reads the list too; the screen reads it when it is there without the panel
    useEffect(() => {
        if (loadedAt === undefined && !loading) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // a table, tags or period asked for again starts the screen over
    const sAsked = useRef({ target, times: 0 });
    if (sAsked.current.target !== target) sAsked.current = { target, times: sAsked.current.times + 1 };

    if (file)
        return (
            <FileGate file={file} stages={stages} onChoose={() => chooseFromList('CATALOG')} className={styles.screen} data-testid="screen-catalog">
                {(aFile) => <FileScreen key={versionOf(aFile)} file={aFile} />}
            </FileGate>
        );
    if (current) return <TableScreen key={sAsked.current.times} table={current} target={target} version={loadedAt ?? 0} />;
    return (
        <Screen.Root className={styles.screen} data-testid="screen-catalog">
            <Screen.Header title={target?.table ?? localizeScreenTitle('catalog', t)} />
            {error ? (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.catalog.load.error')}
                    actions={
                        <Button loading={loading} icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    {error}
                </Screen.State>
            ) : loadedAt === undefined ? (
                <Screen.Body>
                    <Waiting label={t('workspace.controls.loading.label')} />
                </Screen.Body>
            ) : target && tables.length ? (
                <Screen.State
                    variant="empty"
                    icon={<LuDatabase size={22} />}
                    title={t('workspace.catalog.missing.title')}
                    actions={<Button onClick={() => chooseFromList('CATALOG')}>{t('workspace.catalog.choose.label')}</Button>}
                >
                    {t('workspace.catalog.missing.body')}
                </Screen.State>
            ) : (
                <Screen.State
                    variant="empty"
                    icon={<LuDatabase size={22} />}
                    title={t('workspace.catalog.empty.title')}
                    actions={
                        <Button icon={<LuCloudUpload size={15} />} onClick={() => open('import', { name: SCREEN_TITLES.import, code: undefined, savedCode: false })}>
                            {t('workspace.home.import.label')}
                        </Button>
                    }
                >
                    {t('workspace.catalog.empty.body')}
                </Screen.State>
            )}
        </Screen.Root>
    );
};

const TableScreen = ({ table, target, version }: { table: CatalogTable; target: CatalogTarget | null; version: number }) => {
    const { t } = useTranslation();
    const state = useTableData(table, target, version);
    const filter = useRowFilter();
    const { open } = useManagementTabs();
    const openInTool = useOpenInTool();
    const openEditor = useOpenEditor();
    const setStudioSources = useSetRecoilState(gStudioSources);
    const [sTab, setTab] = useState<Tab>('data');
    const [sLimit, setLimit] = useState(200);
    const [sHasChart, setHasChart] = useState(true);
    const [sDialog, setDialog] = useState<'export' | 'open'>();
    const rows = useRows(state, sLimit);

    const { data, settings, shown } = state;
    const { schema, extent, tags } = data;
    const sIsTag = table.kind === 'TAG';
    const sAxis = schema?.axis?.kind;
    const sSource =
        schema?.tag && shown && settings.value && tags.length ? { table, schema, tags, value: settings.value, range: shown, known: data.picked } : undefined;
    const sIsReady = !!schema && table.readable && !state.loading;
    const sTime = schema?.axis?.kind === 'time' ? schema.axis.column : schema?.columns.find(({ type }) => type === 'DATETIME')?.name;
    const sStudioValues = schema ? studioNumericColumns(schema).filter(({ name }) => name !== sTime) : [];
    const sCanAddTags = sIsTag && table.readable && sAxis === 'time' && !!schema?.tag && tags.length > 0 && sStudioValues.length > 0;
    const sCanAddTable = STUDIO_TABLE_KINDS.has(table.kind) && table.readable && !!sTime && sStudioValues.length > 0;

    const handleSql = () => openEditor('sql', { code: newestRowsSql({ table, schema: schema!, columns: shownColumns(state), tags, range: shown }, sLimit) });
    const handleStudio = () => {
        const sTable = { database: table.database, user: table.user, table: table.name };
        setStudioSources(
            sIsTag
                ? tags.map((tag) => ({ ...sTable, tag, value: settings.value || undefined }))
                : [{ ...sTable, time: sTime, value: settings.value || sStudioValues[0]?.name }],
        );
        open('studio', { name: SCREEN_TITLES.studio, code: undefined, savedCode: false });
    };

    const sTabs = (
        [
            { value: 'data', label: t('workspace.catalog.data-tab.label') },
            { value: 'tags', label: t('workspace.catalog.tags-tab.label') },
            { value: 'stat', label: t('workspace.catalog.statistics-tab.label') },
            { value: 'info', label: t('workspace.catalog.overview-tab.label') },
            { value: 'cols', label: t('workspace.catalog.columns-tab.label') },
            { value: 'idx', label: t('workspace.catalog.indexes-tab.label') },
            { value: 'ddl', label: 'DDL' },
        ] satisfies { value: Tab; label: string }[]
    ).filter(({ value }) => (value !== 'tags' || sIsTag) && (value !== 'idx' || table.kind !== 'VIEW'));
    const meta = [
        table.kind === 'VIEW' ? t('workspace.catalog.view.label') : t('workspace.catalog.kind.label', { kind: table.kind }),
        extent && t('workspace.controls.table-rows.label', { count: extent.rows, countText: formatRowCount(extent.rows) }),
        extent?.range &&
            (sAxis === 'time'
                ? t('workspace.catalog.last-value.hint', { time: formatAgo(extent.range[1], Date.now()) })
                : t('workspace.catalog.up-to.hint', { value: formatPlace('distance', extent.range[1]) })),
    ].filter(Boolean);
    // in full: every row, and the moment of the last one
    const sTooltip = [
        meta[0],
        extent && t('workspace.controls.table-rows.label', { count: extent.rows, countText: formatCount(extent.rows) }),
        extent?.range && (sAxis === 'time' ? `${meta[2]} (${formatPlace(sAxis, extent.range[1])})` : meta[2]),
    ]
        .filter(Boolean)
        .join('\n');

    return (
        <Screen.Root className={styles.screen} data-testid="screen-catalog">
            <div className={styles.pane}>
                <Screen.Header
                    wraps
                    title={table.name}
                    meta={
                        <span className={stageStyles.fileLine}>
                            <span className={stageStyles.facts} title={sTooltip}>
                                {meta.join(' · ')}
                            </span>
                            <TableLoad table={table} />
                        </span>
                    }
                    actions={
                        <>
                            <Button
                                variant="secondary"
                                size="sm"
                                className={styles.button}
                                icon={<LuCodeXml size={15} />}
                                aria-label={t('workspace.catalog.open-sql.label')}
                                title={t('workspace.catalog.open-sql.label')}
                                disabled={!sIsReady}
                                onClick={handleSql}
                                data-testid="catalog-open-sql"
                            >
                                <span>{t('workspace.catalog.open-sql.label')}</span>
                            </Button>
                            {sIsTag ? (
                                <Menu.Root>
                                    <Menu.Trigger>
                                        {(aIsOpen) => (
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                className={`${styles.button} ${styles.shrinks}`}
                                                icon={<LuArrowUpRight size={15} />}
                                                aria-label={t('workspace.catalog.open-in.label')}
                                                title={t('workspace.catalog.open-in.label')}
                                                aria-haspopup="menu"
                                                aria-expanded={aIsOpen}
                                                disabled={!sIsReady || (!sSource && !sCanAddTags)}
                                                data-testid="catalog-open-in"
                                            >
                                                <span>{t('workspace.catalog.open-in.label')}</span>
                                            </Button>
                                        )}
                                    </Menu.Trigger>
                                    <Menu.Content align="right" keyboard className={styles.menu} data-testid="catalog-open-in-menu">
                                        {(['taz', 'wrk', 'dsh'] as const).map((aTool) => (
                                            <Fragment key={aTool}>
                                                <Menu.Item
                                                    icon={icons(aTool)}
                                                    disabled={!sSource}
                                                    onClick={() => sSource && openInTool(aTool, sSource)}
                                                    data-testid={`catalog-open-${aTool}`}
                                                >
                                                    {t(TOOL_LABELS[aTool])}
                                                </Menu.Item>
                                                {aTool === 'taz' && sCanAddTags ? (
                                                    <Menu.Item icon={<LuMicroscope size={16} />} onClick={handleStudio} data-testid="catalog-open-studio">
                                                        {t('workspace.stages.add-studio.label')}
                                                    </Menu.Item>
                                                ) : null}
                                            </Fragment>
                                        ))}
                                        <Menu.Divider />
                                        <Menu.Item icon={<LuSlidersHorizontal size={16} />} onClick={() => setDialog('open')} data-testid="catalog-open-edit">
                                            {t('workspace.catalog.open-edit.label')}
                                        </Menu.Item>
                                    </Menu.Content>
                                </Menu.Root>
                            ) : sCanAddTable ? (
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    className={`${styles.button} ${styles.shrinks}`}
                                    icon={<LuMicroscope size={15} />}
                                    aria-label={t('workspace.stages.add-studio.label')}
                                    title={t('workspace.stages.add-studio.label')}
                                    disabled={!sIsReady}
                                    onClick={handleStudio}
                                    data-testid="catalog-open-studio"
                                >
                                    <span>{t('workspace.stages.add-studio.label')}</span>
                                </Button>
                            ) : null}
                            <IconButton
                                variant="ghost"
                                size="icon"
                                className={styles.iconButton}
                                icon={<LuCloudUpload size={16} />}
                                aria-label={t('workspace.home.import.label')}
                                title={t('workspace.catalog.import.tooltip')}
                                onClick={() => open('import', { name: SCREEN_TITLES.import, code: undefined, savedCode: false })}
                                data-testid="catalog-import"
                            />
                            <IconButton
                                variant="ghost"
                                size="icon"
                                className={styles.iconButton}
                                icon={<LuDownload size={16} />}
                                aria-label={t('workspace.catalog.export-data.aria-label')}
                                title={t('workspace.catalog.export-data.tooltip')}
                                disabled={!sIsReady}
                                onClick={() => setDialog('export')}
                                data-testid="catalog-export"
                            />
                        </>
                    }
                />
                <MonitorTabs label={t('workspace.catalog.tabs.aria-label')} tabs={sTabs} value={sTab} onPick={setTab} testId="catalog-tab" />
                {body()}
            </div>
            {sDialog === 'export' ? <ExportModal state={state} onClose={() => setDialog(undefined)} /> : null}
            {sDialog === 'open' ? (
                <OpenInToolModal
                    isOpen
                    from="catalog"
                    source={{ database: table.database, user: table.user, table: table.name, tags, value: settings.value, from: shown?.[0], to: shown?.[1] }}
                    onClose={() => setDialog(undefined)}
                />
            ) : null}
        </Screen.Root>
    );

    function body() {
        if (!table.readable && (sTab === 'data' || sTab === 'tags' || sTab === 'stat'))
            return (
                <Screen.State
                    variant="denied"
                    title={t('workspace.catalog.denied.title')}
                    actions={<Button onClick={() => setTab('cols')}>{t('workspace.catalog.denied.label')}</Button>}
                >
                    {t('workspace.catalog.denied.body', { user: table.user })}
                </Screen.State>
            );
        if (state.error)
            return (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.catalog.read.error')}
                    actions={<Button icon={<LuRefreshCw size={15} />} onClick={state.reload}>{t('new-board.try-again.label')}</Button>}
                >
                    {state.error}
                </Screen.State>
            );
        if (sTab === 'tags')
            return (
                <TagsTab
                    data={data}
                    value={settings.value}
                    loading={state.loading}
                    onPick={(aTag) => {
                        state.setTags([aTag]);
                        setTab('data');
                    }}
                />
            );
        if (sTab === 'stat')
            return sIsTag ? (
                <TagStatsTab
                    state={state}
                    onShow={(aRange) => {
                        state.setZoom(aRange);
                        setHasChart(true);
                        setTab('data');
                    }}
                />
            ) : (
                <ColumnStatsTab
                    state={state}
                    rows={rows}
                    onPick={(aCondition) => {
                        filter.only(aCondition);
                        setTab('data');
                    }}
                />
            );
        if (sTab === 'info') return <OverviewTab data={data} />;
        if (sTab === 'cols') return <ColumnsTab data={data} />;
        if (sTab === 'idx') return <IndexesTab data={data} />;
        if (sTab === 'ddl') return <DdlTab data={data} />;
        return <DataTab state={state} filter={filter} rows={rows} limit={sLimit} onLimit={setLimit} chart={sHasChart} onChart={setHasChart} />;
    }
};
