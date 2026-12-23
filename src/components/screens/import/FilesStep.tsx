import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { LuChevronDown, LuCircleCheck, LuCloudUpload, LuTable, LuTriangleAlert, LuX } from 'react-icons/lu';
import { IANA_TIMEZONES } from '@/assets/ts/timezones';
import { Button, Checkbox, Input, Screen } from '@/design-system/components';
import icons from '@/utils/icons';
import { formatSize } from '../history/historyModel';
import { extensionOf, stageLabel } from '../stages/stageModel';
import { normalizeTimeZone, parseTime, timeFormats, validateTimePattern, type TimeFormat } from './importTime';
import {
    goToStep,
    isTyped,
    readingError,
    removeFile,
    setReading,
    setSkipRowsInput,
    setViewing,
    shownTime,
    timeOf,
    type ImportFile,
    type ImportState,
} from './importStore';
import { Action, CardTitle, Pick, StepFoot } from './parts';
import { count, rowsText, say } from './text';
import { isSupportedSeparator, PRESET_SEPARATORS, type Encoding, type PresetSeparator } from './readRows';
import { RowsGrid } from './RowsGrid';
import { SearchPick } from './SearchPick';
import { isJsonFile, isParquet, isStageSource } from './source';
import styles from './Import.module.scss';

const CUSTOM_SEPARATOR = '__custom__';
const ENCODINGS: { value: Encoding; label: string }[] = [
    { value: 'utf-8', label: 'UTF-8' },
    { value: 'euc-kr', label: 'EUC-KR (CP949)' },
    { value: 'utf-16le', label: 'UTF-16 LE' },
    { value: 'utf-16be', label: 'UTF-16 BE' },
];
const FORMATS = 'CSV, TSV, JSON, JSON Lines';

const FileStatus = ({ file: { file, status, read, reason }, paused }: { file: ImportFile; paused: boolean }) => {
    const { t } = useTranslation();
    if (status === 'failed') return <span className={styles.failed}>{say(reason, t)}</span>;
    if (status === 'reading') {
        if (paused) return <span className={styles.quiet}>–</span>;
        const percent = Math.floor((read / Math.max(file.size, 1)) * 100);
        return <span className={styles.quiet}>{t('workspace.import.file.reading.label', { percent })}</span>;
    }
    return (
        <span className={styles.good}>
            <LuCircleCheck size={15} /> {t('workspace.import.file.ready.label')}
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
            <Button
                size="icon"
                variant="ghost"
                icon={<LuX size={16} />}
                aria-label={t('common.close.label')}
                onClick={onClose}
                data-testid="import-notice-close"
            />
        </div>
    );
};

const sBaseZones = IANA_TIMEZONES.filter(({ value }) => value !== 'LOCAL');
const ZonePick = ({ zone }: { zone: string }) => {
    const { t } = useTranslation();
    const sSafeZone = normalizeTimeZone(zone);
    const sZones = useMemo(
        () => (sBaseZones.some(({ value }) => value === sSafeZone) ? sBaseZones : [{ value: sSafeZone, label: sSafeZone }, ...sBaseZones]),
        [sSafeZone],
    );
    return (
        <SearchPick
            data-testid="import-time-zone"
            aria-label={t('workspace.import.time-zone.label')}
            options={sZones}
            value={sSafeZone}
            onChange={(aValue) => aValue && setReading({ timeZone: aValue })}
        />
    );
};

