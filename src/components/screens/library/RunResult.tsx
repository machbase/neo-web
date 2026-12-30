import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuDownload, LuLoaderCircle, LuPlay, LuSquareTerminal } from 'react-icons/lu';
import SqlChart from '@/components/chart';
import { MoreRowsFailed } from '@/components/sql/MoreRowsFailed';
import { sqlDiagnosticText } from '@/components/sql/sqlDiagnostic';
import { ShowVisualization } from '@/components/tql/ShowVisualization';
import { Markdown } from '@/components/worksheet/Markdown';
import { Button, ErrorBoundary, Screen } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { isNumericType } from '@/utils/isNumericType';
import { stringifyJsonSafely } from '@/utils/safeJson';
import { DataGrid } from '../catalog/DataGrid';
import { formatCount } from '../history/historyModel';
import { MARKDOWN_CSS } from './DocumentPreview';
import type { ExportSource } from './SaveResultModal';
import { Segment } from './Segment';
import { tableOfCsv, type TableData, type TqlOutput } from './tqlOutput';
import type { DocRun, SqlPart } from './useDocRuns';
import library from './Library.module.scss';
import styles from './DocumentEditor.module.scss';

/** The server's names of the types, as a table's columns are declared. */
const TYPE_NAMES: Readonly<Record<string, string>> = { string: 'VARCHAR', int16: 'SHORT', int32: 'INTEGER', int64: 'LONG', uint16: 'USHORT', uint32: 'UINTEGER', uint64: 'ULONG', time: 'DATETIME' };
const typeName = (aType: string | undefined) => (aType ? (TYPE_NAMES[aType.toLowerCase()] ?? aType.toUpperCase()) : '');

export const ResultTable = ({ table, onEndReached }: { table: TableData; onEndReached?: () => void }) => {
    const { t } = useTranslation();
    return (
        <DataGrid
            columns={table.columns}
            types={table.types}
            rows={table.rows}
            schema={table.columns.map((name, i) => ({ name, type: typeName(table.types[i]) }))}
            empty={t('workspace.library.run.no-rows.message')}
            onEndReached={onEndReached}
            isCopyable
        />
    );
};

const Running = ({ run }: { run: DocRun }) => {
    const { t } = useTranslation();
    const [sNow, setNow] = useState(Date.now);
    useEffect(() => {
        const sTimer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(sTimer);
    }, []);
    const { since = sNow, step } = run;
    const sParts = [t('workspace.library.run.running.title', { seconds: Math.max(0, Math.floor((sNow - since) / 1000)) })];
    if (step && step.of > 1) sParts.push(t('workspace.library.run.running-step.label', { at: step.at, of: step.of }));
    return (
        <Screen.State variant="empty" icon={<LuLoaderCircle size={22} className={styles.spin} />} title={sParts.join(' · ')}>
            {t('workspace.library.run.running.body')}
        </Screen.State>
    );
};

const TextOutput = ({ text }: { text: string }) => {
    const { t } = useTranslation();
    if (!text.trim()) return <Screen.State variant="empty" title={t('workspace.library.run.no-output.title')} />;
    let sShown = text;
    try {
        const sValue = JSON.parse(text);
        if (typeof sValue === 'object') sShown = stringifyJsonSafely(sValue, 4) ?? text;
    } catch {
        // no JSON: as it came
    }
    return <pre className={styles.text}>{sShown}</pre>;
};

const Output = ({ output }: { output: Exclude<TqlOutput, { kind: 'table' | 'csv' | 'failed' }> }) => {
    const sIsActive = useActiveTabKind() === 'library';
    if (output.kind === 'visual') return <ShowVisualization pData={output.data} pLoopMode={false} />;
    if (output.kind === 'text') return <TextOutput text={output.data} />;
    return (
        <div className={styles.page}>
            <Markdown pIdx={1} pType={output.kind === 'markdown' ? 'mrk' : undefined} pContents={output.data} pExtraCss={MARKDOWN_CSS} isActiveTab={sIsActive} />
        </div>
    );
};

const canChart = (aPart: SqlPart | undefined) => !!aPart?.table.rows.length && aPart.table.types.some(isNumericType);

export interface RunResultProps {
    run: DocRun | undefined;
    /** The key that runs it, for who has not yet. */
    hint: string;
    /** The times are set another way since: the result is still as it was run. */
    isTimeChanged?: boolean;
    onPick: (aPart: number) => void;
    onHead: (aIsHeaded: boolean) => void;
    onMore: () => void;
    onExport: (aSource: Omit<ExportSource, 'name'>) => void;
}

