import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuDownload, LuLayers } from 'react-icons/lu';
import { canCopy, copySql, exportToStage, EXPORT_FORMATS, type ExportFormat, type ExportTarget } from '@/api/repository/resultExport';
import { listStageFolders, listStages, type Stage, type StageFolders } from '@/api/repository/stages';
import { CodeView } from '@/components/monaco/CodeView';
import { Alert, Button, Dropdown, Input, Modal, Toast } from '@/design-system/components';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { sqlCsvDownloadUrl, type STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { DOWNLOADER_EXTENSION, sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { formatCount, formatSize } from '../history/historyModel';
import { failureText, stageLabel } from '../stages/stageModel';
import { useFileActions } from '../stages/useFileActions';
import { DocumentDialog } from './DocumentDialog';
import { StageFolderField } from './StageFolderField';
import { downloadText, sameNames, tableText } from './tableText';
import type { TableData } from './tqlOutput';
import type { TimeSetting } from './tqlTime';
import { SQL_TIME } from './useDocRuns';
import dialog from '../shared/Dialog.module.scss';
import styles from './SaveResultModal.module.scss';

export interface ExportSource {
    /** What the file is offered to be called, without an ending. */
    name: string;
    /** The rows that are here: all there are, but for a query's. */
    table: TableData;
    /** The query they came from: the server can make the file of it. */
    statement?: STATEMENT_TYPE;
    /** How the query's times are written. */
    time?: TimeSetting;
}

type Place = 'stage' | 'computer';
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]/u;

/** `라인 A 진동.sql` as `라인_A_진동_20261228`. */
export const exportName = (aDocument: string, aNow = new Date()) =>
    `${aDocument
        .replace(/\.[^.]+$/, '')
        .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
        .trim()
        .replace(/\s+/g, '_')}_${aNow.getFullYear()}${String(aNow.getMonth() + 1).padStart(2, '0')}${String(aNow.getDate()).padStart(2, '0')}`;

/** Saves a result as a file (#1610): in a stage, where the server makes it, or on this computer. */
export const SaveResultModal = ({ source, onClose }: { source: ExportSource; onClose: () => void }) => {
    const { t } = useTranslation();
    const sId = useId();
    const { showInStages } = useFileActions();
    const { statement, table, time = SQL_TIME } = source;
    const sIsForStage = !!statement && canCopy(statement);
    const [sPlace, setPlace] = useState<Place>(sIsForStage ? 'stage' : 'computer');
    const [sFormat, setFormat] = useState<ExportFormat>(EXPORT_FORMATS[sIsForStage ? 0 : 1]);
    const [sStages, setStages] = useState<Stage[]>();
    const [sUnlisted, setUnlisted] = useState('');
    const [sStage, setStage] = useState('');
    const [sFolder, setFolder] = useState('');
    /** What was read of a stage's folders; none when they cannot all be told. */
    const [sFolders, setFolders] = useState<{ stage: string; list?: StageFolders }>();
    const [sName, setName] = useState(source.name);
    /** The keys of what is wrong. */
    const [sErrors, setErrors] = useState<{ name?: string; folder?: string }>({});
    const [sRefusal, setRefusal] = useState<{ reason?: string; format: ExportFormat }>();
    const [sIsBusy, setIsBusy] = useState(false);
    const sIsOpen = useRef(true);
    useEffect(() => {
        sIsOpen.current = true;
        return () => {
            sIsOpen.current = false;
        };
    }, []);

    useEffect(() => {
        if (!sIsForStage) return;
        void listStages()
            .then((aResult) => {
                if (!aResult.ok) return setUnlisted(failureText(aResult, t));
                const sWritable = aResult.data.filter(({ canWrite }) => canWrite);
                setStages(sWritable);
                setStage(sWritable[0]?.stage ?? '');
            })
            .catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sCanList = !!sStages?.find(({ stage }) => stage === sStage)?.canRead;
    useEffect(() => {
        if (!sStage || !sCanList) return;
        let isCurrent = true;
        void listStageFolders(sStage)
            .then((aResult) => isCurrent && setFolders({ stage: sStage, list: aResult.ok ? aResult.data : undefined }))
            .catch(() => undefined);
        return () => {
            isCurrent = false;
        };
    }, [sStage, sCanList]);
    const sRead = sFolders?.stage === sStage ? sFolders : undefined;
    const sIsTyped = !!sStage && (!sCanList || (!!sRead && !sRead.list));

    const sIsStage = sPlace === 'stage';
    /** Why a format cannot be had there. */
    const isOffered = (aFormat: ExportFormat) => sIsStage || (statement ? aFormat.id === 'csv' : !!aFormat.isText);
    const go = (aPlace: Place) => {
        setPlace(aPlace);
        setErrors({});
        setRefusal(undefined);
        if (aPlace === 'computer' && !(statement ? sFormat.id === 'csv' : sFormat.isText)) setFormat(EXPORT_FORMATS[1]);
    };
    const chooseFormat = (aFormat: ExportFormat) => {
        setFormat(aFormat);
        setRefusal(undefined);
        setErrors({});
    };

    const sHasNoStage = sIsStage && (sStages?.length === 0 || !!sUnlisted);
    const sPicked = sStages?.find(({ stage }) => stage === sStage);
    const sBare = sName.trim().toLowerCase().endsWith(sFormat.ending) ? sName.trim().slice(0, -sFormat.ending.length) : sName.trim();
    const sFile = `${sBare}${sFormat.ending}`;
    const sPath = [...(sIsTyped ? sFolder.split('/').map((aPart) => aPart.trim()) : [sFolder]).filter(Boolean), sFile].join('/');
    const sTarget: ExportTarget | undefined = sPicked && { stage: sPicked, path: sPath, format: sFormat };
    // a CSV can have two columns of a name; the others cannot, and COPY takes none
    const sSame = sIsStage || sFormat.id.startsWith('json') ? sameNames(table.columns) : [];

    const save = async () => {
        if (sIsBusy) return;
        const sFound = {
            name: !sBare ? 'workspace.library.name.error' : NOT_IN_NAMES.test(sBare) ? 'workspace.library.export.name-letters.error' : undefined,
            folder: sIsStage && sIsTyped && (/[\\:*?"<>|\p{Cc}]/u.test(sFolder) || sFolder.split('/').some((aPart) => /^\.+$/.test(aPart.trim()))) ? 'workspace.library.export.folder.error' : undefined,
        };
        setErrors(sFound);
        setRefusal(undefined);
        if (sFound.name || sFound.folder) return;
        if (!sIsStage) {
            if (statement) {
                const sUrl = sqlCsvDownloadUrl({
                    aUrl: `${window.location.origin}/web/api/tql-exec`,
                    aSql: statement.text,
                    aTimeFormat: time.format,
                    aTimeZone: time.zone,
                    aToken: localStorage.getItem('accessToken'),
                    env: statement.env,
                });
                sqlOriginDataDownloader(sUrl, DOWNLOADER_EXTENSION.CSV, sBare);
            } else {
                downloadText(sFile, tableText(table, sFormat.id), sFormat.id);
                showTranslatedToast(Toast.success, (t) => t('workspace.library.export.downloaded.success', { file: sFile }), { id: 'library-export' });
            }
            return onClose();
        }
        if (!statement || !sTarget) return;
        setIsBusy(true);
        const sResult = await exportToStage(statement, sTarget).catch(() => undefined);
        if (sIsOpen.current) setIsBusy(false);
        // it ended with its session
        if (!sResult) return;
        const sWhere = `${stageLabel(sTarget.stage.stage)}/${sTarget.path}`;
        if (sResult.ok) {
            const sCanLook = sTarget.stage.canRead;
            showTranslatedToast(
                Toast.success,
                (t) => {
                    const { rows, size } = sResult;
                    const sFacts = [
                        ...(rows === undefined ? [] : [t('workspace.controls.table-rows.label', { count: rows, countText: formatCount(rows) })]),
                        ...(size === undefined ? [] : [formatSize(size)]),
                    ].join(', ');
                    return sFacts ? t('workspace.library.export.sized.success', { file: sWhere, size: sFacts }) : t('workspace.library.export.success', { file: sWhere });
                },
                {
                    id: 'library-export',
                    duration: 8000,
                    action: sCanLook
                        ? { label: <LiveText render={(t) => t('workspace.library.export.see.label')} />, onClick: () => showInStages({ stage: sTarget.stage.stage, path: sTarget.path }) }
                        : undefined,
                },
            );
            return sIsOpen.current ? onClose() : undefined;
        }
        if (sIsOpen.current) {
            if (sResult.cause === 'taken') return setErrors({ name: 'workspace.library.export.taken.error' });
            return setRefusal({ reason: sResult.cause === 'refused' ? sResult.reason : undefined, format: sTarget.format });
        }
        showTranslatedToast(
            Toast.error,
            (t) =>
                t('workspace.library.export.failed.error', {
                    file: sWhere,
                    reason: t(
                        sResult.cause === 'refused' ? 'workspace.library.export.reason.label' : `workspace.library.export.${sResult.cause}.error`,
                        sResult.cause === 'refused' ? { reason: sResult.reason } : {},
                    ),
                }),
            { id: 'library-export', duration: 8000 },
        );
    };

    const place = (aPlace: Place, aIcon: ReactNode, aLabel: string, aHint: string, aIsOff = false) => (
        <button type="button" aria-pressed={sPlace === aPlace} disabled={aIsOff || sIsBusy} onClick={() => go(aPlace)} data-testid={`library-export-${aPlace}`}>
            {aIcon}
            <span>
                <b>{aLabel}</b>
                <small>{aHint}</small>
            </span>
        </button>
    );
    const sStageHint = sIsForStage
        ? 'workspace.library.export.stage.hint'
        : !statement
          ? 'workspace.library.export.stage-rows.hint'
          : statement.env?.bridge
            ? 'workspace.library.export.stage-bridge.hint'
            : 'workspace.library.export.stage-query.hint';

    return (
        <DocumentDialog
            title={t(statement ? 'workspace.library.export.title' : 'workspace.library.export.convert.title')}
            isWide
            onClose={onClose}
            className={dialog.ground}
            data-testid="library-export-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t(sIsBusy ? 'common.close.label' : 'common.cancel.label')}</Modal.Cancel>
                    <Modal.Confirm loading={sIsBusy} disabled={sHasNoStage || (sIsStage && !sPicked) || sSame.length > 0} onClick={() => void save()} data-testid="library-export-confirm">
                        {t(sIsStage ? 'workspace.library.export.save.label' : 'workspace.library.export.download.label')}
                    </Modal.Confirm>
                </>
            }
        >
            <div className={styles.field}>
                <span id={`${sId}-to`}>{t('workspace.library.export.to.label')}</span>
                <div className={styles.places} role="group" aria-labelledby={`${sId}-to`}>
                    {place('stage', <LuLayers size={18} />, t('workspace.library.export.stage.label'), t(sStageHint), !sIsForStage)}
                    {place('computer', <LuDownload size={18} />, t('workspace.library.export.computer.label'), t('workspace.library.export.computer.hint'))}
                </div>
            </div>
            {sHasNoStage ? (
                <Alert
                    variant={sUnlisted ? 'error' : 'info'}
                    title={t(sUnlisted ? 'workspace.stages.list.error' : 'workspace.library.export.no-stage.title')}
                    message={sUnlisted || t('workspace.library.export.no-stage.body')}
                />
            ) : (
                <>
                    <div className={styles.field}>
                        <span id={`${sId}-format`}>{t('workspace.library.export.format.label')}</span>
                        <div className={styles.formats} role="radiogroup" aria-labelledby={`${sId}-format`}>
                            {EXPORT_FORMATS.map((aFormat) => (
                                <button
                                    key={aFormat.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={aFormat.id === sFormat.id}
                                    disabled={!isOffered(aFormat) || sIsBusy}
                                    onClick={() => chooseFormat(aFormat)}
                                    data-testid={`library-export-${aFormat.id}`}
                                >
                                    {aFormat.name}
                                </button>
                            ))}
                        </div>
                        <small>
                            {sIsStage ? t(`workspace.library.export.${sFormat.id}.hint`) : t(statement ? 'workspace.library.export.computer-csv.hint' : 'workspace.library.export.computer-text.hint')}
                        </small>
                    </div>
                    {sIsStage ? (
                        <div className={styles.pair}>
                            <Dropdown.Root
                                label={t('workspace.library.export.stage.label')}
                                fullWidth
                                disabled={!sStages || sIsBusy}
                                options={(sStages ?? []).map(({ stage }) => ({ value: stage, label: stageLabel(stage) }))}
                                value={sStage}
                                onChange={(aStage: string) => {
                                    if (aStage !== sStage) setFolder('');
                                    setStage(aStage);
                                    setErrors({});
                                    setRefusal(undefined);
                                }}
                            >
                                <Dropdown.Trigger />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <StageFolderField
                                id={`${sId}-folder`}
                                value={sFolder}
                                folders={sIsTyped ? 'unlisted' : sRead?.list}
                                disabled={sIsBusy}
                                error={sErrors.folder && t(sErrors.folder)}
                                onChange={(aFolder) => {
                                    setFolder(aFolder);
                                    setErrors({});
                                    setRefusal(undefined);
                                }}
                            />
                        </div>
                    ) : null}
                    <div className={styles.name}>
                        <Input
                            id={`${sId}-name`}
                            label={t('workspace.library.export.name.label')}
                            fullWidth
                            autoFocus
                            autoComplete="off"
                            maxLength={200}
                            value={sName}
                            disabled={sIsBusy}
                            error={sErrors.name && t(sErrors.name)}
                            onChange={(aEvent) => {
                                setName(aEvent.target.value);
                                setErrors((aErrors) => ({ ...aErrors, name: undefined }));
                            }}
                            onKeyDown={(aEvent) => {
                                if (aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing && !sSame.length && !sHasNoStage) void save();
                            }}
                            data-testid="library-export-name"
                        />
                        <i>{sFormat.ending}</i>
                    </div>
                    {sSame.length ? <Alert title={t('workspace.library.export.same-names.title')} message={t('workspace.library.export.same-names.body', { names: sSame.join(', ') })} /> : null}
                    {sRefusal ? (
                        <div role="alert" className={styles.refused}>
                            <Alert
                                title={t('workspace.library.export.refused.title')}
                                message={
                                    sRefusal.reason === undefined
                                        ? t('workspace.library.export.unanswered.error')
                                        : sRefusal.format.refusesNull
                                          ? t('workspace.library.export.refuses-null.body', { format: sRefusal.format.name })
                                          : sRefusal.reason
                                }
                                detail={sRefusal.format.refusesNull ? sRefusal.reason : undefined}
                            />
                            {sRefusal.format.refusesNull ? (
                                <Button variant="secondary" size="sm" className={dialog.plain} onClick={() => chooseFormat(EXPORT_FORMATS[0])} data-testid="library-export-to-parquet">
                                    {t('workspace.library.export.to-parquet.label')}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                    <p className={styles.note}>
                        {statement
                            ? t(sIsBusy ? 'workspace.library.export.busy.body' : 'workspace.library.export.query.body')
                            : t('workspace.library.export.rows.body', { countText: formatCount(table.rows.length) })}
                    </p>
                    {sIsStage && statement && sTarget ? (
                        <details className={styles.sql}>
                            <summary>{t('workspace.library.export.sql.label')}</summary>
                            <div>
                                <CodeView language="sql" text={copySql(statement.text, sTarget)} numbered={false} />
                            </div>
                        </details>
                    ) : null}
                </>
            )}
        </DocumentDialog>
    );
};
