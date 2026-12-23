import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useMemo } from 'react';
import { LuCircleCheck, LuCloudUpload, LuTable, LuTriangleAlert, LuX } from 'react-icons/lu';
import { MdOutlineKeyboardArrowDown } from 'react-icons/md';
import { IANA_TIMEZONES } from '@/assets/ts/timezones';
import { Combobox, Screen } from '@/design-system/components';
import icons from '@/utils/icons';
import { formatSize } from '../history/historyModel';
import { extensionOf, stageLabel } from '../stages/stageModel';
import { parseTime, timeFormats, type TimeFormat } from './importTime';
import {
    goToStep,
    hasClockTimes,
    isTyped,
    isUnsplit,
    removeFile,
    setReading,
    setViewing,
    shownTime,
    timeOf,
    type ImportFile,
    type ImportState,
} from './importStore';
import { Action, CardTitle, IconAction, Pick, StepFoot } from './parts';
import { count, rowsText, say } from './text';
import type { Encoding, Separator } from './readRows';
import { RowsGrid } from './RowsGrid';
import { isJsonFile, isParquet, isStageSource } from './source';
import styles from './Import.module.scss';

const separatorsOf = (t: TFunction): { value: Separator; label: string }[] => [
    { value: ',', label: t('workspace.import.separator.comma.label') },
    { value: '\t', label: t('workspace.import.separator.tab.label') },
    { value: ';', label: t('workspace.import.separator.semicolon.label') },
    { value: '|', label: t('workspace.import.separator.bar.label') },
];
const ENCODINGS: { value: Encoding; label: string }[] = [
    { value: 'utf-8', label: 'UTF-8' },
    { value: 'euc-kr', label: 'EUC-KR (CP949)' },
    { value: 'utf-16le', label: 'UTF-16 LE' },
    { value: 'utf-16be', label: 'UTF-16 BE' },
];
const FORMATS = 'CSV, TSV, JSON, JSON Lines';

const FileStatus = ({ file: { file, status, read, reason } }: { file: ImportFile }) => {
    const { t } = useTranslation();
    if (status === 'failed') return <span className={styles.failed}>{say(reason, t)}</span>;
    if (status === 'reading') {
        const percent = Math.floor((read / Math.max(file.size, 1)) * 100);
        return <span className={styles.quiet}>{t('workspace.import.file.reading.label', { percent })}</span>;
    }
    return (
        <span className={styles.good}>
            <LuCircleCheck size={14} /> {isStageSource(file) ? t('workspace.import.file.readable.label') : t('workspace.import.file.ready.label')}
        </span>
    );
};

export interface ChooseFiles {
    /** Files of this computer. */
    onChoose: () => void;
    onStage: () => void;
}
export const DropZone = ({ again, onChoose, onStage }: ChooseFiles & { again?: ImportState['again'] }) => {
    const { t } = useTranslation();
    // a stage's files are read by themselves
    const sAgain = again && !again.fromStage ? again : undefined;
    return (
        <div className={styles.dropZone} data-testid="import-drop-zone">
            <LuCloudUpload size={30} aria-hidden />
            {sAgain ? (
                <>
                    <b>{t('workspace.import.drop-again.title', { files: sAgain.files.join(', ') })}</b>
                    <p>{t('workspace.import.drop-again.body', { table: sAgain.table })}</p>
                </>
            ) : (
                <>
                    <b>{t('workspace.import.drop.title')}</b>
                    <p>
                        {FORMATS}
                        <br />
                        {t('workspace.import.drop.parquet.hint')}
                    </p>
                </>
            )}
            <div className={styles.dropActions}>
                <Action primary onClick={onChoose} data-testid="import-choose">
                    {t('workspace.import.choose.label')}
                </Action>
                <Action icon={icons('stages')} onClick={onStage} data-testid="import-choose-stage">
                    {t('workspace.import.choose-stage.label')}
                </Action>
            </div>
        </div>
    );
};

/** Files of this computer that only a stage can give: said until it is closed, or files are chosen again. */
export const ParquetNotice = ({ names, onStage, onClose }: { names: readonly string[]; onStage?: () => void; onClose: () => void }) => {
    const { t } = useTranslation();
    return (
        <div className={styles.notice} role="alert" data-testid="import-parquet-notice">
            <LuTriangleAlert size={16} aria-hidden />
            <span>
                <b>
                    {names.length > 1
                        ? t('workspace.import.parquet-more.title', { file: names[0], count: names.length - 1 })
                        : t('workspace.import.parquet.title', { file: names[0] })}
                </b>{' '}
                {t('workspace.import.parquet.body')}
            </span>
            {onStage ? (
                <Action icon={icons('stages')} onClick={onStage} data-testid="import-notice-stage">
                    {t('workspace.import.choose-stage.label')}
                </Action>
            ) : null}
            <IconAction icon={<LuX size={16} />} aria-label={t('common.close.label')} onClick={onClose} data-testid="import-notice-close" />
        </div>
    );
};

