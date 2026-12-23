import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChartLine, LuCheck, LuChevronDown, LuLoaderCircle, LuRefreshCw } from 'react-icons/lu';
import { Button, Menu, Screen } from '@/design-system/components';
import { useThemeVersion } from '@/design-system/theme';
import { resolveOutputOptions } from '@/utils/sqlFormatter';
import { EChart } from './EChart';
import {
    CHART_ROWS,
    chartColumns,
    chartData,
    firstSettings,
    pickSplit,
    pickX,
    splitChoices,
    toggleY,
    yChoices,
    zoneName,
    type ChartColumn,
    type ChartRun,
    type ChartSettings,
    type ChartShape,
} from './sqlChart';
import { sqlChartOption } from './sqlChartOption';
import { useChartRows, type ChartRows } from './useChartRows';
import styles from './index.module.scss';

export type { ChartRun } from './sqlChart';

const SHAPES: readonly ChartShape[] = ['line', 'bar', 'dot'];
const count = (aNumber: number) => aNumber.toLocaleString('en-US');

interface PickProps {
    id: string;
    label: string;
    value: string;
    children: ReactNode;
}

/** A name, and a button with what is picked for it that opens the choices. */
const Pick = ({ id, label, value, children }: PickProps) => (
    <span className={styles.pick}>
        <span aria-hidden="true">{label}</span>
        <Menu.Root className={styles.menuRoot}>
            <Menu.Trigger className={styles.trigger}>
                {(aIsOpen) => (
                    <button type="button" aria-haspopup="menu" aria-expanded={aIsOpen} aria-label={`${label} ${value}`} title={value} data-testid={`sql-chart-${id}`}>
                        <span>{value}</span>
                        <LuChevronDown size={14} aria-hidden="true" />
                    </button>
                )}
            </Menu.Trigger>
            <Menu.Content keyboard className={styles.menu} data-testid={`sql-chart-${id}-menu`}>
                <h4>{label}</h4>
                {children}
            </Menu.Content>
        </Menu.Root>
    </span>
);

interface ControlsProps {
    columns: readonly ChartColumn[];
    settings: ChartSettings;
    onChange: (aSettings: ChartSettings) => void;
    note: ReactNode;
}

const Controls = ({ columns, settings, onChange, note }: ControlsProps) => {
    const { t } = useTranslation();
    const { x, ys, split, shape } = settings;
    const sKinds = { time: t('sql-chart.kind-time.label'), number: t('sql-chart.kind-number.label'), text: t('sql-chart.kind-text.label') };
    const sShapes = { line: t('sql-chart.line.label'), bar: t('sql-chart.bar.label'), dot: t('sql-chart.dot.label') };
    const sSplits = splitChoices(columns, x);
    const sNone = t('sql-chart.no-split.label');
    const choice = (aKey: number | null, aName: string, aIsPicked: boolean, onPick: () => void) => (
        <Menu.Item
            key={aKey}
            aria-current={aIsPicked || undefined}
            title={aName}
            onClick={onPick}
            rightIcon={
                <span className={styles.kind}>
                    {aKey === null ? null : sKinds[columns[aKey].kind]}
                    {aIsPicked ? <LuCheck /> : null}
                </span>
            }
        >
            {aName}
        </Menu.Item>
    );
    return (
        <div className={styles.controls}>
            <Pick id="x" label={t('sql-chart.x-axis.label')} value={columns[x].name}>
                {columns.map(({ name }, i) => choice(i, name, i === x, () => onChange(pickX(settings, columns, i))))}
            </Pick>
            <Pick id="y" label={t('sql-chart.y-axis.label')} value={ys.map((i) => columns[i].name).join(', ')}>
                {yChoices(columns, settings).map((i) => {
                    const isPicked = ys.includes(i);
                    return (
                        <button
                            key={i}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={isPicked}
                            aria-disabled={isPicked && ys.length === 1}
                            title={columns[i].name}
                            className={styles.check}
                            onClick={() => onChange(toggleY(settings, i))}
                        >
                            <i aria-hidden="true">{isPicked ? <LuCheck size={12} /> : null}</i>
                            <span>{columns[i].name}</span>
                            <small>{sKinds.number}</small>
                        </button>
                    );
                })}
            </Pick>
            {sSplits.length ? (
                <Pick id="split" label={t('sql-chart.split.label')} value={split === null ? sNone : columns[split].name}>
                    {choice(null, sNone, split === null, () => onChange(pickSplit(settings, null)))}
                    {sSplits.map((i) => choice(i, columns[i].name, i === split, () => onChange(pickSplit(settings, i))))}
                </Pick>
            ) : null}
            <div className={styles.shapes} role="group" aria-label={t('sql-chart.shape.aria-label')}>
                {SHAPES.map((aShape) => (
                    <button key={aShape} type="button" aria-pressed={aShape === shape} onClick={() => onChange({ ...settings, shape: aShape })} data-testid={`sql-chart-${aShape}`}>
                        {sShapes[aShape]}
                    </button>
                ))}
            </div>
            {note}
        </div>
    );
};