/** What a run answered, under the editor (#1610): a table or a chart of each statement, or what a script made. */
export const RunResult = ({ run, hint, isTimeChanged, onPick, onHead, onMore, onExport }: RunResultProps) => {
    const { t } = useTranslation();
    const [sIsChart, setIsChart] = useState(false);
    const sPart = run?.parts[run.picked];
    const sOutput = run?.output;
    const sTable = sPart && !sPart.failure && !sPart.isMessage ? sPart.table : sOutput?.kind === 'table' ? sOutput.table : sOutput?.kind === 'csv' ? tableOfCsv(sOutput.rows, sOutput.isHeaded) : undefined;
    const sHasChart = canChart(sPart);
    const sShowsChart = sIsChart && sHasChart;
    const sFailure = run?.failure ?? sPart?.failure ?? (sOutput?.kind === 'failed' ? sOutput.reason : undefined);

    const failed = (aTitle: string, aBody: string) => (
        <Screen.State variant="error" title={aTitle}>
            <span className={styles.reason}>{aBody}</span>
        </Screen.State>
    );
    const body = () => {
        if (!run || (!run.since && !sPart && !sOutput && !sFailure && !run.isStopped && !run.isTooLarge))
            return (
                <Screen.State variant="empty" icon={<LuSquareTerminal size={22} />} title={t('workspace.library.run.idle.title')}>
                    {t('workspace.library.run.idle.body', { key: hint })}
                </Screen.State>
            );
        // what was there stays until there is a statement to take its place
        if (run.since && (run.step || (!sPart && !sOutput))) return <Running run={run} />;
        if (run.isTooLarge) return failed(t('workspace.library.run.too-large.title'), t('workspace.library.run.too-large.body'));
        if (run.isStopped) return <Screen.State variant="empty" icon={<LuPlay size={22} />} title={t('workspace.library.run.stopped.title')}>{t('workspace.library.run.stopped.body')}</Screen.State>;
        if (sFailure) return failed(t('workspace.library.run.failed.title'), sqlDiagnosticText(sFailure, t));
        if (sPart?.isMessage) return <TextOutput text={String(sPart.table.rows[0]?.[0] ?? '')} />;
        if (sShowsChart) return <SqlChart run={sPart?.chart} isRunning={false} isShown />;
        if (sTable) return <ResultTable key={run.picked} table={sTable} onEndReached={sPart && !sPart.isEnd ? onMore : undefined} />;
        return sOutput && sOutput.kind !== 'table' && sOutput.kind !== 'csv' && sOutput.kind !== 'failed' ? <Output output={sOutput} /> : null;
    };

    const sIsDone = !!run && !run.since && !run.isStopped && !run.isTooLarge;
    const sCount = sTable?.rows.length ?? 0;
    const sMeta = sIsDone
        ? [
              sTable && !sShowsChart
                  ? sPart && !sPart.isEnd
                      ? t('workspace.library.run.first-rows.label', { countText: formatCount(sCount) })
                      : t('sql-ui.rows.label', { count: sCount, replace: { count: formatCount(sCount) } })
                  : '',
              sPart?.elapsed ?? run.elapsed,
          ].filter(Boolean)
        : [];
    return (
        <section className={styles.result} aria-label={t('workspace.library.run.result.label')} data-testid="library-result">
            <div className={styles.resultHead}>
                {run && run.parts.length > 1 ? (
                    <Segment
                        className={styles.parts}
                        label={t('workspace.library.run.parts.aria-label')}
                        value={String(run.picked)}
                        options={run.parts.map((aPart, i) => [
                            String(i),
                            t(aPart.failure ? 'workspace.library.run.part-failed.label' : 'workspace.library.run.part.label', { number: i + 1 }),
                        ])}
                        onChange={(aPart) => onPick(Number(aPart))}
                        testId="library-part"
                    />
                ) : (
                    <h3>{t('workspace.library.run.result.label')}</h3>
                )}
                {sIsDone && sHasChart ? (
                    <Segment
                        label={t('workspace.library.mode.aria-label')}
                        value={sShowsChart ? 'chart' : 'table'}
                        options={[
                            ['table', t('workspace.library.view.table.label')],
                            ['chart', t('workspace.library.view.chart.label')],
                        ]}
                        onChange={(aView) => setIsChart(aView === 'chart')}
                        testId="library-result"
                    />
                ) : null}
                {sIsDone && sOutput?.kind === 'csv' && sOutput.rows.length ? (
                    <label className={styles.check}>
                        <input type="checkbox" checked={sOutput.isHeaded} onChange={(aEvent) => onHead(aEvent.target.checked)} data-testid="library-csv-names" />
                        {t('workspace.library.run.names.label')}
                    </label>
                ) : null}
                <span className={styles.meta}>{sMeta.join(' · ')}</span>
                {sIsDone && sTable?.columns.length ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        className={`${library.action} ${library.outlined}`}
                        icon={<LuDownload size={15} />}
                        onClick={() => onExport({ table: sTable, statement: sPart?.statement, time: sPart?.time })}
                        data-testid="library-save-result"
                    >
                        {t('workspace.library.export.title')}
                    </Button>
                ) : null}
            </div>
            {run?.notice ? <p className={styles.notice} role="status">{t(`sql-ui.nothing-run.${run.notice}.message`)}</p> : null}
            {run?.ignored ? <p className={styles.notice}>{t('sql-ui.env-ignored.label', { reason: run.ignored })}</p> : null}
            {sIsDone && isTimeChanged ? <p className={styles.notice} role="status">{t('workspace.library.time.changed.message')}</p> : null}
            {sIsDone && !isTimeChanged && run.isTimeUnused ? <p className={styles.notice}>{t('workspace.library.time.unused.message')}</p> : null}
            <div className={styles.well}>
                {/* a result that cannot be drawn does not take the editor with it */}
                <ErrorBoundary name="library-result" variant="region" resetKeys={[sPart, sOutput, sShowsChart]}>
                    {body()}
                </ErrorBoundary>
            </div>
            {sIsDone && sPart?.isMoreFailed && !sShowsChart ? <MoreRowsFailed onRetry={onMore} /> : null}
        </section>
    );
};