const ZonePick = ({ zone }: { zone: string }) => {
    const { t } = useTranslation();
    const sZones = useMemo(
        () => (IANA_TIMEZONES.some(({ value }) => value === zone) ? IANA_TIMEZONES : [{ value: zone, label: zone }, ...IANA_TIMEZONES]),
        [zone],
    );
    return (
        <Combobox.Root className={styles.combo} options={sZones} value={zone} onChange={(aValue) => aValue && setReading({ timeZone: aValue })}>
            <Combobox.Input aria-label={t('workspace.import.time-zone.label')} data-testid="import-time-zone" />
            <Combobox.Trigger icon={<MdOutlineKeyboardArrowDown size={16} />} />
            <Combobox.Dropdown width="auto">
                <Combobox.List />
            </Combobox.Dropdown>
        </Combobox.Root>
    );
};

const SPLIT_BY: Record<Separator, (t: TFunction) => string> = {
    ',': (t) => t('workspace.import.separator.comma.needed.error'),
    '\t': (t) => t('workspace.import.separator.tab.needed.error'),
    ';': (t) => t('workspace.import.separator.semicolon.needed.error'),
    '|': (t) => t('workspace.import.separator.bar.needed.error'),
};

/** How the text is read: one line over what it gives. */
const Reading = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { files, options, detected } = state;
    const sIsText = !isJsonFile(files[0].file.name);
    return (
        <div className={styles.fields} role="group" aria-label={t('workspace.import.reading.title')}>
            {sIsText ? (
                <>
                    <div>
                        <span>{t('workspace.import.separator.label')}</span>
                        <Pick
                            className={styles.separator}
                            options={separatorsOf(t).map(({ value, label }) => ({
                                value,
                                label: value === detected.separator ? t('workspace.import.detected.label', { name: label }) : label,
                            }))}
                            value={options.separator}
                            onChange={(aValue) => setReading({ separator: aValue as Separator })}
                            data-testid="import-separator"
                        />
                    </div>
                    <div>
                        <span>{t('workspace.import.first-row.label')}</span>
                        <Pick
                            options={[
                                { value: 'names', label: t('workspace.import.first-row.names.label') },
                                { value: 'data', label: t('workspace.import.first-row.data.label') },
                            ]}
                            value={options.header ? 'names' : 'data'}
                            onChange={(aValue) => setReading({ header: aValue === 'names' })}
                            data-testid="import-first-row"
                        />
                    </div>
                </>
            ) : null}
            {/* JSON is UTF-8 by its own rules: asked only where the file is not */}
            {sIsText || options.encoding !== 'utf-8' ? (
                <div>
                    <span>{t('workspace.import.encoding.label')}</span>
                    <Pick
                        options={ENCODINGS}
                        value={options.encoding}
                        onChange={(aValue) => setReading({ encoding: aValue as Encoding })}
                        data-testid="import-encoding"
                    />
                </div>
            ) : null}
            <div>
                <span>{t('workspace.import.time-format.label')}</span>
                <Pick
                    className={styles.timeFormat}
                    options={timeFormats(t)}
                    value={options.timeFormat}
                    onChange={(aValue) => setReading({ timeFormat: aValue as TimeFormat })}
                    data-testid="import-time-format"
                />
            </div>
            {/* Unix time is the same moment everywhere */}
            {hasClockTimes(state) ? (
                <div>
                    <span>{t('workspace.import.time-zone.label')}</span>
                    <ZonePick zone={options.timeZone} />
                </div>
            ) : null}
            {isUnsplit(state) ? (
                <p role="alert" data-testid="import-unsplit">
                    {SPLIT_BY[detected.separator!](t)}
                </p>
            ) : null}
        </div>
    );
};