interface PlotProps {
    rows: ChartRun['rows'];
    columns: readonly ChartColumn[];
    settings: ChartSettings;
    note: ReactNode;
}

const Plot = ({ rows, columns, settings, note }: PlotProps) => {
    const { t, i18n } = useTranslation();
    const sTheme = useThemeVersion();
    const sBox = useRef<HTMLDivElement>(null);
    const [sWidth, setWidth] = useState(0);
    // by its key, kept with what it was hidden from: another axis or split starts with every series drawn
    const data = useMemo(() => chartData(rows, columns, settings), [rows, columns, settings]);
    const sFrom = `${settings.x}|${settings.ys}|${settings.split}`;
    const [sHidden, setHidden] = useState<{ from: string; keys: readonly string[] }>({ from: '', keys: [] });
    const sOff = sHidden.from === sFrom ? sHidden.keys : [];
    const toggle = (aKey: string) => {
        const keys = sOff.includes(aKey) ? sOff.filter((aOne) => aOne !== aKey) : [...sOff, aKey];
        if (keys.length < data.series.length) setHidden({ from: sFrom, keys });
    };

    useEffect(() => {
        const sElement = sBox.current;
        if (!sElement || typeof ResizeObserver === 'undefined') return;
        const sObserver = new ResizeObserver(() => setWidth(sElement.clientWidth));
        sObserver.observe(sElement);
        return () => sObserver.disconnect();
    }, []);

    const option = useMemo(
        () => sqlChartOption({ ...data, series: data.series.filter(({ key }) => !sOff.includes(key)) }, settings.shape, sWidth),
        // the words and the colours are read while it is made
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [data, sHidden, sFrom, settings.shape, sWidth, sTheme, i18n.language]
    );
    const hasLegend = data.total > 1 || settings.split !== null;
    return (
        <>
            <div className={styles.legendRow}>
                {hasLegend ? (
                    <div className={styles.legend} role="group" aria-label={t('sql-chart.legend.aria-label')} data-shape={settings.shape}>
                        {data.series.map(({ key, name, color }) => (
                            <button key={key} type="button" aria-pressed={!sOff.includes(key)} title={name} onClick={() => toggle(key)}>
                                <i style={{ background: color }} aria-hidden="true" />
                                <span>{name}</span>
                            </button>
                        ))}
                        {data.total > data.series.length ? <small>{t('sql-chart.series.label', { shown: data.series.length, total: count(data.total) })}</small> : null}
                    </div>
                ) : null}
                {note}
            </div>
            <div ref={sBox} className={styles.plot} role="img" aria-label={t('sql-chart.plot.aria-label', { name: settings.ys.map((i) => columns[i].name).join(', ') })}>
                <EChart option={option} notMerge style={{ width: '100%', height: '100%' }} data-testid="sql-chart-plot" />
            </div>
        </>
    );
};

const Busy = () => {
    const { t } = useTranslation();
    return (
        <div className={styles.busy} role="status">
            <LuLoaderCircle size={16} aria-hidden="true" />
            {t('sql-chart.loading.message')}
        </div>
    );
};

