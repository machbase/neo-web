import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { LuCheck, LuCloudUpload, LuFilter } from 'react-icons/lu';
import { Input, Screen } from '@/design-system/components';
import { ResultChart, type ChartChoice } from './ResultChart';
import { isNumericType } from '@/design-system/components/Table/CommonTable';
import { ColumnStatsTable } from '../shared/ColumnStatsTable';
import { RowFilterBar } from '../shared/RowFilterBar';
import { filterRows, type RowCondition } from '../shared/rowFilter';
import { useRowFilter } from '../shared/useRowFilter';
import { isNullText, readTime, type TimeReading } from './convert';
import { formatTime, timeFormats, validateTimePattern, type TimeFormat } from './importTime';
import { fileOptions, goToStep, isTyped, nullValuesOf, readingError, setReading, setViewing, shownTime, timeOf, type ImportState } from './importStore';
import { Action, IconAction, Pick, Segments } from './parts';
import { count, rowsText, say } from './text';
import { detectOptions, InvalidUtf8Error, readRows, type Encoding } from './readRows';
import { RowsGrid } from './RowsGrid';
import { isJsonFile, isParquet } from './source';
import styles from './Import.module.scss';

/** Enough to look at; the rest of a large file is not kept in memory. */
const MAX_ROWS = 10_000;
type View = 'table' | 'chart' | 'statistics';

const filterSource = ({ op }: RowCondition) => {
    if (op === 'has') return 'asIs';
    if (op === 'is' || op === 'range') return 'stats';
    return 'filterable';
};