/** A file with types of its own (Parquet) says how it is read: only its times without a zone are asked about. */
const FileInfoCard = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { files, columns, options } = state;
    const { status, rows } = files[0];
    return (
        <div className={styles.fileInfo} data-testid="import-file-info">
            <Screen.Card
                flush
                title={<CardTitle note={status === 'ready' ? `Parquet · ${rowsText(rows, t)}` : 'Parquet'}>{t('workspace.import.file-info.title')}</CardTitle>}
            >
                <table>
                    <thead>
                        <tr>
                            <th>{t('workspace.import.file-info.column.label')}</th>
                            <th>{t('workspace.import.file-info.type.label')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {columns.map(({ name, type, clock }) => (
                            <tr key={name}>
                                <td title={name}>{name}</td>
                                <td>
                                    {type}
                                    {clock ? (
                                        <small>
                                            {clock === 'utc' ? t('workspace.import.file-info.utc.label') : t('workspace.import.file-info.local.label')}
                                        </small>
                                    ) : null}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {hasClockTimes(state) ? (
                    <div className={styles.zone}>
                        <span>{t('workspace.import.time-zone.label')}</span>
                        <ZonePick zone={options.timeZone} />
                        <p>{t('workspace.import.file-info.zone.hint')}</p>
                    </div>
                ) : columns.length ? (
                    <p>{t('workspace.import.file-info.nothing.hint')}</p>
                ) : null}
            </Screen.Card>
        </div>
    );
};

/** The first rows. Times that carry their own reading are shown as they will be: in this browser's zone. */
const Preview = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { files, columns, sample } = state;
    const sRows = useMemo(
        () =>
            isTyped(state)
                ? sample.map((aRow) =>
                      aRow.map((aCell, i) => {
                          const { format, zone } = timeOf(state, i);
                          const sNs = columns[i]?.type === 'DATETIME' ? parseTime(aCell, format, zone) : undefined;
                          return sNs === undefined ? aCell : shownTime(sNs).text;
                      }),
                  )
                : sample,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [sample, columns, state.options],
    );
    return (
        <div className={styles.preview}>
            <Screen.Card flush title={<CardTitle note={files.length > 1 ? files[0].file.name : undefined}>{t('workspace.import.preview.title')}</CardTitle>}>
                {columns.length ? (
                    <RowsGrid columns={columns.map(({ name }) => name)} types={columns.map(({ type }) => type)} rows={sRows} data-testid="import-preview" />
                ) : null}
            </Screen.Card>
        </div>
    );
};

const message = (aFiles: readonly ImportFile[], t: TFunction) => {
    if (aFiles.some(({ status }) => status === 'failed')) return t('workspace.import.files.failed.message');
    if (aFiles.some(({ status }) => status === 'reading')) return t('workspace.import.files.reading.message');
    return aFiles.length > 1 ? t('workspace.import.files.together.message', { count: aFiles.length }) : t('workspace.import.files.ready.message');
};

/** The first step (#1610): the files, how they are read, and what that gives. */
export const FilesStep = ({ state, onChoose, onStage }: ChooseFiles & { state: ImportState }) => {
    const { t } = useTranslation();
    const { files } = state;
    const { file: sFirst } = files[0];
    const sStage = isStageSource(sFirst) ? sFirst.stage : undefined;
    const sIsReady = files.every(({ status }) => status === 'ready');
    const sColumns = [
        {
            key: 'name',
            label: t('workspace.import.file.name.label'),
            render: ({ file }: ImportFile) => (
                <span className={styles.fileName} title={isStageSource(file) ? file.path : file.name}>
                    {icons(extensionOf(file.name))}
                    <span>{file.name}</span>
                </span>
            ),
        },
        {
            key: 'size',
            label: t('workspace.import.file.size.label'),
            align: 'right' as const,
            render: ({ file }: ImportFile) => <span className={styles.quiet}>{formatSize(file.size)}</span>,
        },
        {
            key: 'rows',
            label: t('workspace.import.file.rows.label'),
            align: 'right' as const,
            render: ({ rows }: ImportFile) => <span className={styles.quiet}>{count(rows)}</span>,
        },
        { key: 'status', label: t('workspace.import.file.status.label'), render: (aFile: ImportFile) => <FileStatus file={aFile} /> },
        {
            key: 'remove',
            label: '',
            align: 'right' as const,
            render: ({ id, file }: ImportFile) => (
                <IconAction
                    icon={<LuX size={16} />}
                    aria-label={t('workspace.import.file.remove.label', { file: file.name })}
                    onClick={() => removeFile(id)}
                    data-testid="import-file-remove"
                />
            ),
        },
    ];
    return (
        <>
            <Screen.Body>
                <div className={styles.fileStep}>
                    <div className={styles.filesTable} data-testid="import-files">
                        <Screen.Card
                            flush
                            title={
                                <CardTitle
                                    note={
                                        sStage
                                            ? t('workspace.import.from-stage.label', { stage: stageLabel(sStage) })
                                            : t('workspace.import.from-computer.label')
                                    }
                                >
                                    {t('workspace.import.step.files.label')}
                                </CardTitle>
                            }
                            actions={
                                <button type="button" className={styles.link} onClick={sStage ? onStage : onChoose} data-testid="import-add">
                                    {sStage ? t('workspace.import.change-files.label') : t('workspace.import.add-files.label')}
                                </button>
                            }
                        >
                            <Screen.Table columns={sColumns} rows={files} rowKey={({ id }) => String(id)} />
                        </Screen.Card>
                    </div>
                    {isParquet(sFirst.name) ? (
                        <div className={styles.typed}>
                            <FileInfoCard state={state} />
                            <Preview state={state} />
                        </div>
                    ) : (
                        <>
                            <Reading state={state} />
                            <Preview state={state} />
                        </>
                    )}
                </div>
            </Screen.Body>
            <StepFoot message={message(files, t)}>
                <Action icon={<LuTable size={15} />} disabled={files[0].status !== 'ready'} onClick={() => setViewing(true)} data-testid="import-view">
                    {t('workspace.import.view.label')}
                </Action>
                <Action primary disabled={!sIsReady} onClick={() => goToStep(1)} data-testid="import-next">
                    {t('workspace.import.next.label')}
                </Action>
            </StepFoot>
        </>
    );
};
