import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import moment from 'moment';
import Papa from 'papaparse';
import { LuCircleX, LuColumns2, LuDownload, LuEllipsis, LuFilter, LuLoaderCircle, LuPin, LuPinOff, LuRefreshCw } from 'react-icons/lu';
import { ColumnStatsTable } from '@/components/screens/shared/ColumnStatsTable';
import { RowFilterBar } from '@/components/screens/shared/RowFilterBar';
import { useRowFilter, type RowFilter } from '@/components/screens/shared/useRowFilter';
import { Button, Dropdown, Menu, Modal, Screen } from '@/design-system/components';
import { Checkmark } from '@/assets/icons/Icon';
import { sqlCsvDownloadUrl } from '@/utils/sqlFormatter';
import { DOWNLOADER_EXTENSION, sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { ErrorHint, type ErrorHintProps } from './ErrorHint';
import RESULT from './result';
import { ResultChart, type ChartChoice } from './ResultChart';
import { ResultLog } from './ResultLog';
import { ResultPlan } from './ResultPlan';
import { sqlDiagnosticText } from './sqlDiagnostic';
import { count, elapseText, isRead, resultName, rowsText, type SqlResult } from './sqlResult';
import { LIVE_SECONDS, ROW_LIMITS, type Running, type SqlRuns } from './useSqlRuns';
import styles from './Sql.module.scss';

const TABS = [
    { id: 'table', label: (t: TFunction) => t('db-table-detail.table.label') },
    { id: 'chart', label: (t: TFunction) => t('viewer-controls.chart.label') },
    { id: 'both', label: (t: TFunction) => t('workspace.sql.tab-both.label') },
    { id: 'stats', label: (t: TFunction) => t('workspace.catalog.statistics-tab.label') },
    { id: 'plan', label: (t: TFunction) => t('workspace.history.plan.title') },
    { id: 'log', label: (t: TFunction) => t('workspace.sql.tab-log.label') },
] as const;
export type ResultTab = (typeof TABS)[number]['id'];

const TIME_FORMATS: readonly { value: string; label?: string; labelKey?: string }[] = [
    { value: '2006-01-02 15:04:05.000', label: '2026-12-21 14:20:00.000' },
    { value: '2006-01-02 15:04:05', label: '2026-12-21 14:20:00' },
    { value: '2006-01-02T15:04:05.000Z07:00', label: 'ISO 8601' },
    { value: 'ms', labelKey: 'workspace.import.time-format.ms.label' },
    { value: 'ns', labelKey: 'workspace.import.time-format.ns.label' },
];

const meta = (aResult: SqlResult, t: TFunction) => [rowsText(aResult.data?.rows.length ?? 0, t), elapseText(aResult.elapse)].filter(Boolean).join(' · ');

const Seconds = ({ from }: { from: number }) => {
    const { t } = useTranslation();
    const [sNow, setNow] = useState(Date.now());
    useEffect(() => {
        const sTimer = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(sTimer);
    }, []);
    return <>{t('workspace.import.load.seconds.label', { seconds: Math.max(0, Math.floor((sNow - from) / 1000)) })}</>;
};

const Busy = ({ running }: { running: Running }) => {
    const { t } = useTranslation();
    return (
        <div className={styles.busy} role="status" data-testid="sql-running">
            <LuLoaderCircle size={16} />
            {running.statements > 1 ? t('workspace.sql.running-statement.message', { statement: running.statement, statements: running.statements }) : t('resource-status.running.label')}{' '}
            <Seconds from={running.at} />
        </div>
    );
};

interface ViewProps {
    result: SqlResult;
    tab: ResultTab;
    showRowNumber: boolean;
    choice: ChartChoice;
    onChoose: (aChoice: ChartChoice) => void;
    /** Only the picked result has one; the one beside it is shown whole. */
    filter?: RowFilter;
    onMore: (aResult: SqlResult) => void;
    onShowLog: () => void;
    hint: Omit<ErrorHintProps, 'result'>;
}

/** One result in the picked tab's form. */
const ResultView = ({ result, tab, showRowNumber, choice, onChoose, filter, onMore, onShowLog, hint }: ViewProps) => {
    const { t } = useTranslation();
    const { data, status, statement } = result;
    if (status === 'cancelled') {
        return (
            <Screen.State variant="empty" title={t('workspace.sql.stopped.title')}>
                {t('workspace.sql.stopped.body')}
            </Screen.State>
        );
    }
    if (status === 'failed') {
        return (
            <div className={styles.failure} role="alert">
                <h3>
                    <LuCircleX size={16} />
                    {t('workspace.sql.failed.title')}
                </h3>
                <p>
                    {t('workspace.sql.error-line.label', { line: statement.beginLine })} <span data-testid="sql-error">{sqlDiagnosticText(result.error ?? '', t)}</span>
                </p>
                <ErrorHint result={result} {...hint} />
                <Button variant="secondary" size="sm" className={styles.button} onClick={onShowLog}>
                    {t('workspace.sql.see-log.label')}
                </Button>
            </div>
        );
    }
    if (tab === 'plan') return <ResultPlan key={result.key} result={result} />;
    if (!data) {
        return (
            <Screen.State variant="empty" title={t('new-board.done.label')}>
                {t('workspace.sql.no-result.body')}
            </Screen.State>
        );
    }
    const table = () => {
        const sRows = filter?.apply(data.rows) ?? data.rows;
        const sIsFiltered = !!filter?.conditions.length;
        return (
            <div className={styles.grid}>
                {filter ? <RowFilterBar filter={filter} columns={data.columns} total={data.rows.length} found={sRows.length} /> : null}
                {sIsFiltered && !sRows.length ? (
                    <Screen.State
                        variant="empty"
                        title={t('workspace.sql.no-match.title')}
                        actions={
                            <Button variant="secondary" size="sm" className={styles.button} onClick={filter!.clear}>
                                {t('workspace.sql.clear-filter.label')}
                            </Button>
                        }
                    >
                        {t('workspace.sql.no-match.body')}
                    </Screen.State>
                ) : (
                    <RESULT
                        // widths are taken once from the first rows: another result measures its own
                        key={result.key}
                        pDisplay=""
                        pSqlResponseData={sRows === data.rows ? data : { ...data, rows: sRows }}
                        pShowRowNumber={showRowNumber}
                        pExcludeRowNumberFromSelection
                        pShowTypes
                        pHelpTxt={statement.text}
                        // a filter that leaves few rows is always at its end: it must not read the whole table
                        onMoreResult={() => !sIsFiltered && onMore(result)}
                    />
                )}
            </div>
        );
    };
    const chart = () => <ResultChart data={data} choice={choice} onChoose={onChoose} />;
    if (tab === 'chart') return chart();
    if (tab === 'stats') {
        return data.rows.length ? (
            <ColumnStatsTable columns={data.columns} types={data.types} rows={data.rows} onPick={filter?.only} />
        ) : (
            <Screen.State variant="empty" title={t('workspace.sql.no-stats.title')}>
                {t('workspace.sql.no-rows.body')}
            </Screen.State>
        );
    }
    if (tab === 'both') {
        return (
            <div className={styles.pair}>
                {table()}
                {chart()}
            </div>
        );
    }
    return table();
};

export interface ResultPaneProps {
    runs: SqlRuns;
    isBeside: boolean;
    onBeside: (aIsBeside: boolean) => void;
    onTimeFormat: () => void;
    /** Absent when the picked result reads no table of this server. */
    onOpenIn?: () => void;
    hint: Omit<ErrorHintProps, 'result'>;
}

export const ResultPane = ({ runs, isBeside, onBeside, onTimeFormat, onOpenIn, hint }: ResultPaneProps) => {
    const { t } = useTranslation();
    const { results, current, running, failure } = runs;
    const [sTab, setTab] = useState<ResultTab>('table');
    const [sIsRowNumber, setRowNumber] = useState(true);
    const [sChoice, setChoice] = useState<ChartChoice>({});
    const [sIsComparing, setComparing] = useState(false);
    const [sOther, setOther] = useState<string | null>(null);
    const [sIsAskingLive, setAskingLive] = useState(false);
    const filter = useRowFilter();

    // conditions are on column numbers: they stay while the columns do
    const sColumns = current?.data?.columns.join('\n');
    const { clear } = filter;
    useEffect(() => clear(), [sColumns, clear]);

    const sIsBusy = !!running?.at;
    const sIsReady = !sIsBusy && !failure && current?.status === 'done';
    const sCanRead = sIsReady && isRead(current.statement);
    const sOthers = results.filter((aResult) => aResult !== current);
    const sBeside = sIsComparing && !failure && current ? (sOthers.find(({ key }) => key === sOther) ?? sOthers.at(-1)) : undefined;
    const sTabShown = sBeside && (sTab === 'both' || sTab === 'log') ? 'table' : sTab;
    const sIsLive = sIsReady && runs.live === current.key;
    const sNextLimit = current && ROW_LIMITS.find((aLimit) => aLimit > current.limit);

    const download = (aIsWhole: boolean) => {
        if (!current?.data) return;
        if (aIsWhole) {
            const { statement, timeFormat, timeZone } = current;
            sqlOriginDataDownloader(
                sqlCsvDownloadUrl({
                    aUrl: window.location.origin + '/web/api/tql-exec',
                    aSql: statement.text,
                    aTimeFormat: timeFormat,
                    aTimeZone: timeZone,
                    aToken: localStorage.getItem('accessToken'),
                    env: statement.env,
                }),
                DOWNLOADER_EXTENSION.CSV,
            );
            return;
        }
        const sRows = current.data.rows.map((aRow) => aRow.map((aCell) => (aCell !== null && typeof aCell === 'object' ? JSON.stringify(aCell) : aCell)));
        const sUrl = URL.createObjectURL(new Blob([Papa.unparse([current.data.columns, ...sRows])], { type: 'text/csv' }));
        sqlOriginDataDownloader(sUrl, DOWNLOADER_EXTENSION.CSV);
        // the browser has the file once the click is handled
        setTimeout(() => URL.revokeObjectURL(sUrl), 0);
    };

    const view = (aResult: SqlResult, aFilter?: RowFilter) => (
        <ResultView
            result={aResult}
            tab={sTabShown}
            showRowNumber={sIsRowNumber}
            choice={sChoice}
            onChoose={setChoice}
            filter={aFilter && { ...aFilter, only: (aCondition) => (aFilter.only(aCondition), setTab('table')) }}
            onMore={runs.more}
            onShowLog={() => (setComparing(false), setTab('log'))}
            hint={hint}
        />
    );

    const body = () => {
        if (sIsBusy) return <Busy running={running} />;
        if (failure) {
            return (
                <div className={styles.failure} role="alert">
                    <h3>
                        <LuCircleX size={16} />
                        {t('workspace.sql.not-run.title')}
                    </h3>
                    <p data-testid="sql-error">{sqlDiagnosticText(failure.reason, t)}</p>
                </div>
            );
        }
        if (!current) {
            return (
                <Screen.State variant="empty" title={t('workspace.sql.empty.title')}>
                    {t('workspace.sql.empty.body')}
                </Screen.State>
            );
        }
        if (sBeside) {
            return (
                <div className={styles.compare}>
                    <section aria-label={t('workspace.sql.picked.aria-label')}>
                        <header>
                            <b>{resultName(current, t)}</b>
                            <span>{current.status === 'done' ? meta(current, t) : ''}</span>
                        </header>
                        {view(current, filter)}
                    </section>
                    <section aria-label={t('workspace.sql.beside.aria-label')}>
                        <header>
                            <Dropdown.Root options={sOthers.map((aOther) => ({ value: aOther.key, label: resultName(aOther, t) }))} value={sBeside.key} onChange={setOther}>
                                <Dropdown.Trigger data-testid="sql-compare-with" />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <span>{sBeside.status === 'done' ? meta(sBeside, t) : ''}</span>
                        </header>
                        {view(sBeside)}
                    </section>
                </div>
            );
        }
        if (sTabShown === 'log') {
            return (
                <ResultLog
                    results={runs.runs}
                    onShow={(aKey) => {
                        runs.pick(aKey);
                        setTab('table');
                    }}
                    {...hint}
                />
            );
        }
        return view(current, filter);
    };

    const icon = (aLabel: string, aIcon: JSX.Element, aProps: Record<string, unknown>) => (
        <Button size="icon" variant="ghost" className={styles.icon} isToolTip toolTipContent={aLabel} aria-label={aLabel} icon={aIcon} {...aProps} />
    );
    const check = (aIsOn: boolean) => (aIsOn ? <Checkmark size={14} /> : null);

    return (
        <section className={styles.result} aria-label={t('workspace.sql.results.aria-label')}>
            <div className={styles.tabs}>
                <div role="tablist" aria-label={t('workspace.sql.tabs.aria-label')}>
                    {TABS.map(({ id, label }) => (
                        <button key={id} type="button" role="tab" aria-selected={sTabShown === id} onClick={() => setTab(id)} data-testid={`sql-tab-${id}`}>
                            {label(t)}
                        </button>
                    ))}
                </div>
                <div className={styles.tools}>
                    {sIsReady ? (
                        <>
                            <span className={styles.meta} data-testid="sql-result-meta">
                                {sIsLive ? (
                                    <>
                                        <LuLoaderCircle size={13} />
                                        {t('workspace.sql.live.label', { seconds: LIVE_SECONDS, time: moment(current.at).format('HH:mm:ss') })}
                                        <button type="button" className={styles.link} onClick={() => runs.setLive(null)} data-testid="sql-live-stop">
                                            {t('app-card.stop.label')}
                                        </button>
                                    </>
                                ) : (
                                    `${meta(current, t)} · ${moment(current.at).format('HH:mm:ss')}`
                                )}
                            </span>
                            {(sTabShown === 'table' || sTabShown === 'both') && current.data
                                ? icon(t('workspace.sql.filter.label'), <LuFilter size={16} />, {
                                      active: filter.open,
                                      'aria-pressed': filter.open,
                                      onClick: filter.toggle,
                                      'data-testid': 'sql-filter',
                                  })
                                : null}
                            {icon(t('workspace.sql.read-again.label'), <LuRefreshCw size={16} className={runs.reading === current.key ? styles.spin : undefined} />, {
                                disabled: !sCanRead || runs.reading === current.key,
                                onClick: () => void runs.read(current, {}, true),
                                'data-testid': 'sql-read-again',
                            })}
                            {icon(t(current.pinned ? 'workspace.sql.unpin.label' : 'workspace.sql.pin.label'), current.pinned ? <LuPinOff size={16} /> : <LuPin size={16} />, {
                                onClick: () => (current.pinned ? runs.unpin(current) : runs.pin(current)),
                                'data-testid': 'sql-pin',
                            })}
                            <Menu.Root>
                                <Menu.Trigger>
                                    {(aIsOpen) =>
                                        icon(t('panel-download.download.label'), <LuDownload size={16} />, {
                                            'aria-haspopup': 'menu',
                                            'aria-expanded': aIsOpen,
                                            disabled: !current.data,
                                            'data-testid': 'sql-download',
                                        })
                                    }
                                </Menu.Trigger>
                                <Menu.Content align="right" keyboard>
                                    <Menu.Item onClick={() => download(false)} data-testid="sql-download-received">
                                        {t('workspace.sql.download-received.label', { rows: rowsText(current.data?.rows.length ?? 0, t) })}
                                    </Menu.Item>
                                    <Menu.Item disabled={!sCanRead} onClick={() => download(true)} data-testid="sql-download-all">
                                        {t('workspace.sql.download-all.label')}
                                    </Menu.Item>
                                </Menu.Content>
                            </Menu.Root>
                        </>
                    ) : null}
                    <Menu.Root>
                        <Menu.Trigger>
                            {(aIsOpen) =>
                                icon(t('panel-header.more.label'), <LuEllipsis size={16} />, { 'aria-haspopup': 'menu', 'aria-expanded': aIsOpen, 'data-testid': 'sql-result-more' })
                            }
                        </Menu.Trigger>
                        <Menu.Content align="right" keyboard className={styles.menu}>
                            <Menu.Item disabled={!sCanRead || !onOpenIn} onClick={onOpenIn} data-testid="sql-open-in">
                                {t('workspace.sql.open-in.label')}
                            </Menu.Item>
                            <Menu.Item
                                disabled={!sCanRead}
                                aria-pressed={sIsLive}
                                rightIcon={check(sIsLive)}
                                onClick={() => (sIsLive ? runs.setLive(null) : setAskingLive(true))}
                                data-testid="sql-live"
                            >
                                {t('workspace.sql.live-every.label', { seconds: LIVE_SECONDS })}
                            </Menu.Item>
                            <Menu.Item
                                aria-pressed={sIsRowNumber}
                                rightIcon={check(sIsRowNumber)}
                                onClick={() => setRowNumber(!sIsRowNumber)}
                                data-testid="sql-row-number"
                            >
                                {t('workspace.sql.row-numbers.label')}
                            </Menu.Item>
                            <Menu.Item aria-pressed={isBeside} rightIcon={check(isBeside)} onClick={() => onBeside(!isBeside)} data-testid="sql-beside">
                                {t('workspace.sql.side-by-side.label')}
                            </Menu.Item>
                            <h4>{t('timezone.format.label')}</h4>
                            {TIME_FORMATS.map(({ value, label, labelKey }) => (
                                <Menu.Item
                                    key={value}
                                    aria-pressed={runs.time.timeFormat === value}
                                    rightIcon={check(runs.time.timeFormat === value)}
                                    onClick={() => runs.changeTime({ ...runs.time, timeFormat: value })}
                                >
                                    {labelKey ? t(labelKey) : label}
                                </Menu.Item>
                            ))}
                            <Menu.Item onClick={onTimeFormat} data-testid="sql-time-format">
                                {t('workspace.sql.other-times.label')}
                            </Menu.Item>
                        </Menu.Content>
                    </Menu.Root>
                </div>
            </div>
            {results.length > 1 && !failure && !sIsBusy ? (
                <div className={styles.strip}>
                    <div role="group" aria-label={t('workspace.sql.pick.aria-label')}>
                        {results.map((aResult) => (
                            <button
                                key={aResult.key}
                                type="button"
                                aria-pressed={aResult === current}
                                onClick={() => runs.pick(aResult.key)}
                                data-testid={`sql-pick-${aResult.pinned ? 'pinned' : 'result'}-${aResult.number}`}
                            >
                                {aResult.status === 'failed' ? <LuCircleX size={13} className={styles.failed} /> : aResult.pinned ? <LuPin size={13} /> : null}
                                {resultName(aResult, t)}
                                <small>{aResult.pinned ? moment(aResult.at).format('HH:mm') : t('workspace.sql.pick-line.label', { line: aResult.statement.beginLine })}</small>
                            </button>
                        ))}
                    </div>
                    <Button
                        variant="secondary"
                        size="sm"
                        className={`${styles.button} ${sBeside ? styles.on : ''}`}
                        icon={<LuColumns2 size={15} />}
                        aria-pressed={!!sBeside}
                        onClick={() => setComparing(!sIsComparing)}
                        data-testid="sql-compare"
                    >
                        {t('workspace.sql.compare.label')}
                    </Button>
                </div>
            ) : null}
            {runs.notice ? (
                <div className={styles.notice} data-testid="sql-notice">
                    {runs.notice === 'empty' ? t('workspace.sql.no-sql.message') : t(`sql-ui.nothing-run.${runs.notice}.message`)}
                </div>
            ) : null}
            {/* directives the splitter rejected: above the body, so a successful result stays visible */}
            {runs.warning && !sIsBusy ? <div className={styles.notice}>{t('sql-ui.env-ignored.label', { reason: runs.warning })}</div> : null}
            <div className={styles.body}>{body()}</div>
            {sCanRead && !sBeside && !current.ended && sTabShown !== 'plan' && sTabShown !== 'log' ? (
                <footer className={styles.footer} data-testid="sql-limit">
                    <span>{t('workspace.sql.first-rows.message', { rows: count(current.data?.rows.length ?? 0) })}</span>
                    {sNextLimit ? (
                        <button
                            type="button"
                            className={styles.link}
                            onClick={() => {
                                runs.setLimit(sNextLimit);
                                void runs.read(current, { limit: sNextLimit, pages: 1 }, true);
                            }}
                            data-testid="sql-next-limit"
                        >
                            {t('workspace.sql.next-limit.label', { rows: count(sNextLimit) })}
                        </button>
                    ) : null}
                </footer>
            ) : null}
            {sIsAskingLive && sIsReady ? (
                <Modal.Root isOpen onClose={() => setAskingLive(false)} className={styles.dialog} data-testid="sql-live-dialog">
                    <Modal.Header>
                        <Modal.Title>{t('workspace.sql.live-every.label', { seconds: LIVE_SECONDS })}</Modal.Title>
                        <Modal.Close />
                    </Modal.Header>
                    <Modal.Body>
                        <div>{t('workspace.sql.live-every.body', { seconds: LIVE_SECONDS })}</div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Modal.Confirm
                            autoFocus
                            onClick={() => {
                                setAskingLive(false);
                                runs.setLive(current.key);
                            }}
                            data-testid="confirm"
                        >
                            {t('app-card.start.label')}
                        </Modal.Confirm>
                        <Modal.Cancel>{t('common.cancel.label')}</Modal.Cancel>
                    </Modal.Footer>
                </Modal.Root>
            ) : null}
        </section>
    );
};
