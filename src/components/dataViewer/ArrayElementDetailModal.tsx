import type en from '@/i18n/locales/en.json';
import { ArrayValueError, type ArrayColumnMetadata } from '@/utils/arrayValue';
import { localizeDataViewerHandoffError, type DataViewerHandoffError } from './handoffError';
import ValueDetailDialog, { ValueDetailPager } from './ValueDetailDialog';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PANEL_TAG_LIMIT } from '@/components/tagAnalyzer/seriesModel';
import { queryTagArrayElementData, queryTagArrayBoundaryRange, type DataViewerTableParams } from './dataViewerApi';
import TagEChart, { type DataViewerTimeRange } from './TagEChart';
import { formatDataViewerBaseValue, parseDataViewerDistanceValue, toDataViewerDate, type DataViewerBaseKind } from './dataViewerModel';
import { arrayTimestampMilliseconds, arrayTimestampIso, type ArrayTimeUnit } from './arrayTimestamp';
import './arrayElements.scss';
import { DataViewerLocalError, localizeViewerError, type DataViewerLocalErrorKey } from './dataViewerError';

type Row = { base: unknown; values: unknown[] };
type Range = { from?: string | number; to?: string | number; timeUnit?: ArrayTimeUnit };
type DetailError =
    | { kind: 'viewer'; key: DataViewerLocalErrorKey }
    | { kind: 'local'; key: 'load-error' | 'chart-limit' | 'chart-error' | 'invalid-range' | 'too-many' }
    | { kind: 'external'; message: string }
    | { kind: 'handoff'; error: DataViewerHandoffError };

function detailFailure(error: unknown, fallback: 'load-error' | 'chart-error'): DetailError {
    if (error instanceof DataViewerLocalError) return { kind: 'viewer', key: error.localKey };
    if (error instanceof ArrayValueError && error.code === 'invalid-response') return { kind: 'local', key: fallback };
    if (error instanceof Error) return { kind: 'external', message: error.message };
    if (typeof error === 'string') return { kind: 'external', message: error };
    return { kind: 'local', key: fallback };
}

// Conservative safeguard until the target server/browser performance has been measured.
const CHART_ROW_BUDGET = 20_000;
const COLUMN_WIDTH = 170;
const MIN_COLUMN_WIDTH = 96;
const BASE_WIDTH = 220;
/**
 * Element column width for a grid `gridWidth` px wide. The fixed 170px pushed the second of two
 * elements out of a 461px grid (issue #1570 F-131): the columns now share what is left after the
 * time column, never wider than before and never narrower than MIN_COLUMN_WIDTH — past that the
 * grid scrolls as it always did.
 */
export const arrayColumnWidth = (gridWidth: number, count: number) => {
    if (!(gridWidth > 0) || count <= 0) return COLUMN_WIDTH;
    return Math.max(MIN_COLUMN_WIDTH, Math.min(COLUMN_WIDTH, Math.floor((gridWidth - BASE_WIDTH) / count)));
};
const at = (value: unknown, kind: DataViewerBaseKind, timeUnit?: ArrayTimeUnit) => {
    if (kind === 'distance') return parseDataViewerDistanceValue(value);
    if (timeUnit !== 'ns') return toDataViewerDate(value)?.getTime() ?? null;
    try { return arrayTimestampMilliseconds(value); } catch { return null; }
};
// SQL timestamps arrive as lossless nanosecond strings. Display conversion to Date
// truncates sub-millisecond differences and must not decide the query boundaries.
const sameBase = (first: unknown, last: unknown, kind: DataViewerBaseKind) =>
    kind === 'time' ? first === last : at(first, kind) === at(last, kind);
const numberValue = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value); return Number.isFinite(number) ? number : null;
};

export interface ArrayElementDetailProps extends DataViewerTableParams {
    tagName: string; indexes: number[]; metadata: ArrayColumnMetadata;
    from?: string | number; to?: string | number;
    tagColumn: string; timeColumn: string; valueColumn: string; baseKind: DataViewerBaseKind;
    formatBase: (value: unknown) => string; timeFormat: string; timeZone: string;
    onBack: () => void; onClose: () => void;
    onOpenTagAnalyzer: (indexes: number[], range: Range) => string | DataViewerHandoffError | void;
}

