import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { EChart } from '@/components/chart/EChart';
import { formatValue } from '@/components/screens/catalog/catalogModel';
import { BARE_TOOLTIP, chartInk, TAG_COLORS, timeTicks, tipBox } from '@/components/screens/catalog/seriesOption';
import { cellTime, isTimeType } from '@/components/screens/shared/cellTime';
import { cellText, isEmptyCell } from '@/components/screens/shared/rowFilter';
import { Screen } from '@/design-system/components';
import { isNumericType } from '@/design-system/components/Table/CommonTable';
import { resolveEchartsColor, useThemeVersion } from '@/design-system/theme';
import { Pick, Segments } from './parts';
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
const number = (aCell: unknown) => (isEmptyCell(aCell) || typeof aCell === 'object' ? NaN : Number(aCell));
/** The value as it came, only its thousands apart. */
const wholeNumber = (aValue: number) => aValue.toLocaleString('en-US', { maximumSignificantDigits: 15 });
/** The clock a time on the axis shows: it holds it as if it were UTC (cellTime). */
const clockOf = (aTime: number) =>
    new Date(aTime)
        .toISOString()
        .replace('T', ' ')
        .replace(/(\.000)?Z$/, '');

/** Rows as lines over time: one for each value of the first text column, in time order. */
export const timeSeries = (aData: ChartRows, aX: number, aY: number) => {
    const sNameAt = aData.types.findIndex((aType, i) => i !== aX && !isTimeType(aType) && !isNumericType(aType));
    const sSeries = new Map<string, [number, number][]>();
    for (const aRow of aData.rows) {
        const sTime = cellTime(aRow[aX]);
        const sValue = number(aRow[aY]);
        if (sTime === undefined || !Number.isFinite(sValue)) continue;
        const sName = sNameAt < 0 ? aData.columns[aY] : cellText(aRow[sNameAt]) || '–';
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
                        <b>{Number.isFinite(sValue) ? formatValue(sValue) : '–'}</b>
                    </div>
                );
            })}
        </div>
    );
};