/** A result there is something to draw from. */
const Drawing = ({ run, columns, settings, onChange, answer, onRetry }: Omit<ControlsProps, 'note'> & { run: ChartRun; answer: ChartRows; onRetry: () => void }) => {
    const { t } = useTranslation();
    const sRows = answer.status === 'ready' ? answer.rows : undefined;
    const isCut = !!sRows && sRows.length > CHART_ROWS;
    const sZone = useMemo(
        () => (sRows && columns.some(({ kind }) => kind === 'time') ? zoneName(resolveOutputOptions(run.statement.env, '', run.timeZone).tz, columns, sRows) : ''),
        [sRows, columns, run]
    );
    // on the first line, or on the legend's when the first has no room for it
    const note = (aPlace: string) =>
        sRows?.length ? (
            <span className={`${styles.note} ${aPlace} ${isCut ? styles.noteLong : ''}`}>
                {[isCut ? t('sql-chart.cut.label', { rows: count(CHART_ROWS) }) : t('sql-chart.rows.label', { count: sRows.length, rows: count(sRows.length) }), sZone]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
        ) : null;
    return (
        <>
            <Controls columns={columns} settings={settings} onChange={onChange} note={note(styles.noteTop)} />
            {answer.status === 'loading' ? (
                <Busy />
            ) : answer.status === 'failed' ? (
                <Screen.State
                    variant="error"
                    title={t('sql-chart.load.error')}
                    actions={
                        <Button variant="secondary" size="sm" className={styles.retry} icon={<LuRefreshCw size={14} />} onClick={onRetry} data-testid="sql-chart-retry">
                            {t('error-card.retry.label')}
                        </Button>
                    }
                >
                    {answer.reason ?? t('workspace.no-response.error')}
                </Screen.State>
            ) : answer.rows.length ? (
                <Plot rows={answer.rows} columns={columns} settings={settings} note={note(styles.noteLow)} />
            ) : (
                <Nothing title={t('sql-chart.no-rows.title')}>{t('sql-chart.no-rows.body')}</Nothing>
            )}
        </>
    );
};

const Nothing = ({ title, children }: { title: string; children: ReactNode }) => (
    <Screen.State variant="empty" icon={<LuChartLine size={22} />} title={title}>
        {children}
    </Screen.State>
);

export interface SqlChartProps {
    /** The run in the RESULT tab; none before the first one, or after one that failed. */
    run?: ChartRun;
    isRunning: boolean;
    isShown: boolean;
}

/** The SQL editor's CHART tab (#1610). It asks for the run's rows itself: the RESULT tab holds only the pages scrolled to. */
const SqlChart = ({ run, isRunning, isShown }: SqlChartProps) => {
    const { t } = useTranslation();
    const sColumns = useMemo(() => (run ? chartColumns(run) : []), [run]);
    const hasNumber = sColumns.some(({ kind }) => kind === 'number');
    // without a number or a row there is nothing to ask for; the message an INSERT answers is one such, and asking would run it again
    const canDraw = !!run?.rows.length && hasNumber;
    const { rows, retry } = useChartRows(canDraw ? run : undefined, isShown);

    // what was picked stays while the columns are the same
    const sShape = JSON.stringify(sColumns);
    const [sPicked, setPicked] = useState<{ columns: string; settings: ChartSettings }>();
    const settings = useMemo(
        () => (sPicked?.columns === sShape ? sPicked.settings : canDraw ? firstSettings(sColumns, run.rows) : undefined),
        [sPicked, sShape, canDraw, sColumns, run]
    );

    if (!isShown) return null;
    return (
        <div className={styles.chart} data-testid="sql-chart">
            {isRunning ? (
                <Busy />
            ) : !run ? (
                <Nothing title={t('sql-chart.idle.title')}>{t('sql-chart.idle.body')}</Nothing>
            ) : !hasNumber ? (
                <Nothing title={t('sql-chart.no-number.title')}>{t('sql-chart.no-number.body')}</Nothing>
            ) : !settings ? (
                <Nothing title={t('sql-chart.no-rows.title')}>{t('sql-chart.no-rows.body')}</Nothing>
            ) : (
                <Drawing run={run} columns={sColumns} settings={settings} onChange={(aNext) => setPicked({ columns: sShape, settings: aNext })} answer={rows} onRetry={retry} />
            )}
        </div>
    );
};

export default SqlChart;
