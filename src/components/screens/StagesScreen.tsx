import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuBoxes, LuFileText, LuFolder, LuPlus, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { countStageRows, stageFileQuery } from '@/api/repository/stages';
import { chooseFromList } from '@/components/workspaceNav/useNavActions';
import { Button, Screen } from '@/design-system/components';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { gStageTarget, isStageFolder } from '@/recoil/stages';
import { useShortTime } from '@/utils/shortTime';
import { formatCount } from './catalog/catalogModel';
import { DataGrid } from './catalog/DataGrid';
import { answered, useRead } from './catalog/useRead';
import { formatSize } from './history/historyModel';
import { MonitorTabs } from './monitor/MonitorTabs';
import { StageModal } from './shared/StageModal';
import { Waiting } from './shared/Waiting';
import { DropStageButton, DropStageModal, useTitleFocusAfterDrop, type DroppedStage } from './stages/DropStageModal';
import { FileGate, type KnownFile } from './stages/FileGate';
import { FileButtons, FileColumns, FileUnread } from './stages/FileParts';
import { FileLoadLine } from './stages/LoadRecord';
import { StageUnreadText } from './stages/StageUnreadText';
import { StageView } from './stages/StageView';
import { extensionOf, stageLabel, typeText } from './stages/stageModel';
import { useFileHead, versionOf } from './stages/useFileRows';
import { firstFile, useStages, useStagesOnce } from './stages/useStages';
import catalog from './catalog/Catalog.module.scss';
import shared from './shared/Shared.module.scss';
import styles from './stages/Stages.module.scss';

// Stages (#1610): the file picked in the side panel (side/Stages) — what it is, its latest load and its first rows,
// read where it is; or a stage itself (stages/StageView). Drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.stages).

const ROWS = 200;