/** A file's rows without a table (#1610): read in the browser, nothing is written to the server. */
export const FileView = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { files, columns, options } = state;
    const [sFileId, setFileId] = useState(files[0].id);
    const [sView, setView] = useState<View>('table');
    const [sHidden, setHidden] = useState<readonly number[]>([]);
    const [sTimeColumn, setTimeColumn] = useState(() => columns.findIndex(({ type }) => type === 'DATETIME'));
    const [sChoice, setChoice] = useState<ChartChoice>({});
    const [sRead, setRead] = useState<{ rows: string[][]; more?: boolean; failed?: boolean }>();
    const filter = useRowFilter();
    const sFile = files.find(({ id }) => id === sFileId) ?? files[0];
    const { file, rows: sTotal } = sFile;
    const { timeFormat, timeZone, customTimePattern, nullValuesText } = options;
    const { separator, header, encoding: sReadEncoding, skipRows, flattenJson, isJson } = fileOptions(options, sFile);
    const sIsTyped = isTyped(state);
    const sReadError = readingError(state);
    // nothing is read while an option is wrong: how this one is encoded may not be told yet
    const sProbePausedEncoding = !!sReadError && !sIsTyped && sFile.status === 'reading' && !sFile.encoding && !state.picked.encoding && !isParquet(file.name);
    // Re-read only when names or their order change. JSON keys can themselves contain a null character.
    const sNamesKey = useMemo(() => JSON.stringify(columns.map(({ name }) => name)), [columns]);
    const sNames = useMemo<string[]>(() => JSON.parse(sNamesKey), [sNamesKey]);

    useEffect(() => {
        let sIsCurrent = true;
        const sControl = new AbortController();
        setRead(undefined);
        void (async () => {
            const sReadAttempt = async (aEncoding: Encoding, aStrictUtf8: boolean) => {
                const sRows: string[][] = [];
                let sMore = false;
                for await (const { rows } of readRows(
                    file,
                    { separator, header, encoding: aEncoding, skipRows, flattenJson, isJson, strictUtf8: aStrictUtf8 },
                    sNames,
                    sControl.signal,
                )) {
                    if (!sIsCurrent) return undefined;
                    const sRoom = MAX_ROWS - sRows.length;
                    if (rows.length > sRoom) {
                        sRows.push(...rows.slice(0, sRoom));
                        sMore = true;
                        break;
                    }
                    sRows.push(...rows);
                }
                return { rows: sRows, more: sMore };
            };
            try {
                let sEffectiveEncoding = sReadEncoding;
                let sStrictUtf8 = false;
                if (sProbePausedEncoding) {
                    const sDetected = await detectOptions(file, sControl.signal, isJson || isJsonFile(file.name) ? 0 : skipRows).catch(() => undefined);
                    if (!sIsCurrent) return;
                    if (sDetected) sEffectiveEncoding = sDetected.encoding;
                    sStrictUtf8 = sEffectiveEncoding === 'utf-8';
                }
                let sResult: { rows: string[][]; more: boolean } | undefined;
                try {
                    sResult = await sReadAttempt(sEffectiveEncoding, sStrictUtf8);
                } catch (aError) {
                    if (sStrictUtf8 && aError instanceof InvalidUtf8Error) sResult = await sReadAttempt(aError.encoding, false);
                    else throw aError;
                }
                if (sIsCurrent && sResult) setRead(sResult);
            } catch {
                if (sIsCurrent) setRead({ rows: [], failed: true });
            }
        })();
        return () => {
            sIsCurrent = false;
            sControl.abort();
        };
    }, [file, sNames, separator, header, sReadEncoding, sProbePausedEncoding, skipRows, flattenJson, isJson]);

    const sTypes = useMemo(() => columns.map(({ type }, i) => (i === sTimeColumn ? 'DATETIME' : type)), [columns, sTimeColumn]);
    // a Unix time, or one stored in UTC, is the same moment everywhere: it is shown as this computer's clock had it
    // the same ones while another file is read: the rows are not made again for it
    const sTimesText = JSON.stringify(columns.map((_, i) => timeOf(state, i, sFile)));
    const sTimes = useMemo(() => JSON.parse(sTimesText) as TimeReading[], [sTimesText]);
    const sFormat = sTimes[sTimeColumn]?.format ?? timeFormat;
    const sZone = !sIsTyped && (sFormat === 'iso' || sFormat === 'compact' || sFormat === 'custom') ? timeZone : shownTime('0').zone;
    const sRows = useMemo(() => {
        const sNulls = nullValuesOf({ nullValuesText });
        return (sRead?.rows ?? []).map((aRow) => {
            const sFilterable: string[] = [];
            const sStats: string[] = [];
            const sAsIs = sTypes.map((aType, i) => {
                const sText = aRow[i] ?? '';
                const sIsNull = sIsTyped && sText !== '' && !sText.trim() ? false : isNullText(sText, sNulls);
                if (sIsNull) {
                    sFilterable.push('');
                    sStats.push('');
                    return sText;
                }
                const sNs = aType === 'DATETIME' ? readTime(sText.trim(), sTimes[i]) : undefined;
                const sShownText = sNs === undefined ? sText : formatTime(sNs, sZone);
                const sIsBad = aType === 'DATETIME' ? sNs === undefined : isNumericType(aType) && !Number.isFinite(Number(sText));
                // Unreadable numbers and times remain searchable text, but cannot contribute to statistics.
                sFilterable.push(sShownText);
                sStats.push(sIsBad ? '' : sShownText);
                return sShownText;
            });
            return { asIs: sAsIs, filterable: sFilterable, stats: sStats };
        });
    }, [sRead, sTypes, sTimes, sIsTyped, sZone, nullValuesText]);
    const sHasMore = sTotal > MAX_ROWS || !!sRead?.more;
    const sMetaRows =
        sTotal > 0
            ? rowsText(sTotal, t)
            : sHasMore
              ? t('workspace.import.viewer.first-rows.label', { count: MAX_ROWS, countText: count(MAX_ROWS) })
              : rowsText(sRows.length, t);
    const { conditions } = filter;
    const sShown = useMemo(() => {
        let sMatches = sRows;
        for (const sSource of ['asIs', 'filterable', 'stats'] as const) {
            const sConditions = conditions.filter((aCondition) => filterSource(aCondition) === sSource);
            if (!sConditions.length) continue;
            const sValues = sMatches.map((aRow) => aRow[sSource]);
            const sFiltered = new Set(filterRows(sValues, sConditions));
            sMatches = sMatches.filter((aRow) => sFiltered.has(aRow[sSource]));
        }
        return sMatches;
    }, [conditions, sRows]);
    const sGridRows = useMemo(() => sShown.map(({ asIs }) => asIs), [sShown]);
    const sVisible = useMemo(() => sNames.map((_, i) => i).filter((i) => !sHidden.includes(i)), [sNames, sHidden]);
    const sPart = useMemo(
        () => ({
            columns: sVisible.map((i) => sNames[i]),
            types: sVisible.map((i) => sTypes[i]),
            rows: sShown.map(({ stats }) => sVisible.map((i) => stats[i])),
        }),
        [sVisible, sNames, sTypes, sShown],
    );

    const toggle = (aColumn: number) => {
        if (sHidden.includes(aColumn)) setHidden(sHidden.filter((i) => i !== aColumn));
        else if (sVisible.length > 1) setHidden([...sHidden, aColumn]);
    };
    const body = !sRead ? (
        <p className={styles.wait}>{t('workspace.import.viewer.reading.message')}</p>
    ) : sRead.failed ? (
        <Screen.State variant="error" title={t('workspace.import.viewer.failed.title')}>
            {t('workspace.import.viewer.failed.body')}
        </Screen.State>
    ) : sView === 'chart' ? (
        <ResultChart data={sPart} choice={sChoice} onChoose={setChoice} />
    ) : sView === 'statistics' ? (
        <div className={styles.scroll}>
            <ColumnStatsTable {...sPart} onPick={(aCondition) => filter.only({ ...aCondition, column: sVisible[aCondition.column] })} />
        </div>
    ) : (
        <RowsGrid columns={sNames} types={sTypes} rows={sGridRows} shown={sVisible} data-testid="import-view-grid" />
    );
    return (
        <>
            <Screen.Header
                title={file.name}
                meta={t('workspace.import.viewer.meta.label', { rows: sMetaRows })}
                actions={
                    <>
                        <Action onClick={() => setViewing(false)} data-testid="import-view-back">
                            {t('workspace.import.view.back.label')}
                        </Action>
                        <Action
                            primary
                            icon={<LuCloudUpload size={15} />}
                            disabled={!!sReadError || files.some(({ status }) => status !== 'ready')}
                            onClick={() => goToStep(1)}
                            data-testid="import-view-load"
                        >
                            {t('workspace.import.viewer.load.label')}
                        </Action>
                    </>
                }
            />
            <Screen.FilterBar>
                <Segments<View>
                    label={t('workspace.import.viewer.mode.aria-label')}
                    options={[
                        { value: 'table', label: t('workspace.import.viewer.table.label') },
                        { value: 'chart', label: t('workspace.import.viewer.chart.label') },
                        { value: 'statistics', label: t('workspace.import.viewer.statistics.label') },
                    ]}
                    value={sView}
                    onChange={setView}
                    testId="import-view"
                />
                {files.length > 1 ? (
                    <Pick
                        className={styles.auto}
                        options={files.map(({ id, file: aFile }) => ({ value: String(id), label: aFile.name }))}
                        value={String(sFileId)}
                        onChange={(aValue) => setFileId(Number(aValue))}
                        data-testid="import-view-file"
                    />
                ) : null}
                <span className={styles.label}>{t('workspace.import.viewer.time.label')}</span>
                <Pick
                    className={styles.auto}
                    options={[{ value: '-1', label: t('workspace.import.viewer.no-time.label') }, ...sNames.map((label, i) => ({ value: String(i), label }))]}
                    value={String(sTimeColumn)}
                    onChange={(aValue) => setTimeColumn(Number(aValue))}
                    data-testid="import-view-time"
                />
                {sTimeColumn >= 0 && !sIsTyped ? (
                    <Pick
                        className={styles.auto}
                        options={timeFormats(t)}
                        value={sFormat}
                        onChange={(aValue) => setReading({ timeFormat: aValue as TimeFormat }, { column: sTimeColumn, file: sFile })}
                        data-testid="import-view-time-format"
                    />
                ) : null}
                {sTimeColumn >= 0 && !sIsTyped && sFormat === 'custom' ? (
                    <div className={`${styles.input} ${styles.timeFormat}`}>
                        <Input
                            fullWidth
                            data-testid="import-view-time-pattern"
                            aria-label={t('workspace.import.time-pattern.label')}
                            placeholder="MM/DD/YYYY HH:mm:ss"
                            aria-invalid={!!customTimePattern && !validateTimePattern(customTimePattern)}
                            value={customTimePattern}
                            onChange={(aEvent) => setReading({ customTimePattern: aEvent.target.value })}
                        />
                    </div>
                ) : null}
                <IconAction
                    className={filter.open ? styles.on : ''}
                    icon={<LuFilter size={16} />}
                    isToolTip
                    toolTipContent={t('workspace.import.viewer.filter.label')}
                    aria-label={t('workspace.import.viewer.filter.label')}
                    aria-pressed={filter.open}
                    onClick={filter.toggle}
                    data-testid="import-view-filter"
                />
                <div className={styles.chips} role="group" aria-label={t('workspace.import.viewer.columns.aria-label')}>
                    {sNames.map((aName, i) => (
                        <button
                            key={aName}
                            type="button"
                            aria-pressed={!sHidden.includes(i)}
                            onClick={() => toggle(i)}
                            data-testid={`import-view-column-${aName}`}
                        >
                            <LuCheck size={13} />
                            {aName}
                        </button>
                    ))}
                </div>
            </Screen.FilterBar>
            <div className={styles.view}>
                <RowFilterBar filter={filter} columns={sNames} total={sRows.length} found={sShown.length} />
                <div className={styles.viewBody}>{body}</div>
                <footer>
                    {sReadError ? <span className={styles.failed}>{`${say(sReadError, t)}\u00a0· `}</span> : null}
                    {[
                        sHasMore ? t('workspace.import.viewer.first-rows.label', { count: MAX_ROWS, countText: count(MAX_ROWS) }) : rowsText(sRows.length, t),
                        sTypes.includes('DATETIME') && t('workspace.import.viewer.zone.label', { zone: sZone }),
                        t('workspace.import.viewer.not-saved.label'),
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </footer>
            </div>
        </>
    );
};