export default function ArrayElementDetailModal(props: ArrayElementDetailProps) {
    const { t } = useTranslation();
    const { dbName, userName, tableName, tagName, indexes, metadata, from, to, tagColumn, timeColumn, valueColumn, baseKind, formatBase, timeFormat, timeZone, onBack, onClose, onOpenTagAnalyzer } = props;
    const [page, setPage] = useState(0);
    const [pageSize, setPageSize] = useState(50);
    const [table, setTable] = useState<{ rows: Row[]; hasMore: boolean; request?: object }>({ rows: [], hasMore: false });
    const [boundaryRange, setBoundaryRange] = useState<Range>();
    const [chartRows, setChartRows] = useState<Row[]>([]);
    const [shown, setShown] = useState(() => indexes.slice(0, 4));
    const [zoom, setZoom] = useState<Range>();
    const [tableLoading, setTableLoading] = useState(true);
    const [chartLoading, setChartLoading] = useState(true);
    const [tableError, setTableError] = useState<DetailError>();
    const [chartError, setChartError] = useState<DetailError>();
    const [handoffError, setHandoffError] = useState<DetailError>();
    const [retry, setRetry] = useState(0);
    const [scrollLeft, setScrollLeft] = useState(0);
    const [gridElement, setGridElement] = useState<HTMLDivElement | null>(null);
    const [gridWidth, setGridWidth] = useState(0);
    useEffect(() => {
        if (!gridElement) return;
        const measure = () => setGridWidth(gridElement.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(gridElement);
        return () => observer.disconnect();
    }, [gridElement]);
    const columnWidth = arrayColumnWidth(gridWidth, indexes.length);
    const query = useMemo(() => ({ dbName, userName, tableName, tagName, tagColumn, timeColumn, valueColumn, baseKind, metadata }), [dbName, userName, tableName, tagName, tagColumn, timeColumn, valueColumn, baseKind, metadata]);

    // Match the successful table result to this render's request, including the render
    // before the loading effect runs after a page, filter, or retry change.
    const tableRequest = useMemo(() => ({}), [query, indexes, from, to, page, pageSize, retry]);
    const canOpenAnalyzer = table.request === tableRequest && !tableLoading && !tableError;

    useEffect(() => { setPage(0); setZoom(undefined); }, [from, to]);

    useEffect(() => {
        let alive = true; const abort = new AbortController();
        setTableLoading(true); setTableError(undefined); setTable({ rows: [], hasMore: false }); setBoundaryRange(undefined);
        setChartRows([]); setChartError(undefined); setChartLoading(true);
        queryTagArrayElementData({ ...query, indexes, from, to, page, pageSize, signal: abort.signal })
            .then(async (result) => {
                if (!alive) return;
                const first = result.rows[0]?.base;
                const last = result.rows[result.rows.length - 1]?.base;
                if (first !== undefined && sameBase(first, last, baseKind)) {
                    const boundary = await queryTagArrayBoundaryRange({ ...query, from, to, anchor: first as string | number, anchorTimeUnit: baseKind === 'time' ? 'ns' : undefined, signal: abort.signal });
                    if (!alive) return;
                    if (boundary.from !== undefined && boundary.to !== undefined) setBoundaryRange(boundary);
                }
                setTable({ ...result, request: tableRequest });
            })
            .catch((error) => { if (alive) { setTableError(detailFailure(error, 'load-error')); setChartLoading(false); } })
            .finally(() => { if (alive) setTableLoading(false); });
        return () => { alive = false; abort.abort(); };
    }, [query, indexes, from, to, page, pageSize, retry, tableRequest]);

    const pageRange = useMemo<Range>(() => {
        if (!table.rows.length) return { from, to };
        const first = table.rows[0].base as string | number;
        const last = table.rows[table.rows.length - 1].base as string | number;
        // The boundary query supplies a distinct neighbour when one exists. Otherwise the real
        // enclosing window is used; the plot-only padding never becomes a SQL bound.
        return sameBase(first, last, baseKind) ? boundaryRange ?? { from, to } : { from: first, to: last, timeUnit: baseKind === 'time' ? 'ns' : undefined };
    }, [table.rows, boundaryRange, from, to, baseKind]);
    const actualRange = zoom ?? pageRange;
    const rangeStart = at(actualRange.from, baseKind, actualRange.timeUnit);
    const rangeEnd = at(actualRange.to, baseKind, actualRange.timeUnit);
    const displayRange = useMemo<Range>(() => actualRange.timeUnit === 'ns' ? {
        from: arrayTimestampIso(actualRange.from), to: arrayTimestampIso(actualRange.to),
    } : actualRange, [actualRange]);
    const validHandoff = rangeStart !== null && rangeEnd !== null && rangeStart < rangeEnd;
    const singleton = rangeStart !== null && rangeStart === rangeEnd;
    const plotRange = useMemo<Range>(() => singleton ? {
        from: baseKind === 'time' ? new Date(rangeStart! - 1).toISOString() : rangeStart! - Math.max(Math.abs(rangeStart!) * Number.EPSILON * 2, 1e-6),
        to: baseKind === 'time' ? new Date(rangeEnd! + 1).toISOString() : rangeEnd! + Math.max(Math.abs(rangeEnd!) * Number.EPSILON * 2, 1e-6),
    } : displayRange, [singleton, rangeStart, rangeEnd, baseKind, displayRange]);

    useEffect(() => {
        if (tableLoading || tableError) return;
        let alive = true; const abort = new AbortController();
        setChartLoading(true); setChartError(undefined); setChartRows([]);
        if (!shown.length || !table.rows.length) { setChartLoading(false); return; }
        queryTagArrayElementData({ ...query, indexes: shown, from: actualRange.from, to: actualRange.to, timeUnit: actualRange.timeUnit, page: 0, pageSize: CHART_ROW_BUDGET, signal: abort.signal })
            .then((result) => {
                if (!alive) return;
                if (result.hasMore) setChartError({ kind: 'local', key: 'chart-limit' });
                else setChartRows(result.rows);
            })
            .catch((error) => { if (alive) setChartError(detailFailure(error, 'chart-error')); })
            .finally(() => { if (alive) setChartLoading(false); });
        return () => { alive = false; abort.abort(); };
    }, [query, shown, actualRange.from, actualRange.to, actualRange.timeUnit, tableLoading, tableError, table.rows.length, retry]);

    const series = useMemo(() => shown.map((index, slot) => ({ name: `${valueColumn}[${index}]`, data: chartRows.flatMap((row): [number, number | null][] => {
        const base = at(row.base, baseKind, 'ns'); return base === null ? [] : [[base, numberValue(row.values[slot])]];
    }) })), [shown, chartRows, valueColumn, baseKind]);
    const noValues = series.filter((entry) => !entry.data.some((point) => point[1] !== null)).map((entry) => entry.name);
    const goPage = (next: number) => { if (next < 0 || next === page || tableLoading || (next > page && !table.hasMore)) return; setZoom(undefined); setPage(next); setHandoffError(undefined); };
    const firstColumn = Math.max(0, Math.floor(Math.max(0, scrollLeft - BASE_WIDTH) / columnWidth) - 1);
    const visibleIndexes = indexes.slice(firstColumn, firstColumn + 9);
    const beforeWidth = firstColumn * columnWidth;
    const afterWidth = Math.max(0, indexes.length - firstColumn - visibleIndexes.length) * columnWidth;
    const openAnalyzer = () => {
        if (!canOpenAnalyzer) return;
        if (!validHandoff) { setHandoffError({ kind: 'local', key: 'invalid-range' }); return; }
        if (indexes.length > PANEL_TAG_LIMIT) { setHandoffError({ kind: 'local', key: 'too-many' }); return; }
        const error = onOpenTagAnalyzer(indexes, displayRange);
        setHandoffError(error ? typeof error === 'string' ? { kind: 'external', message: error } : { kind: 'handoff', error } : undefined);
    };
    const windowText = `${formatDataViewerBaseValue(displayRange.from, baseKind, timeFormat, timeZone)} → ${formatDataViewerBaseValue(displayRange.to, baseKind, timeFormat, timeZone)}`;
    const activeError = handoffError || tableError || chartError;
    const message = activeError?.kind === 'viewer' ? localizeViewerError({ code: activeError.key }, t)
        : activeError?.kind === 'local' ? t(`array-detail.${activeError.key satisfies keyof (typeof en)['array-detail']}.error`, { limit: PANEL_TAG_LIMIT })
        : activeError?.kind === 'handoff' ? localizeDataViewerHandoffError(activeError.error, t)
        : activeError?.message ?? (!tableLoading && !chartLoading && noValues.length ? t('array-detail.no-values.label', { names: noValues.join(', ') }) : '');
    const names = indexes.map(index => `${valueColumn}[${index}]`);
    return <ValueDetailDialog className="array-element-modal" label={t('array-detail.field.label', { name: tagName })}
        title={names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]} titleTooltip={names.join(', ')}
        meta={<>{tagName} · {t('array-detail.rows.label', { total: table.rows.length })} · {t('array-detail.series.label', { total: shown.length })} {indexes.length > 4 ? <span className="array-chart-selection">{shown.map((index, slot) => <select className="json-key-detail-chip" key={slot} aria-label={t('array-detail.chart-element.label', { index: slot + 1 })} value={index} onChange={(event) => setShown(old => old.map((value, position) => position === slot ? Number(event.target.value) : value))}>{indexes.map(value => <option key={value} value={value} disabled={shown.includes(value) && value !== index}>{valueColumn}[{value}]</option>)}</select>)}</span> : null}</>}
        windowLabel={{text: windowText, full: windowText}} onClose={onClose} onBack={onBack} backLabel={t('array-detail.back.label')}
        analyzer={{onClick: openAnalyzer, disabled: !canOpenAnalyzer}}
        error={message ? <>{message}{tableError || chartError ? <button className="btn btn-sm btn-ghost" onClick={() => setRetry(value => value + 1)}>{t('array-detail.retry.label')}</button> : null}</> : undefined}
        chart={<div className="array-detail-chart"><TagEChart arrayElements series={series} timeFormat={timeFormat} timeZone={timeZone} baseKind={baseKind} timeRange={singleton ? plotRange : { from, to }} displayRange={plotRange} pending={chartLoading || tableLoading || Boolean(chartError)}
                onDisplayRangeChange={singleton ? undefined : (range: DataViewerTimeRange) => setZoom({ from: range.from, to: range.to })}
                onShiftMainRange={(direction) => goPage(page + (direction === 'forward' ? 1 : -1))} /></div>}
        grid={tableLoading ? <div className="json-key-detail-grid empty-state" role="status">{t('array-detail.loading.label')}</div> : <div ref={setGridElement} className="array-detail-grid json-key-detail-grid" onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}>
                <table style={{ width: BASE_WIDTH + indexes.length * columnWidth }}><colgroup><col style={{ width: BASE_WIDTH }} />{beforeWidth ? <col style={{ width: beforeWidth }} /> : null}{visibleIndexes.map((index) => <col key={index} style={{ width: columnWidth }} />)}{afterWidth ? <col style={{ width: afterWidth }} /> : null}</colgroup>
                    <thead><tr><th>{timeColumn}</th>{beforeWidth ? <th aria-hidden /> : null}{visibleIndexes.map((index) => <th className="is-numeric" key={index}>{valueColumn}[{index}]</th>)}{afterWidth ? <th aria-hidden /> : null}</tr></thead>
                    <tbody>{table.rows.map((row, position) => <tr key={position}><td className="mono">{formatBase(row.base)}</td>{beforeWidth ? <td aria-hidden /> : null}{visibleIndexes.map((index, slot) => <td className="mono is-numeric" key={index}>{row.values[firstColumn + slot] === null ? 'NULL' : String(row.values[firstColumn + slot] ?? '')}</td>)}{afterWidth ? <td aria-hidden /> : null}</tr>)}</tbody>
                </table>{!table.rows.length ? <p>{t('array-detail.no-data.label')}</p> : null}
            </div>}
        pager={<ValueDetailPager page={page} pageSize={pageSize} loading={tableLoading} hasMore={table.hasMore}
            count={table.rows.length ? t('array-detail.rows-range.label', { start: page * pageSize + 1, end: page * pageSize + table.rows.length }) : t('array-detail.rows.label', { total: 0 })}
            onPage={goPage} onPageSize={size => { setPageSize(size); setPage(0); setZoom(undefined); }} />}
    />;
}
