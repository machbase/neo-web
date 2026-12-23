import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { LuCheck, LuCloudUpload, LuFilter } from 'react-icons/lu';
import { Screen } from '@/design-system/components';
import { ResultChart, type ChartChoice } from './ResultChart';
import { isNumericType } from '@/design-system/components/Table/CommonTable';
import { ColumnStatsTable } from '../shared/ColumnStatsTable';
import { RowFilterBar } from '../shared/RowFilterBar';
import { useRowFilter } from '../shared/useRowFilter';
import { readTime, type TimeReading } from './convert';
import { formatTime, timeFormats, type TimeFormat } from './importTime';
import { goToStep, isTyped, readingOf, setReading, setViewing, shownTime, timeOf, type ImportState } from './importStore';
import { Action, IconAction, Pick, Segments } from './parts';
import { count, rowsText } from './text';
import { readRows } from './readRows';
import { RowsGrid } from './RowsGrid';
import styles from './Import.module.scss';

/** Enough to look at; the rest of a large file is not kept in memory. */
const MAX_ROWS = 10_000;
type View = 'table' | 'chart' | 'statistics';

/** A file's rows without a table (#1610): read in the browser, nothing is written to the server. */
export const FileView = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const { files, columns, options } = state;
    const [sFileId, setFileId] = useState(files[0].id);
    const [sView, setView] = useState<View>('table');
    const [sHidden, setHidden] = useState<readonly number[]>([]);
    const [sTimeColumn, setTimeColumn] = useState(() => columns.findIndex(({ type }) => type === 'DATETIME'));
    const [sChoice, setChoice] = useState<ChartChoice>({});
    const [sRead, setRead] = useState<{ rows: string[][]; failed?: boolean }>();
    const filter = useRowFilter();
    const sFile = files.find(({ id }) => id === sFileId) ?? files[0];
    const { file, rows: sTotal } = sFile;
    const { timeFormat, timeZone } = options;
    const { separator, header, encoding } = readingOf(state, sFile);
    const sIsTyped = isTyped(state);

    useEffect(() => {
        let sIsCurrent = true;
        const sControl = new AbortController();
        setRead(undefined);
        void (async () => {
            const sRows: string[][] = [];
            try {
                const sNames = columns.map(({ name }) => name);
                for await (const { rows } of readRows(file, { separator, header, encoding }, sNames, sControl.signal)) {
                    if (!sIsCurrent) return;
                    sRows.push(...rows.slice(0, MAX_ROWS - sRows.length));
                    if (sRows.length >= MAX_ROWS) break;
                }
                if (sIsCurrent) setRead({ rows: sRows });
            } catch {
                if (sIsCurrent) setRead({ rows: sRows, failed: true });
            }
        })();
        return () => {
            sIsCurrent = false;
            sControl.abort();
        };
    }, [file, columns, separator, header, encoding]);

    const sNames = useMemo(() => columns.map(({ name }) => name), [columns]);
    const sTypes = useMemo(() => columns.map(({ type }, i) => (i === sTimeColumn ? 'DATETIME' : type)), [columns, sTimeColumn]);
    // a Unix time, or one stored in UTC, is the same moment everywhere: it is shown as this computer's clock had it
    // the same ones while another file is read: the rows are not made again for it
    const sTimesText = JSON.stringify(columns.map((_, i) => timeOf(state, i, sFile)));
    const sTimes = useMemo(() => JSON.parse(sTimesText) as TimeReading[], [sTimesText]);
    const sFormat = sTimes[sTimeColumn]?.format ?? timeFormat;
    const sZone = !sIsTyped && (sFormat === 'iso' || sFormat === 'compact') ? timeZone : shownTime('0').zone;
    const [sRows, sReadable] = useMemo(() => {
        // a time or a number that cannot be read is shown as it is, and has no place in a chart
        const sMap = new Map<string[], string[]>();
        for (const aRow of sRead?.rows ?? []) {
            const sClean: string[] = [];
            const sAsIs = sTypes.map((aType, i) => {
                const sText = aRow[i] ?? '';
                const sNs = aType === 'DATETIME' ? readTime(sText.trim(), sTimes[i]) : undefined;
                const sShownText = sNs === undefined ? sText : formatTime(sNs, sZone);
                const sIsBad = aType === 'DATETIME' ? sNs === undefined : isNumericType(aType) && !Number.isFinite(Number(sText));
                sClean.push(sIsBad ? '' : sShownText);
                return sShownText;
            });
            sMap.set(sAsIs, sClean);
        }
        return [[...sMap.keys()], sMap] as const;
    }, [sRead, sTypes, sTimes, sZone]);
    const { apply } = filter;
    const sShown = useMemo(() => apply(sRows), [apply, sRows]);
    const sVisible = useMemo(() => sNames.map((_, i) => i).filter((i) => !sHidden.includes(i)), [sNames, sHidden]);
    const sPart = useMemo(
        () => ({
            columns: sVisible.map((i) => sNames[i]),
            types: sVisible.map((i) => sTypes[i]),
            rows: sShown.map((aRow) => sVisible.map((i) => sReadable.get(aRow)![i])),
        }),
        [sVisible, sNames, sTypes, sShown, sReadable],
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
        <RowsGrid columns={sNames} types={sTypes} rows={sShown} shown={sVisible} data-testid="import-view-grid" />
    );
    return (
        <>
            <Screen.Header
                title={file.name}
                meta={t('workspace.import.viewer.meta.label', { rows: rowsText(sTotal, t) })}
                actions={
                    <>
                        <Action onClick={() => setViewing(false)} data-testid="import-view-back">
                            {t('workspace.import.view.back.label')}
                        </Action>
                        <Action
                            primary
                            icon={<LuCloudUpload size={15} />}
                            disabled={files.some(({ status }) => status !== 'ready')}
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
                    {[
                        sTotal > MAX_ROWS
                            ? t('workspace.import.viewer.first-rows.label', { count: MAX_ROWS, countText: count(MAX_ROWS) })
                            : rowsText(sRows.length, t),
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
