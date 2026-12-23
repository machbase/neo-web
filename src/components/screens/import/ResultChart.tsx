import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { EChart } from '@/components/chart/EChart';
import { resolveDataViewerChartPalette } from '@/components/dataViewer/chartPalette';
import { cellTime, isTimeType } from '@/components/screens/shared/cellTime';
import { cellText, isEmptyCell } from '@/components/screens/shared/rowFilter';
import { Dropdown, Screen } from '@/design-system/components';
import { isNumericType } from '@/design-system/components/Table/CommonTable';
import { resolveEchartsColor, useThemeVersion } from '@/design-system/theme';
import { count } from './text';
import styles from './ResultChart.module.scss';

interface ChartRows {
    columns: string[];
    types: string[];
    rows: unknown[][];
}

export type ChartKind = 'line' | 'bar' | 'dot';
/** The user's own choice, by column name: another result with the same columns is drawn the same way. */
export interface ChartChoice {
    x?: string;
    y?: string;
    kind?: ChartKind;
}

const MAX_BARS = 24;
const MAX_SERIES = 4;
/** Bars over time stay wide enough to see. */
const MAX_TIME_BARS = 60;
const KINDS: readonly { value: ChartKind; label: (t: TFunction) => string }[] = [
    { value: 'line', label: (t) => t('chart-type-choice.Line.label') },
    { value: 'bar', label: (t) => t('chart-type-choice.Bar.label') },
    { value: 'dot', label: (t) => t('workspace.sql.chart-dot.label') },
];
const COLORS = [
    ['var(--neo-accent-text, #4199ff)', '#4199ff'],
    ['var(--neo-success-text, #9df486)', '#4caf50'],
    ['var(--neo-warning-text, #ff9800)', '#ff9800'],
    ['var(--neo-error-text, #fa6464)', '#fa6464'],
] as const;

const number = (aCell: unknown) => (isEmptyCell(aCell) || typeof aCell === 'object' ? NaN : Number(aCell));
const shortNumber = (aValue: number) => (Number.isInteger(aValue) ? count(aValue) : aValue.toFixed(2));

/** Rows as lines over time: one for each value of the first text column, in time order. */
export const timeSeries = (aData: ChartRows, aX: number, aY: number) => {
    const sNameAt = aData.types.findIndex((aType, i) => i !== aX && !isTimeType(aType) && !isNumericType(aType));
    const sSeries = new Map<string, [number, number][]>();
    for (const aRow of aData.rows) {
        const sTime = cellTime(aRow[aX]);
        const sValue = number(aRow[aY]);
        if (sTime === undefined || !Number.isFinite(sValue)) continue;
        const sName = sNameAt < 0 ? aData.columns[aY] : cellText(aRow[sNameAt]);
        if (!sSeries.has(sName)) sSeries.set(sName, []);
        sSeries.get(sName)!.push([sTime, sValue]);
    }
    return [...sSeries].map(([name, points]) => ({ name, points: points.sort((a, b) => a[0] - b[0]) }));
};

const Bars = ({ data, x, y }: { data: ChartRows; x: number; y: number }) => {
    const { t } = useTranslation();
    const sRows = data.rows.slice(0, MAX_BARS);
    const sMost = Math.max(...sRows.map((aRow) => Math.abs(number(aRow[y])) || 0), 1e-9);
    return (
        <div className={styles.bars}>
            <h4>
                {data.columns[y]}
                <small>
                    {t('workspace.sql.chart-by.label', { column: data.columns[x] })}
                    {data.rows.length > MAX_BARS ? ` · ${t('workspace.sql.chart-first-rows.label', { shown: MAX_BARS, all: count(data.rows.length) })}` : ''}
                </small>
            </h4>
            {sRows.map((aRow, i) => {
                const sValue = number(aRow[y]);
                const sName = cellText(aRow[x]);
                return (
                    <div key={i}>
                        <span title={sName}>{sName || '–'}</span>
                        <i>{Number.isFinite(sValue) ? <u style={{ width: `${(Math.abs(sValue) / sMost) * 100}%` }} /> : null}</i>
                        <b>{Number.isFinite(sValue) ? shortNumber(sValue) : '–'}</b>
                    </div>
                );
            })}
        </div>
    );
};