const TimeChart = ({ data, x, y, kind }: { data: ChartRows; x: number; y: number; kind: ChartKind }) => {
    const { t } = useTranslation();
    const themeVersion = useThemeVersion();
    const [sShown, sAll] = useMemo(() => {
        const sSeries = timeSeries(data, x, y);
        return [sSeries.slice(0, MAX_SERIES), sSeries.length];
    }, [data, x, y]);
    const option = useMemo(() => {
        const { text, pointer, well, axis, grid } = chartInk();
        const sColors = TAG_COLORS.map((aColor) => resolveEchartsColor(aColor, '#6f93ff'));
        const sIsMany = sShown.length > 1;
        const sAxis = {
            axisLine: { lineStyle: { color: axis } },
            axisTick: { show: false },
            axisLabel: { color: text, fontSize: 11, hideOverlap: true },
            splitLine: { lineStyle: { color: grid } },
        };
        return {
            // a cell's time is read as the clock it shows, so the axis must not move it to this browser's zone
            useUTC: true,
            animation: false,
            color: sColors,
            grid: { left: 12, right: 32, top: sIsMany ? 32 : 12, bottom: 0, containLabel: true },
            legend: {
                show: sIsMany,
                type: 'scroll',
                top: 0,
                left: 8,
                icon: 'roundRect',
                itemWidth: 12,
                itemHeight: 3,
                // the ring round a line's dots is not its mark's
                itemStyle: { borderWidth: 0 },
                inactiveBorderWidth: 0,
                inactiveColor: resolveEchartsColor('var(--neo-text-disabled, #818181)', '#818181'),
                textStyle: { color: resolveEchartsColor('var(--neo-text-primary, #f1f1f1)', '#f1f1f1'), fontSize: 12 },
            },
            tooltip: {
                trigger: 'axis',
                confine: true,
                ...BARE_TOOLTIP,
                // under the points
                axisPointer: { type: 'line', z: 3, lineStyle: { color: pointer, type: 'solid', opacity: 1 } },
                formatter: (aParams: { seriesName: string; color: string; value: [number, number] }[]) =>
                    tipBox(
                        clockOf(aParams[0].value[0]),
                        aParams.map(({ seriesName, color, value }) => ({ color, value: wholeNumber(value[1]), name: seriesName })),
                    ),
            },
            xAxis: {
                type: 'time',
                ...sAxis,
                // at the bottom, with values under 0 too
                axisLine: { ...sAxis.axisLine, onZero: false },
                axisTick: { length: 4, lineStyle: { color: axis } },
                axisLabel: { ...sAxis.axisLabel, formatter: timeTicks() },
                splitLine: { show: false },
            },
            yAxis: { type: 'value', scale: kind !== 'bar', ...sAxis, axisLine: { show: false } },
            series: [
                ...sShown.map(({ name, points }, i) => ({
                    name,
                    type: kind === 'dot' ? 'scatter' : kind,
                    data: kind === 'bar' ? points.slice(-MAX_TIME_BARS) : points,
                    ...(kind === 'line'
                        ? {
                              // only at the pointer
                              showSymbol: false,
                              symbol: 'circle',
                              symbolSize: 8,
                              lineStyle: { width: 2, join: 'round' },
                              itemStyle: { borderColor: well, borderWidth: 2 },
                              emphasis: { scale: false, lineStyle: { width: 2, color: sColors[i] } },
                          }
                        : kind === 'dot'
                          ? { symbolSize: 4 }
                          : { barMaxWidth: 14 }),
                })),
                // where each line ends: by its name, so that the legend takes both away
                ...(kind === 'line'
                    ? sShown.map(({ name, points }, i) => ({
                          name,
                          type: 'scatter',
                          silent: true,
                          tooltip: { show: false },
                          z: 3,
                          symbolSize: sIsMany ? 6 : 8,
                          itemStyle: { color: sColors[i], opacity: 1, borderColor: well, borderWidth: sIsMany ? 1.5 : 2 },
                          data: points.slice(-1),
                      }))
                    : []),
            ],
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sShown, kind, themeVersion, t]);
    const sParts = [
        sAll > sShown.length ? t('workspace.sql.chart-first-names.label', { shown: sShown.length, all: count(sAll) }) : '',
        kind === 'bar' && sShown.some(({ points }) => points.length > MAX_TIME_BARS) ? t('workspace.sql.chart-last-bars.label', { shown: MAX_TIME_BARS }) : '',
    ].filter(Boolean);
    return (
        <div className={styles.timeChart}>
            <div className={styles.head}>
                <h4>
                    {data.columns[y]}
                    {sParts.length ? <small>{sParts.join(' · ')}</small> : null}
                </h4>
                <ul data-testid="sql-chart-last">
                    {sShown.map(({ name, points }, i) => (
                        <li key={name}>
                            {sShown.length > 1 ? <i style={{ background: TAG_COLORS[i] }} /> : null}
                            <b>{formatValue(points[points.length - 1][1])}</b>
                            {sShown.length > 1 ? <span title={name}>{name}</span> : null}
                        </li>
                    ))}
                </ul>
            </div>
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
            <Pick
                className={styles.axis}
                options={aIndexes.map((i) => ({ value: columns[i], label: columns[i] }))}
                value={columns[aValue]}
                onChange={(aName) => onChoose({ ...choice, [aField]: aName })}
                data-testid={`sql-chart-${aField}`}
            />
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
                <Segments<ChartKind>
                    label={t('create-chart.type.label')}
                    options={KINDS.map(({ value, label }) => {
                        const disabled = !sIsTime && value !== 'bar';
                        return { value, label: label(t), disabled, title: disabled ? t('workspace.sql.chart-time-only.tooltip') : undefined };
                    })}
                    value={kind}
                    onChange={(value) => onChoose({ ...choice, kind: value })}
                    testId="sql-chart"
                />
            </div>
            {sIsTime ? <TimeChart data={data} x={x} y={y} kind={kind} /> : <Bars data={data} x={x} y={y} />}
        </div>
    );
};