export const StagesScreen = () => {
    const { t } = useTranslation();
    const stages = useStagesOnce();
    const sTarget = useRecoilValue(gStageTarget);
    const [sIsRegistering, setIsRegistering] = useState(false);
    const [sDropping, setDropping] = useState<DroppedStage>();
    const { folders, error, unanswered, loading, reading, loadedAt, reload } = stages;
    const sFile = sTarget ?? firstFile(folders);
    useTitleFocusAfterDrop('screen-stages');
    useTitleFocusAfterMove(sFile && `${sFile.stage}/${sFile.path}`);

    // one asked for before the stages are listed waits below
    const sAsked = sFile && isStageFolder(sFile) ? sFile : undefined;
    const sStage = sAsked && stages.folderOf(sAsked);
    if (sAsked && sStage) return <StageView key={sAsked.stage} stage={sStage} path={sAsked.path} />;
    if (sFile && !sAsked)
        return (
            <FileGate file={sFile} stages={stages} onChoose={() => chooseFromList('STAGES')} className={shared.titled} data-testid="screen-stages">
                {(aFile) => <FileScreen key={versionOf(aFile)} file={aFile} />}
            </FileGate>
        );
    const sWaiting = (
        <Screen.Body>
            <Waiting label={t('workspace.controls.loading.label')} />
        </Screen.Body>
    );
    const sUnread = folders.find(({ reason }) => reason);
    const [sFirst] = folders;
    // the one stage there is, with nothing in it
    const sEmpty = folders.length === 1 && sFirst.files?.length === 0 ? sFirst : undefined;
    // the stage the state below is about
    const sNamed = reading || sAsked ? undefined : (sUnread ?? sEmpty);
    const state = () => {
        if (loadedAt === undefined)
            return error ? (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.stages.list.error')}
                    actions={
                        <Button loading={loading} icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    {error} {unanswered ? null : t('workspace.stages.list.unsupported.hint')}
                </Screen.State>
            ) : (
                sWaiting
            );
        if (sAsked && loading) return sWaiting;
        if (sAsked && folders.length)
            return (
                <Screen.State
                    variant="empty"
                    icon={<LuBoxes size={22} />}
                    title={t('workspace.stages.gone.title')}
                    actions={<Button onClick={() => chooseFromList('STAGES')}>{t('workspace.stages.choose.label')}</Button>}
                >
                    {t('workspace.stages.gone.body', { stage: stageLabel(sAsked.stage) })}
                </Screen.State>
            );
        if (!folders.length)
            return (
                <Screen.State
                    variant="empty"
                    icon={<LuBoxes size={22} />}
                    title={t('workspace.stages.empty.title')}
                    actions={
                        <Button icon={<LuPlus size={15} />} onClick={() => setIsRegistering(true)} data-testid="stages-empty-register">
                            {t('workspace.stages.register.label')}
                        </Button>
                    }
                >
                    {t('workspace.stages.empty.body')}
                </Screen.State>
            );
        if (reading) return sWaiting;
        if (sUnread)
            return (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.stages.files.error', { stage: stageLabel(sUnread.stage) })}
                    actions={
                        <>
                            <Button icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                                {t('new-board.try-again.label')}
                            </Button>
                            <DropStageButton stage={sUnread.stage} onClick={() => setDropping(sUnread)} />
                        </>
                    }
                >
                    <StageUnreadText folder={sUnread} />
                </Screen.State>
            );
        if (folders.every(({ canRead }) => !canRead))
            return (
                <Screen.State variant="denied" title={t('workspace.stages.denied-all.title')}>
                    {t('workspace.stages.denied-all.body')}
                </Screen.State>
            );
        return (
            <Screen.State
                variant="empty"
                icon={sEmpty ? <LuFolder size={22} /> : <LuBoxes size={22} />}
                title={t(sEmpty ? 'workspace.stages.folder-empty.title' : 'workspace.stages.no-files.title')}
                actions={
                    <>
                        <Button icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                            {t('dashboard-controls.refresh.label')}
                        </Button>
                        {sEmpty ? <DropStageButton stage={sEmpty.stage} onClick={() => setDropping(sEmpty)} /> : null}
                    </>
                }
            >
                {sEmpty?.folder ? t('workspace.stages.folder-empty.body', { folder: sEmpty.folder }) : t('workspace.stages.no-files.body')}
            </Screen.State>
        );
    };
    return (
        <Screen.Root className={shared.titled} data-testid="screen-stages">
            <Screen.Header
                title={sNamed ? stageLabel(sNamed.stage) : localizeScreenTitle('stages', t)}
                meta={sNamed?.folder ? t('workspace.stages.stage.folder.label', { folder: sNamed.folder }) : undefined}
            />
            {state()}
            {sDropping ? <DropStageModal pStage={sDropping} pOnClose={() => setDropping(undefined)} /> : null}
            {sIsRegistering ? (
                <StageModal
                    pOnClose={() => setIsRegistering(false)}
                    pOnDone={() => {
                        setIsRegistering(false);
                        void reload();
                    }}
                />
            ) : null}
        </Screen.Root>
    );
};

/** What was pressed to go to another file or folder went with the one before: the focus goes to the title of the new one. */
const useTitleFocusAfterMove = (aShown: string | undefined) => {
    const sBefore = useRef(aShown);
    useEffect(() => {
        const sIsMove = sBefore.current !== undefined && aShown !== undefined && sBefore.current !== aShown;
        sBefore.current = aShown;
        if (!sIsMove) return;
        const sFrame = requestAnimationFrame(() => {
            if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="screen-stages"] [data-screen-title]')?.focus();
        });
        return () => cancelAnimationFrame(sFrame);
    }, [aShown]);
};

type Tab = 'data' | 'cols';
const tabsOf = (t: TFunction): { value: Tab; label: string }[] => [
    { value: 'data', label: t('workspace.stages.file.data-tab.label') },
    { value: 'cols', label: t('workspace.stages.file.columns-tab.label') },
];