const SeparatorPick = ({ separator, detected }: { separator: string; detected?: string }) => {
    const { t } = useTranslation();
    // A preset may also be the first character of a longer separator.
    const [sEditing, setEditing] = useState(false);
    const sCustom = sEditing || !PRESET_SEPARATORS.some((aValue) => aValue === separator);
    const sLabels: Record<PresetSeparator, string> = {
        ',': t('workspace.import.separator.comma.label'),
        '\t': t('workspace.import.separator.tab.label'),
        ';': t('workspace.import.separator.semicolon.label'),
        '|': t('workspace.import.separator.bar.label'),
    };
    return (
        <div className={sCustom ? `${styles.separator} ${styles.separatorCustom}` : styles.separator}>
            <Pick
                options={[
                    ...PRESET_SEPARATORS.map((value) => ({
                        value,
                        label: value === detected ? t('workspace.import.detected.label', { name: sLabels[value] }) : sLabels[value],
                    })),
                    { value: CUSTOM_SEPARATOR, label: t('workspace.import.separator.custom.label') },
                ]}
                value={sCustom ? CUSTOM_SEPARATOR : separator}
                onChange={(aValue) => {
                    setEditing(aValue === CUSTOM_SEPARATOR);
                    if (aValue !== CUSTOM_SEPARATOR) setReading({ separator: aValue });
                }}
                data-testid="import-separator"
            />
            {sCustom ? (
                <Input
                    fullWidth
                    data-testid="import-separator-custom"
                    aria-label={t('workspace.import.separator.custom.aria-label')}
                    placeholder={t('workspace.import.separator.custom.placeholder')}
                    aria-invalid={!isSupportedSeparator(separator)}
                    value={separator}
                    onChange={(aEvent) => {
                        setEditing(true);
                        setReading({ separator: aEvent.target.value });
                    }}
                />
            ) : null}
        </div>
    );
};

const ReadingCard = ({ state: { files, options, detected, skipRowsDraft } }: { state: ImportState }) => {
    const { t } = useTranslation();
    const sHasText = files.some(({ file }) => !isParquet(file.name) && !isJsonFile(file.name));
    const sHasJson = files.some(({ file }) => isJsonFile(file.name));
    const sHasZone = options.timeFormat === 'iso' || options.timeFormat === 'compact' || options.timeFormat === 'custom';
    const sHasAdvanced = options.skipRows !== 0 || options.nullValuesText.trim() !== '' || options.flattenJson;
    const [sExpanded, setExpanded] = useState(sHasAdvanced);
    const [sSkipInput, setSkipInput] = useState(() => skipRowsDraft ?? (options.skipRows >= 0 ? String(options.skipRows) : ''));
    useEffect(() => {
        if (sHasAdvanced) setExpanded(true);
    }, [sHasAdvanced]);
    useEffect(() => {
        if (options.skipRows < 0) {
            if (skipRowsDraft !== undefined) setSkipInput(skipRowsDraft);
            return;
        }
        const sTrim = sSkipInput.trim();
        const sValidDigits = sTrim === '' ? 0 : /^\d+$/.test(sTrim) ? Number(sTrim) : NaN;
        if (sValidDigits !== options.skipRows) setSkipInput(String(options.skipRows));
    }, [options.skipRows, skipRowsDraft, sSkipInput]);
    return (
        <Screen.Card title={t('workspace.import.reading.title')}>
            <div className={styles.fields}>
                {sHasText ? (
                    <>
                        <span>{t('workspace.import.separator.label')}</span>
                        <SeparatorPick separator={options.separator} detected={detected.separator} />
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
                    </>
                ) : null}
                {/* JSON is UTF-8 by its own rules: asked only where the file is not */}
                {sHasText || options.encoding !== 'utf-8' ? (
                    <>
                        <span>{t('workspace.import.encoding.label')}</span>
                        <Pick
                            options={ENCODINGS}
                            value={options.encoding}
                            onChange={(aValue) => setReading({ encoding: aValue as Encoding })}
                            data-testid="import-encoding"
                        />
                    </>
                ) : null}
                <span>{t('workspace.import.time-format.label')}</span>
                <Pick
                    options={timeFormats(t)}
                    value={options.timeFormat}
                    onChange={(aValue) => setReading({ timeFormat: aValue as TimeFormat })}
                    data-testid="import-time-format"
                />
                {options.timeFormat === 'custom' ? (
                    <>
                        <span>{t('workspace.import.time-pattern.label')}</span>
                        <Input
                            fullWidth
                            data-testid="import-time-pattern"
                            aria-label={t('workspace.import.time-pattern.label')}
                            placeholder="MM/DD/YYYY HH:mm:ss"
                            helperText="YYYY, MM, DD, HH, mm, ss, SSS, Z"
                            aria-invalid={!!options.customTimePattern && !validateTimePattern(options.customTimePattern)}
                            value={options.customTimePattern}
                            onChange={(aEvent) => setReading({ customTimePattern: aEvent.target.value })}
                        />
                    </>
                ) : null}
                {/* Unix time is the same moment everywhere */}
                {sHasZone ? (
                    <>
                        <span>{t('workspace.import.time-zone.label')}</span>
                        <ZonePick zone={options.timeZone} />
                    </>
                ) : null}
                <button
                    type="button"
                    className={`${styles.link} ${styles.advanced}`}
                    data-testid="import-advanced-toggle"
                    aria-expanded={sExpanded}
                    onClick={() => setExpanded(!sExpanded)}
                >
                    <LuChevronDown size={14} aria-hidden />
                    {t('workspace.import.advanced.label')}
                </button>
                {sExpanded ? (
                    <>
                        {sHasText ? (
                            <>
                                <span>{t('workspace.import.skip-rows.label')}</span>
                                <Input
                                    fullWidth
                                    inputMode="numeric"
                                    data-testid="import-skip-rows"
                                    aria-label={t('workspace.import.skip-rows.label')}
                                    aria-invalid={options.skipRows < 0}
                                    value={sSkipInput}
                                    onChange={(aEvent) => {
                                        const sRaw = aEvent.target.value;
                                        setSkipInput(sRaw);
                                        setSkipRowsInput(sRaw);
                                    }}
                                />
                            </>
                        ) : null}
                        {sHasJson ? (
                            <Checkbox
                                className={styles.flatten}
                                data-testid="import-flatten-json"
                                label={t('workspace.import.flatten-json.label')}
                                checked={options.flattenJson}
                                onChange={(aEvent) => setReading({ flattenJson: aEvent.target.checked })}
                            />
                        ) : null}
                        <span>{t('workspace.import.null-values.label')}</span>
                        <Input
                            fullWidth
                            data-testid="import-null-values"
                            aria-label={t('workspace.import.null-values.label')}
                            placeholder="NULL, N/A, NaN, -"
                            value={options.nullValuesText}
                            onChange={(aEvent) => setReading({ nullValuesText: aEvent.target.value })}
                        />
                    </>
                ) : null}
            </div>
        </Screen.Card>
    );
};

