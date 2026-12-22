import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { useRecoilState } from 'recoil';
import { LuCodeXml, LuMicroscope, LuPlus, LuSave } from 'react-icons/lu';
import { Button, Screen, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { gStudioSources } from '@/recoil/stages';
import documentStyles from './library/DocumentTab.module.scss';
import { useLibrary } from './library/useLibrary';
import { useShowDocument } from './library/useDocTab';
import { MonitorTabs } from './monitor/MonitorTabs';
import { useOpenEditor } from './shared/useOpenInTool';
import { AddSourceModal } from './studio/AddSourceModal';
import { SourceTable } from './studio/SourceTable';
import { StudioResult } from './studio/StudioResult';
import { MAX_SOURCES, sourceName } from './studio/studioModel';
import { addSources, askStudio, changeColumn, changeSetup, getStudio, isStudioChanged, newStudio, openStudio, removeSource, setZoom, useStudio } from './studio/studioStore';
import { useStudioData } from './studio/useStudioData';
import { StudioBand, StudioNameModal, StudioNewerModal, StudioReplaceModal, useStudioDoc } from './studio/useStudioDoc';
import catalog from './catalog/Catalog.module.scss';
import styles from './studio/Studio.module.scss';
import type { StudioSource } from '@/api/repository/studio';

// Analysis studio (#1610): tags of tables and files of stages, up to four, put side by side at the same times. Drawn as
// the mockup (neo-web-1610-시안소스/v3, pages2.js M.studio). It is saved as a document of My workspace, kind `analysis`.

const TABS = [
    { value: 'chart', label: 'viewer-controls.chart.label' },
    { value: 'table', label: 'workspace.loads.table.label' },
    { value: 'sql', label: 'new-board.card.sql.title' },
] as const;
export type StudioTab = (typeof TABS)[number]['value'];

const tellAdded = ({ added, present, left }: ReturnType<typeof addSources>) => {
    const names = (aList: readonly StudioSource[]) => aList.map(sourceName).join(', ');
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

export const StudioScreen = () => {
    const { t } = useTranslation();
    const sState = useStudio();
    const { setup, doc, zoom, asked } = sState;
    const library = useLibrary();
    const showDocument = useShowDocument();
    const openEditor = useOpenEditor();
    const { save, dialog, setDialog } = useStudioDoc();
    const data = useStudioData(setup, zoom, changeColumn);
    const [sTab, setTab] = useState<StudioTab>('chart');
    const [sIsAdding, setIsAdding] = useState(false);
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
    const sCanOpenSql = !!sView && !data.view.loading && !data.view.error && !!data.shared.range && !data.isReading;

    return (
        <Screen.Root data-testid="screen-studio">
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
                                onClick={newStudio}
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
                    <SourceTable sources={setup.sources} data={data} onColumn={changeColumn} onRemove={removeSource} onAdd={() => setIsAdding(true)} />
                    <StudioResult
                        setup={setup}
                        zoom={zoom}
                        data={data}
                        tab={sTab}
                        tabs={<MonitorTabs label={t('workspace.library.kind.analysis.label')} tabs={TABS.map(({ value, label }) => ({ value, label: t(label) }))} value={sTab} onPick={setTab} testId="studio-tab" />}
                        onChange={changeSetup}
                        onZoom={setZoom}
                        onAdd={() => setIsAdding(true)}
                    />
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
                    onClose={() => setIsAdding(false)}
                    onAdd={(aSources) => {
                        setIsAdding(false);
                        // one that went in is there to see
                        const sResult = addSources(aSources);
                        if (sResult.present.length || sResult.left.length) tellAdded(sResult);
                    }}
                />
            ) : null}
            {dialog?.kind === 'name' ? <StudioNameModal name={dialog.name} onClose={() => setDialog(undefined)} onSaved={openAsked} /> : null}
            {dialog?.kind === 'newer' && doc ? <StudioNewerModal doc={doc} onSave={save} onClose={() => setDialog(undefined)} /> : null}
            {asked && !dialog ? (
                <StudioReplaceModal asked={asked} onSave={() => void save().then((aEnd) => aEnd === 'saved' && openAsked())} />
            ) : null}
        </Screen.Root>
    );
};