const FileScreen = ({ file }: { file: KnownFile }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { stage, path, format, size, modified } = file;
    const [sTab, setTab] = useState<Tab>('data');
    const rows = useFileHead(format ? versionOf(file) : null, file, ROWS);
    // the rows shown may not be all: a large text file takes a while to count, and they do not wait for it
    const sIsPart = (rows.data?.rows.length ?? 0) >= ROWS;
    const total = useRead(sIsPart ? versionOf(file) : null, () => answered(countStageRows({ ...file, holds: rows.data?.holds })));
    const sIsReadOnly = useStages().folderOf(file)?.isWritable === false;
    const sName = `@${stage}/${path}`;
    // what each one is, is in the line's tooltip
    const sFacts = [
        { label: t('workspace.stages.fact.format.label'), text: format ?? (extensionOf(path).toUpperCase() || t('workspace.stages.fact.unknown-format.label')) },
        ...(size === undefined ? [] : [{ label: t('workspace.stages.fact.size.label'), text: formatSize(size) }]),
        ...(modified === undefined ? [] : [{ label: t('workspace.stages.fact.changed.label'), text: shortTime(modified) }]),
    ];
    const sReadOnly = sIsReadOnly ? [t('workspace.shared.stage.read.label')] : [];
    const sTooltip = [...sReadOnly, ...sFacts.map(({ label, text }) => `${label}: ${text}`), `${t('workspace.stages.fact.path.label')}: ${sName}`].join('\n');

    const body = () => {
        if (!rows.data || rows.error)
            return (
                <div className={styles.box}>
                    <section className={catalog.gridCard}>
                        <FileUnread file={file} rows={rows} />
                    </section>
                </div>
            );
        if (sTab === 'cols') return <FileColumns columns={rows.data.columns} />;
        const { columns, rows: sRows, ms } = rows.data;
        return (
            <div className={styles.box}>
                <section className={catalog.gridCard} aria-label={t('workspace.stages.file.rows.aria-label')}>
                    {sRows.length ? (
                        <DataGrid
                            columns={columns.map(({ name }) => name)}
                            types={columns.map(({ type }) => type)}
                            rows={sRows}
                            schema={columns.map((aColumn) => ({ name: aColumn.name, type: typeText(aColumn) }))}
                            isCopyable
                        />
                    ) : (
                        <p className={catalog.none}>{t('workspace.stages.file.empty.message')}</p>
                    )}
                    <footer className={catalog.foot}>
                        <span>
                            {!sIsPart || total.data === ROWS
                                ? t('workspace.controls.table-rows.label', { count: sRows.length, countText: formatCount(sRows.length) })
                                : total.data !== undefined
                                  ? t('workspace.stages.file.first-of.label', { count: total.data, shownText: formatCount(ROWS), countText: formatCount(total.data) })
                                  : t(total.loading ? 'workspace.stages.file.counting.label' : 'workspace.stages.file.first-rows.label', { count: ROWS })}
                        </span>
                        <span className={catalog.space} />
                        <span>{t('workspace.stages.file.unchanged.label', { ms: Math.max(1, Math.round(ms)) })}</span>
                    </footer>
                </section>
            </div>
        );
    };

    return (
        <Screen.Root className={shared.titled} data-testid="screen-stages">
            <div className={catalog.pane}>
                <Screen.Header
                    title={path}
                    meta={
                        <span className={styles.fileLine}>
                            <span className={styles.facts} title={sTooltip}>
                                {[...sReadOnly, ...sFacts.map(({ text }) => text)].join(' · ')} · <span className={catalog.mono}>{sName}</span>
                            </span>
                            <FileLoadLine file={file} />
                        </span>
                    }
                    wraps
                    actions={
                        <FileButtons file={file} disabled={!rows.data || !!rows.error} sql={stageFileQuery({ ...file, clocks: rows.data?.clocks, holds: rows.data?.holds })} isMain />
                    }
                />
                {format ? (
                    <>
                        <MonitorTabs label={t('workspace.stages.file.tabs.aria-label')} tabs={tabsOf(t)} value={sTab} onPick={setTab} testId="stage-tab" />
                        {body()}
                    </>
                ) : (
                    <div className={styles.box}>
                        <section className={catalog.gridCard}>
                            <Screen.State variant="empty" icon={<LuFileText size={22} />} title={t('workspace.stages.file.unsupported.title')}>
                                {t('workspace.stages.file.readable.hint')}
                            </Screen.State>
                        </section>
                    </div>
                )}
            </div>
        </Screen.Root>
    );
};
