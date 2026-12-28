import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRecoilState } from 'recoil';
import { LuArrowUpRight, LuBoxes, LuCodeXml, LuMicroscope, LuPlus, LuRefreshCw, LuSave } from 'react-icons/lu';
import { isSameCatalogTable, listCatalogTables, readSchema, valueColumns } from '@/api/repository/catalog';
import { isFileSource, isTagSource, type StudioSource } from '@/api/repository/studio';
import { Button, Menu, Screen, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { gStudioSources } from '@/recoil/stages';
import icons from '@/utils/icons';
import documentStyles from './library/DocumentTab.module.scss';
import { useLibrary } from './library/useLibrary';
import { useShowDocument } from './library/useDocTab';
import { MonitorTabs } from './monitor/MonitorTabs';
import dialogStyles from './shared/Dialog.module.scss';
import { TOOL_LABELS } from './shared/openInTool';
import { useOpenEditor, useOpenInTool } from './shared/useOpenInTool';
import { stageLabel } from './stages/stageModel';
import { AddSourceModal } from './studio/AddSourceModal';
import { SourceTable } from './studio/SourceTable';
import { StudioResult } from './studio/StudioResult';
import { MAX_SOURCES, sourceLabel, sourceName } from './studio/studioModel';
import {
    addSources,
    askStudio,
    changeColumn,
    changeColumnAt,
    changeSetup,
    getStudio,
    getStudioDraftId,
    isStudioChanged,
    newStudio,
    openStudio,
    removeSource,
    removeSourceAt,
    resolveSource,
    setZoom,
    useStudio,
} from './studio/studioStore';
import { useGoneStages } from './studio/useGoneStages';
import { useStudioData, type StudioView } from './studio/useStudioData';
import { StudioBand, StudioNameModal, StudioNewerModal, StudioReplaceModal, useStudioDoc } from './studio/useStudioDoc';
import catalog from './catalog/Catalog.module.scss';
import shared from './shared/Shared.module.scss';
import styles from './studio/Studio.module.scss';

// Analysis studio (#1610): tags of tables and files of stages, up to four, put side by side at the same times. Drawn as
// the mockup (neo-web-1610-시안소스/v3, pages2.js M.studio). It is saved as a document of My workspace, kind `analysis`.

const TABS = [
    { value: 'chart', label: 'viewer-controls.chart.label' },
    { value: 'table', label: 'workspace.import.viewer.table.label' },
    { value: 'sql', label: 'new-board.card.sql.title' },
] as const;
export type StudioTab = (typeof TABS)[number]['value'];

const tellAdded = ({ added, present, left }: ReturnType<typeof addSources>) => {
    const sAll = getStudio().setup.sources;
    const names = (aList: readonly StudioSource[]) => aList.map((aSource) => sourceLabel(aSource, sAll) || sourceName(aSource)).join(', ');
    if (!added.length && !present.length && !left.length) return;
    showTranslatedToast(
        left.length ? Toast.info : Toast.success,
        (t) =>
            [
                added.length ? t('workspace.studio.added.success', { names: names(added) }) : '',
                present.length ? t('workspace.studio.present.message', { names: names(present) }) : '',
                left.length ? t('workspace.studio.left-out.message', { most: MAX_SOURCES, names: names(left) }) : '',
            ]
                .filter(Boolean)
                .join(' '),
        { id: 'studio-add' },
    );
};

/** These tools can show one tag table and value column at a time. Keep the studio's source order. */
const StudioOpenMenu = ({ view, sources }: { view?: StudioView; sources: readonly StudioSource[] }) => {
    const { t } = useTranslation();
    const openInTool = useOpenInTool();
    const [sOpening, setOpening] = useState(false);
    const sMounted = useRef(true);
    useEffect(() => {
        sMounted.current = true;
        return () => {
            sMounted.current = false;
        };
    }, []);
    const sTags = view?.sources.flatMap(({ source, info, at }) => (isTagSource(source) ? [{ source, info, at }] : [])) ?? [];

    const handleOpen = async (aTool: 'taz' | 'dsh') => {
        if (!view?.range || !sTags.length || sOpening) return;
        const sStartDraftId = getStudioDraftId();
        const sStartSources = JSON.stringify(sources);
        const isCurrent = () => sMounted.current && getStudioDraftId() === sStartDraftId && JSON.stringify(getStudio().setup.sources) === sStartSources;
        const failed = () => {
            if (!isCurrent()) return;
            showTranslatedToast(Toast.error, (translate) => translate('workspace.shared.open-in.failed.error', { tool: translate(TOOL_LABELS[aTool]) }), {
                id: 'open-in-tool',
            });
        };
        setOpening(true);
        try {
            const sTables = (await listCatalogTables()).filter(({ readable, kind }) => readable && kind === 'TAG');
            if (!isCurrent()) return;
            const sReadable = sTags.flatMap((aTag) => {
                const table = sTables.find((aTable) => isSameCatalogTable(aTable, { ...aTag.source, name: aTag.source.table }));
                return table ? [{ ...aTag, table }] : [];
            });
            if (!sReadable.length) return void failed();
            const { table, info: { value } } = sReadable[0];
            const schema = await readSchema(table);
            if (!isCurrent()) return;
            if (!schema.tag || schema.axis?.kind !== 'time' || !valueColumns(schema).some(({ name }) => name === value)) return void failed();
            const sGroup = sReadable.filter((aTag) => aTag.table === table && aTag.info.value === value);
            const tags = sGroup.map(({ source }) => source.tag);
            const known = sGroup.map(({ source, info }) => ({ name: source.tag, range: info.range, rows: info.rows, unit: info.unit }));
            // Studio queries half-open [start, end); convert to inclusive ms bounds for tools that use BETWEEN.
            const sInclusiveRange = [view.range[0], Math.max(view.range[0], view.range[1] - 1)] as const;
            openInTool(aTool, { table, schema, tags, value, range: sInclusiveRange, known });

            if (sGroup.length < sources.length) {
                const label = (aSource: StudioSource) => {
                    const sName = sourceLabel(aSource, sources);
                    return isTagSource(aSource) ? `${aSource.database}.${aSource.user}.${aSource.table} · ${sName}` : sName;
                };
                const included = sGroup.map(({ source }) => label(source)).join(', ');
                const skipped = sources.filter((_, i) => !sGroup.some(({ at }) => at === i)).map(label).join(', ');
                showTranslatedToast(Toast.info, (translate) => translate('workspace.studio.open-partial.message', { included, skipped }), {
                    id: 'studio-open-partial',
                });
            }
        } catch {
            failed();
        } finally {
            if (sMounted.current) setOpening(false);
        }
    };

    return (
        <Menu.Root>
            <Menu.Trigger>
                {(aIsOpen) => (
                    <Button
                        variant="secondary"
                        size="sm"
                        className={catalog.button}
                        icon={<LuArrowUpRight size={16} />}
                        aria-haspopup="menu"
                        aria-expanded={aIsOpen}
                        disabled={!view?.range || !sTags.length || sOpening}
                        data-testid="studio-open-in"
                    >
                        {t('workspace.catalog.open-in.label')}
                    </Button>
                )}
            </Menu.Trigger>
            <Menu.Content align="right" keyboard data-testid="studio-open-in-menu">
                {(['taz', 'dsh'] as const).map((aTool) => (
                    <Menu.Item key={aTool} icon={icons(aTool)} onClick={() => void handleOpen(aTool)} data-testid={`studio-open-${aTool}`}>
                        {t(TOOL_LABELS[aTool])}
                    </Menu.Item>
                ))}
            </Menu.Content>
        </Menu.Root>
    );
};

export const StudioScreen = () => {
    const { t } = useTranslation();
    const sState = useStudio();
    const { setup, doc, zoom, asked } = sState;
    const library = useLibrary();
    const showDocument = useShowDocument();
    const openEditor = useOpenEditor();
    const { save, dialog, setDialog } = useStudioDoc();
    const data = useStudioData(setup, zoom, resolveSource);
    const sGone = useGoneStages(setup.sources, data);
    const [sTab, setTab] = useState<StudioTab>('chart');
    const [sIsAdding, setIsAdding] = useState(false);
    // the button that opened the dialog goes with the empty screen: its focus goes to the same one over the sources
    const sIsFirst = useRef(false);
    useEffect(() => {
        if (!setup.sources.length || !sIsFirst.current) return;
        sIsFirst.current = false;
        const sFrame = requestAnimationFrame(() => {
            if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="studio-add"]')?.focus();
        });
        return () => cancelAnimationFrame(sFrame);
    }, [setup.sources.length]);
    const sIsChanged = useMemo(() => isStudioChanged(sState), [sState]);

    // what another screen asked to compare
    const [sHanded, setHanded] = useRecoilState(gStudioSources);
    useEffect(() => {
        if (!sHanded.length) return;
        setHanded([]);
        tellAdded(addSources(sHanded));
    }, [sHanded, setHanded]);

    // whether the document has moved on is told from the list
    useEffect(() => {
        if (doc && library.loadedAt === undefined && !library.loading) void library.reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc?.id]);

    const openAsked = () => {
        const { asked: sAsked } = getStudio();
        askStudio(undefined);
        // what was here is saved now
        if (sAsked) openStudio(sAsked.doc, sAsked.content);
    };

    const sView = data.view.data;
    const sHasSources = setup.sources.length > 0;
    const sGoneFiles = setup.sources.filter(isFileSource).filter((aSource) => sGone.has(setup.sources.indexOf(aSource)));
    const sGoneStages = [...new Set(sGoneFiles.map(({ stage }) => stageLabel(stage)))];
    const sCanOpenSql = !sGone.size && !!sView && !data.view.loading && !data.view.error && !data.cancelled && !!data.shared.range && !data.isReading;

    return (
        <Screen.Root className={`${shared.titled} ${styles.screen}`} data-testid="screen-studio">
            <Screen.Header
                title={doc?.name ?? localizeScreenTitle('studio', t)}
                meta={
                    doc ? (
                        <>
                            <button
                                type="button"
                                className={documentStyles.version}
                                title={t('workspace.library.tab.version.tooltip')}
                                aria-label={t('workspace.library.tab.version.aria-label', { version: doc.version })}
                                onClick={() => showDocument(doc.id)}
                                data-testid="document-version"
                            >{`v${doc.version}`}</button>
                            {sIsChanged ? ` ${t('workspace.studio.edited.label')}` : ''}
                        </>
                    ) : sHasSources ? (
                        t('workspace.studio.header.description')
                    ) : undefined
                }
                actions={
                    !doc && !sHasSources ? undefined : (
                    <>
                        {doc ? (
                            <Button
                                variant="ghost"
                                size="sm"
                                className={catalog.button}
                                icon={<LuPlus size={16} />}
                                disabled={sIsChanged}
                                title={sIsChanged ? t('workspace.studio.new-changed.tooltip') : undefined}
                                onClick={() => {
                                    setDialog(undefined);
                                    newStudio();
                                }}
                                data-testid="studio-new"
                            >
                                {t('workspace.controls.new.label')}
                            </Button>
                        ) : null}
                        <Button
                            variant="secondary"
                            size="sm"
                            className={catalog.button}
                            icon={<LuCodeXml size={16} />}
                            disabled={!sCanOpenSql}
                            onClick={() => sView && openEditor('sql', { code: `${sView.sql};\n` })}
                            data-testid="studio-open-sql"
                        >
                            {t('workspace.studio.open-sql.label')}
                        </Button>
                        <StudioOpenMenu view={sCanOpenSql ? sView : undefined} sources={setup.sources} />
                        {library.allowed ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                className={catalog.button}
                                icon={<LuSave size={16} />}
                                disabled={!sHasSources}
                                onClick={() => void save()}
                                data-testid="studio-save"
                            >
                                {t('save-dialog.save.label')}
                            </Button>
                        ) : null}
                    </>
                    )
                }
            />
            {doc ? <StudioBand doc={doc} isChanged={sIsChanged} onSaveNew={() => setDialog({ kind: 'name', name: doc.name })} /> : null}
            {sHasSources ? (
                <div className={styles.pane}>
                    <SourceTable
                        sources={setup.sources}
                        data={data}
                        gone={sGone}
                        missing={setup.missing}
                        onColumn={changeColumn}
                        onColumnAt={changeColumnAt}
                        onRemove={removeSource}
                        onRemoveAt={removeSourceAt}
                        onAddColumn={(aSource, aValue) => {
                            const sResult = addSources([{ ...aSource, value: aValue }]);
                            if (sResult.present.length || sResult.left.length) tellAdded(sResult);
                        }}
                        onAdd={() => setIsAdding(true)}
                    />
                    {sGone.size ? (
                        <Screen.State
                            variant="empty"
                            icon={<LuBoxes size={22} />}
                            title={t('workspace.studio.stage-gone.title', { count: sGoneStages.length, stages: sGoneStages.join(', ') })}
                            actions={
                                <>
                                    {setup.sources.length < MAX_SOURCES ? (
                                        <Button icon={<LuPlus size={15} />} onClick={() => setIsAdding(true)} data-testid="studio-gone-add">
                                            {t('workspace.studio.add-source.label')}
                                        </Button>
                                    ) : null}
                                    <Button
                                        variant="secondary"
                                        className={dialogStyles.plain}
                                        icon={<LuRefreshCw size={15} />}
                                        onClick={() => sGoneFiles.forEach(data.retry)}
                                        data-testid="studio-gone-retry"
                                    >
                                        {t('new-board.try-again.label')}
                                    </Button>
                                </>
                            }
                        >
                            {t('workspace.studio.stage-gone.body', { names: sGoneFiles.map((aSource) => sourceLabel(aSource, setup.sources)).join(', ') })}
                        </Screen.State>
                    ) : (
                        <StudioResult
                            setup={setup}
                            zoom={zoom}
                            data={data}
                            tab={sTab}
                            tabs={<MonitorTabs label={t('workspace.library.kind.analysis.label')} tabs={TABS.map(({ value, label }) => ({ value, label: t(label) }))} value={sTab} onPick={setTab} testId="studio-tab" />}
                            onChange={changeSetup}
                            onZoom={setZoom}
                            onAdd={() => setIsAdding(true)}
                            onOpenSql={(aSql) => openEditor('sql', { code: `${aSql};\n` })}
                        />
                    )}
                </div>
            ) : (
                <Screen.State
                    variant="empty"
                    icon={<LuMicroscope size={22} />}
                    title={t('workspace.studio.empty.title')}
                    actions={
                        <Button icon={<LuPlus size={16} />} onClick={() => setIsAdding(true)} data-testid="studio-empty-add">
                            {t('workspace.studio.add-source.label')}
                        </Button>
                    }
                >
                    {t('workspace.studio.empty.body')}
                </Screen.State>
            )}
            {sIsAdding ? (
                <AddSourceModal
                    sources={setup.sources}
                    ranges={data.filled.map(({ info }) => info.range!)}
                    missing={setup.missing}
                    onClose={() => setIsAdding(false)}
                    onAdd={(aSources) => {
                        setIsAdding(false);
                        sIsFirst.current = !sHasSources;
                        // one that went in is there to see
                        const sResult = addSources(aSources);
                        if (sResult.present.length || sResult.left.length) tellAdded(sResult);
                    }}
                />
            ) : null}
            {dialog?.kind === 'name' ? <StudioNameModal {...dialog} onClose={() => setDialog(undefined)} onSaved={openAsked} ground={dialogStyles.ground} /> : null}
            {dialog?.kind === 'newer' && doc ? <StudioNewerModal doc={doc} onSave={save} onClose={() => setDialog(undefined)} /> : null}
            {asked && !dialog ? (
                <StudioReplaceModal asked={asked} onSave={() => void save().then((aEnd) => aEnd === 'saved' && openAsked())} />
            ) : null}
        </Screen.Root>
    );
};
