import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuFileText, LuPlus } from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { stageFileQuery } from '@/api/repository/stages';
import { chooseFromList } from '@/components/workspaceNav/useNavActions';
import { Button, Screen } from '@/design-system/components';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { gStageTarget } from '@/recoil/stages';
import { useShortTime } from '@/utils/shortTime';
import { formatCount } from './catalog/catalogModel';
import { DataGrid } from './catalog/DataGrid';
import { formatSize } from './history/historyModel';
import { MonitorTabs } from './monitor/MonitorTabs';
import { StageModal } from './shared/StageModal';
import { Waiting } from './shared/Waiting';
import { FileGate, type KnownFile } from './stages/FileGate';
import { FileButtons, FileColumns, FileUnread } from './stages/FileParts';
import { FileLoad } from './stages/LoadRecord';
import { extensionOf, stageLabel, typeText } from './stages/stageModel';
import { useFileHead, versionOf } from './stages/useFileRows';
import { firstFile, useStages, useStagesOnce } from './stages/useStages';
import catalog from './catalog/Catalog.module.scss';
import styles from './stages/Stages.module.scss';

// Stages (#1610): the file picked in the side panel (side/Stages) — what it is, its latest load and its first rows,
// read where it is. Drawn as the mockup (neo-web-1610-시안소스/v3, pages.js M.stages).

const ROWS = 200;

export const StagesScreen = () => {
    const { t } = useTranslation();
    const stages = useStagesOnce();
    const sTarget = useRecoilValue(gStageTarget);
    const [sIsRegistering, setIsRegistering] = useState(false);
    const { folders, error, loading, reading, loadedAt, reload } = stages;
    const sFile = sTarget ?? firstFile(folders);

    if (sFile)
        return (
            <FileGate file={sFile} stages={stages} onChoose={() => chooseFromList('STAGES')} data-testid="screen-stages">
                {(aFile) => <FileScreen key={versionOf(aFile)} file={aFile} />}
            </FileGate>
        );
    const sWaiting = (
        <Screen.Body>
            <Waiting label={t('workspace.controls.loading.label')} />
        </Screen.Body>
    );
    const state = () => {
        if (loadedAt === undefined)
            return error ? (
                <Screen.State
                    variant="error"
                    title={t('workspace.stages.list.error')}
                    actions={
                        <Button loading={loading} onClick={() => void reload()}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    {error} {t('workspace.stages.list.unsupported.hint')}
                </Screen.State>
            ) : (
                sWaiting
            );
        if (!folders.length)
            return (
                <Screen.State
                    variant="empty"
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
        const sUnread = folders.find(({ reason }) => reason);
        if (sUnread)
            return (
                <Screen.State
                    variant="error"
                    title={t('workspace.stages.files.error', { stage: stageLabel(sUnread.stage) })}
                    actions={<Button onClick={() => void reload()}>{t('new-board.try-again.label')}</Button>}
                >
                    {sUnread.reason}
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
                title={t('workspace.stages.no-files.title')}
                actions={<Button onClick={() => void reload()}>{t('dashboard-controls.refresh.label')}</Button>}
            >
                {t('workspace.stages.no-files.body')}
            </Screen.State>
        );
    };
    return (
        <Screen.Root data-testid="screen-stages">
            <Screen.Header title={localizeScreenTitle('stages', t)} />
            {state()}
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
    const sName = `@${stage}/${path}`;
    const sStageName = t('workspace.stages.stage.name.label', { stage: stageLabel(stage) });
    const sIsReadOnly = useStages().folderOf(file)?.canWrite === false;
    const fact = (aLabel: string, aContent: React.ReactNode) => (
        <div>
            <dt>{aLabel}</dt>
            <dd>{aContent}</dd>
        </div>
    );

    const body = () => {
        if (!rows.data || rows.error)
            return (
                <div className={styles.box}>
                    <section className={catalog.gridCard}>
                        <FileUnread rows={rows} />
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
                        />
                    ) : (
                        <p className={catalog.none}>{t('workspace.stages.file.empty.message')}</p>
                    )}
                    <footer className={catalog.foot}>
                        <span>
                            {sRows.length < ROWS
                                ? t('workspace.controls.table-rows.label', { count: sRows.length, countText: formatCount(sRows.length) })
                                : t('workspace.stages.file.first-rows.label', { count: ROWS })}
                        </span>
                        <span className={catalog.space} />
                        <span>{t('workspace.stages.file.unchanged.label', { ms: Math.max(1, Math.round(ms)) })}</span>
                    </footer>
                </section>
            </div>
        );
    };

    return (
        <Screen.Root data-testid="screen-stages">
            <div className={catalog.pane}>
                <Screen.Header
                    title={path}
                    meta={sIsReadOnly ? `${sStageName} · ${t('workspace.shared.stage.read.label')}` : sStageName}
                    actions={
                        <FileButtons file={file} disabled={!rows.data || !!rows.error} sql={stageFileQuery({ ...file, clocks: rows.data?.clocks })} isMain />
                    }
                />
                <dl className={styles.facts}>
                    {fact(
                        t('workspace.stages.fact.format.label'),
                        format ?? (extensionOf(path).toUpperCase() || t('workspace.stages.fact.unknown-format.label')),
                    )}
                    {size === undefined ? null : fact(t('workspace.stages.fact.size.label'), formatSize(size))}
                    {modified === undefined ? null : fact(t('workspace.stages.fact.changed.label'), shortTime(modified))}
                    {fact(
                        t('workspace.stages.fact.path.label'),
                        <span className={catalog.mono} title={sName}>
                            {sName}
                        </span>,
                    )}
                    <FileLoad file={file} screen="stages" label={(aContent) => fact(t('workspace.stages.fact.load.label'), aContent)} />
                </dl>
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