const TimeChart = ({ data, x, y, kind }: { data: ChartRows; x: number; y: number; kind: ChartKind }) => {
    const { t } = useTranslation();
    const themeVersion = useThemeVersion();
    const { option, shown, all } = useMemo(() => {
        const sAll = timeSeries(data, x, y);
        const sShown = sAll.slice(0, MAX_SERIES);
        const sColors = resolveDataViewerChartPalette();
        const sAxis = {
            axisLine: { lineStyle: { color: sColors.axisLine } },
            axisTick: { show: false },
            axisLabel: { color: sColors.axisLabelMuted, fontSize: 11, hideOverlap: true },
            splitLine: { lineStyle: { color: sColors.axisLine } },
        };
        return {
            shown: sShown.length,
            all: sAll.length,
            option: {
                // a cell's time is read as the clock it shows, so the axis must not move it to this browser's zone
                useUTC: true,
                animation: false,
                color: COLORS.map(([aColor, aFallback]) => resolveEchartsColor(aColor, aFallback)),
                grid: { left: 12, right: 16, top: sShown.length > 1 ? 32 : 12, bottom: 8, containLabel: true },
                legend: {
                    show: sShown.length > 1,
                    type: 'scroll',
                    top: 0,
                    left: 8,
                    icon: 'roundRect',
                    itemWidth: 12,
                    itemHeight: 3,
                    textStyle: { color: sColors.legendText, fontSize: 12 },
                },
                tooltip: {
                    trigger: 'axis',
                    confine: true,
                    backgroundColor: sColors.tooltipBackground,
                    borderColor: sColors.tooltipBorder,
                    textStyle: { color: sColors.tooltipText, fontSize: 12 },
                },
                xAxis: { type: 'time', ...sAxis, splitLine: { show: false } },
                yAxis: { type: 'value', scale: kind !== 'bar', ...sAxis, axisLine: { show: false } },
                series: sShown.map(({ name, points }) => ({
                    name,
                    type: kind === 'dot' ? 'scatter' : kind,
                    data: kind === 'bar' ? points.slice(-MAX_TIME_BARS) : points,
                    ...(kind === 'line'
                        ? { showSymbol: points.length === 1, lineStyle: { width: 1.5 } }
                        : kind === 'dot'
                          ? { symbolSize: 4 }
                          : { barMaxWidth: 14 }),
                })),
            },
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, x, y, kind, themeVersion]);
    return (
        <div className={styles.timeChart}>
            <h4>
                {data.columns[y]}
                {all > shown ? <small>{t('workspace.sql.chart-first-names.label', { shown, all: count(all) })}</small> : null}
            </h4>
            <EChart option={option} notMerge style={{ flex: 1, minHeight: 150 }} data-testid="sql-result-chart" />
        </div>
    );
};

export interface ResultChartProps {
    data: ChartRows;
    choice: ChartChoice;
    onChoose: (aChoice: ChartChoice) => void;
}

/** The received rows as a chart: over time, or a bar for each row when the X axis is not a time. */
export const ResultChart = ({ data, choice, onChoose }: ResultChartProps) => {
    const { t } = useTranslation();
    const { columns, types, rows } = data;
    const sNumbers = columns.map((_, i) => i).filter((i) => isNumericType(types[i]));
    if (!sNumbers.length) {
        return (
            <Screen.State variant="empty" title={t('workspace.sql.chart-no-number.title')}>
                {t('workspace.sql.chart-no-number.body')}
            </Screen.State>
        );
    }
    if (!rows.length) {
        return (
            <Screen.State variant="empty" title={t('workspace.sql.chart-empty.title')}>
                {t('workspace.sql.no-rows.body')}
            </Screen.State>
        );
    }
    const sTimeAt = types.findIndex(isTimeType);
    const sChosenX = columns.indexOf(choice.x ?? '');
    const x = sChosenX >= 0 ? sChosenX : Math.max(sTimeAt, 0);
    const sChosenY = columns.indexOf(choice.y ?? '');
    const y = sNumbers.includes(sChosenY) ? sChosenY : (sNumbers.find((i) => i !== x) ?? sNumbers[0]);
    // a time written without its date (`15:04:05`) has no place on a time axis
    const sIsTime = isTimeType(types[x]) && rows.some((aRow) => cellTime(aRow[x]) !== undefined);
    const kind = sIsTime ? (choice.kind ?? 'line') : 'bar';
    const axis = (aLabel: string, aIndexes: number[], aValue: number, aField: 'x' | 'y') => (
        <label>
            {aLabel}
            <Dropdown.Root
                options={aIndexes.map((i) => ({ value: columns[i], label: columns[i] }))}
                value={columns[aValue]}
                onChange={(aName) => onChoose({ ...choice, [aField]: aName })}
            >
                <Dropdown.Trigger data-testid={`sql-chart-${aField}`} />
                <Dropdown.Menu>
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
        </label>
    );
    return (
        <div className={styles.chart}>
            <div className={styles.axes}>
                {axis(
                    t('tag-editor.x-axis.label'),
                    columns.map((_, i) => i),
                    x,
                    'x',
                )}
                {axis(t('workspace.sql.chart-y-axis.label'), sNumbers, y, 'y')}
                <div className={styles.segment} role="group" aria-label={t('create-chart.type.label')}>
                    {KINDS.map(({ value, label }) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={kind === value}
                            disabled={!sIsTime && value !== 'bar'}
                            title={!sIsTime && value !== 'bar' ? t('workspace.sql.chart-time-only.tooltip') : undefined}
                            onClick={() => onChoose({ ...choice, kind: value })}
                            data-testid={`sql-chart-${value}`}
                        >
                            {label(t)}
                        </button>
                    ))}
                </div>
            </div>
            {sIsTime ? <TimeChart data={data} x={x} y={y} kind={kind} /> : <Bars data={data} x={x} y={y} />}
        </div>
    );
};