/** A file with types of its own (Parquet) says how it is read: only its times without a zone are asked about. */
const FileInfoCard = ({ state: { files, columns, options } }: { state: ImportState }) => {
    const { t } = useTranslation();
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
                                <td className={styles.mono} title={name}>
                                    {name}
                                </td>
                                <td>
                                    <span className={styles.mono}>{type}</span>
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
                {columns.some(({ clock }) => clock === 'local') ? (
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
                          const { format, zone, customPattern } = timeOf(state, i);
                          const sNs = columns[i]?.type === 'DATETIME' ? parseTime(aCell, format, zone, customPattern) : undefined;
                          return sNs === undefined ? aCell : shownTime(sNs).text;
                      }),
                  )
                : sample,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [sample, columns, state.options],
    );
    return (
        <div className={styles.preview}>
            <Screen.Card flush title={<CardTitle note={files[0].file.name}>{t('workspace.import.preview.title')}</CardTitle>}>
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
    const sReadError = readingError(state);
    const sColumns = [
        {
            key: 'name',
            label: t('workspace.import.file.name.label'),
            render: ({ file }: ImportFile) => (
                <span className={styles.fileName} title={isStageSource(file) ? file.path : file.name}>
                    {icons(extensionOf(file.name))}
                    {file.name}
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
        { key: 'status', label: t('workspace.import.file.status.label'), render: (aFile: ImportFile) => <FileStatus file={aFile} paused={!!sReadError} /> },
        {
            key: 'remove',
            label: '',
            align: 'right' as const,
            render: ({ id, file }: ImportFile) => (
                <Button
                    size="icon"
                    variant="ghost"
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
                    <div className={`${styles.reading} ${isParquet(sFirst.name) ? styles.infoWide : ''}`}>
                        {isParquet(sFirst.name) ? <FileInfoCard state={state} /> : <ReadingCard key={state.batchId} state={state} />}
                        <Preview state={state} />
                    </div>
                </div>
            </Screen.Body>
            <StepFoot message={sReadError ? <span className={styles.failed}>{say(sReadError, t)}</span> : message(files, t)}>
                <Action icon={<LuTable size={15} />} disabled={files[0].status !== 'ready'} onClick={() => setViewing(true)} data-testid="import-view">
                    {t('workspace.import.view.label')}
                </Action>
                <Action primary disabled={!sIsReady || !!sReadError} onClick={() => goToStep(1)} data-testid="import-next">
                    {t('workspace.import.next.label')}
                </Action>
            </StepFoot>
        </>
    );
};
