import { CanceledError } from 'axios';
import { TableMetadataLocalError } from './tableMetadataApi';
import { validateSeriesSchema } from './seriesSchemaValidation';
import { SeriesSchemaError, SeriesRangeLocalError, SeriesMetadataLocalError, type SeriesMetadataErrorInfo, type SeriesSchemaErrorInfo, type SeriesQueryErrorInfo } from './seriesSchemaError';
import { getRequestSession } from '@/api/core/requestSession';
import { ensureCurrentDatabase } from '@/api/repository/currentDatabase';
import { getCurrentDatabaseName } from '@/utils/currentDatabaseState';
import { qualifyThreePart } from '@/utils/qualifiedTableName';
import { ADMIN_ID } from '@/utils/constants';
import { getRollupColumnNameCandidates } from '@/utils/rollupColumnCandidates';
import { parseFiniteNumber } from '../objectGuards';
import {
    assertSqlIdentifierPath,
    hasMixedXAxisValueKinds,
    isNumericBaseTimeSourceColumns,
    PanelSeriesCalculationMode,
    type PanelSeriesDefinition,
    type PanelSeriesSourceColumns,
    type ValidatedPanelSeriesSourceColumns,
} from '../seriesModel';
import {
    findRollupTableEntry,
    type RollupDefinition,
    type RollupTableEntry,
    type RollupTableMap,
} from './rollupMetadata';
import {
    getIntervalMs,
    type IntervalOption,
} from '../rangeExpression/intervalResolver';
import { createNonEmptyAxisRange } from '../rangeExpression/rangeBuilder';
import {
    SINGLE_POINT_TIME_WIDTH_MS,
    SINGLE_POINT_NUMERIC_WIDTH,
    type AxisRange,
} from '../rangeExpression/rangeModel';
import { getEnclosingRange } from '../rangeExpression/rangeArithmetic';
import {
    getUnknownErrorMessage,
    LocalQueryError,
    parseQueryResponse,
    requestSqlQuery,
    type QueryResponse,
} from './machbaseClient';
import { NANOSECONDS_PER_MILLISECOND } from './sql';
import {
    buildCalculatedSeriesBoundaryBucketSql,
    buildCalculatedSeriesSql,
    buildRawSeriesSql,
    buildSeriesFullRangeSql,
    usesTagStatViewForFullRange,
    RAW_SERIES_ROW_LIMIT,
    type SeriesFullRangeSqlQueries,
    type RollupMode,
} from './seriesSql';

export type PanelDataFetchResult = PanelSeriesFetchResult[];
export type SeriesDataRow = [axisValue: number, value: number | null];

export type SeriesRowsQuery =
    | {
          kind: 'raw';
          seriesList: PanelSeriesDefinition[];
          range: AxisRange;
          useOrderBy: boolean;
      }
    | {
          kind: 'sampled-raw';
          seriesList: PanelSeriesDefinition[];
          range: AxisRange;
          sampleCount: number;
          useOrderBy: boolean;
      }
    | {
          kind: 'calculated';
          seriesList: PanelSeriesDefinition[];
          range: AxisRange;
          interval: IntervalOption;
          rowLimit: number;
          rollupTables: RollupTableMap;
          numericBucketWidth?: number;
      };

export const seriesDataApi = {
    rawRowLimit: RAW_SERIES_ROW_LIMIT,
    fetchSeriesFullRange,
    fetchSeriesRows,
};

// -------------------- Local --------------------

const MALFORMED_CHART_DATA_MESSAGE: string =
    'Chart data response contained malformed rows.';
const CHART_DATA_REQUEST_FAILED_MESSAGE: string =
    'Chart data request failed.';

function parseChartQueryResponse(apiResponse: unknown): SeriesDataRow[] {
    const response: QueryResponse = parseQueryResponse(
        apiResponse,
        CHART_DATA_REQUEST_FAILED_MESSAGE,
        MALFORMED_CHART_DATA_MESSAGE,
    );

    return response.rows.map((row): SeriesDataRow => {
        if (!Array.isArray(row) || row.length < 2) {
            throw new LocalQueryError(MALFORMED_CHART_DATA_MESSAGE, 'malformed');
        }

        const timestamp: number | undefined = parseFiniteNumber(row[0]);
        const rawValue: unknown = row[1];
        const value: number | null | undefined =
            rawValue === null ||
            (
                typeof rawValue === 'string' &&
                rawValue.trim().toUpperCase() === 'NULL'
            )
                ? null
                : parseFiniteNumber(rawValue);
        if (timestamp === undefined || value === undefined) {
            throw new LocalQueryError(MALFORMED_CHART_DATA_MESSAGE, 'malformed');
        }

        return [timestamp, value];
    });
}

async function fetchChartRows(
    querySql: string,
    signal?: AbortSignal,
): Promise<SeriesDataRow[]> {
    return requestSqlQuery(querySql, signal).then(parseChartQueryResponse);
}

async function fetchChartTimestamps(
    querySql: string,
    signal?: AbortSignal,
): Promise<number[]> {
    const response: QueryResponse = parseQueryResponse(
        await requestSqlQuery(querySql, signal),
        CHART_DATA_REQUEST_FAILED_MESSAGE,
        MALFORMED_CHART_DATA_MESSAGE,
    );

    return response.rows.map((row): number => {
        if (!Array.isArray(row) || row.length < 1) {
            throw new LocalQueryError(MALFORMED_CHART_DATA_MESSAGE, 'malformed');
        }

        const timestamp: number | undefined = parseFiniteNumber(row[0]);
        if (timestamp === undefined) {
            throw new LocalQueryError(MALFORMED_CHART_DATA_MESSAGE, 'malformed');
        }

        return timestamp;
    });
}

type PanelSeriesFetchResult = {
    seriesKey: string;
    data: SeriesDataRow[];
    metadata?:
        | {
              kind: 'calculated';
              isLimitReached: boolean;
              usesRollup: boolean;
          }
        | {
              kind: 'raw';
              isLimitReached: boolean;
          };
    error?: {
        kind: 'no-data' | 'request-failed';
        message: string;
        local?: SeriesSchemaErrorInfo;
        queryLocal?: SeriesQueryErrorInfo;
        metadataLocal?: SeriesMetadataErrorInfo;
    };
};

const DATA_DOES_NOT_EXIST_PREFIX: string = 'Data does not exist';

type CalculatedSeriesFetchOptions = {
    numericBucketWidth?: number;
    signal?: AbortSignal;
};

async function fetchRawSeriesRowsByQuery(
    seriesList: PanelSeriesDefinition[],
    timeRange: AxisRange,
    useOrderBy: boolean,
    query: { kind: 'raw' } | { kind: 'sampled'; sampleCount: number },
    signal?: AbortSignal,
): Promise<PanelDataFetchResult | undefined> {
    return fetchPanelSeriesRows(
        seriesList,
        signal,
        async (series) => {
            const tableName: string = assertSqlIdentifierPath(
                addAdminSchemaIfNeeded(series.table),
                'table',
            );
            const columns: ValidatedPanelSeriesSourceColumns =
                await validateSeriesSchema(series.table, series.sourceColumns, signal);
            const querySql: string = buildRawSeriesSql(
                tableName,
                series.sourceTagName,
                columns,
                timeRange,
                useOrderBy,
                query.kind === 'sampled' ? query.sampleCount : undefined,
            );
            const rows: SeriesDataRow[] = await fetchChartRows(querySql, signal);
            const beforeRows: SeriesDataRow[] = [];
            const insideRows: SeriesDataRow[] = [];
            const afterRows: SeriesDataRow[] = [];
            for (const row of rows) {
                if (row[0] < timeRange.start) {
                    beforeRows.push(row);
                } else if (row[0] <= timeRange.end) {
                    insideRows.push(row);
                } else {
                    afterRows.push(row);
                }
            }
            const isLimitReached: boolean =
                insideRows.length > RAW_SERIES_ROW_LIMIT;

            return {
                seriesKey: series.key,
                data: isLimitReached
                    ? insideRows.slice(0, RAW_SERIES_ROW_LIMIT)
                    : [...beforeRows, ...insideRows, ...afterRows],
                metadata: {
                    kind: 'raw',
                    isLimitReached,
                },
            };
        },
    );
}

async function fetchPanelSeriesRows(
    seriesList: PanelSeriesDefinition[],
    signal: AbortSignal | undefined,
    fetchSeries: (series: PanelSeriesDefinition) => Promise<PanelSeriesFetchResult>,
): Promise<PanelDataFetchResult | undefined> {
    if (seriesList.length === 0) return undefined;

    return Promise.all(
        seriesList.map(async (series) => {
            try {
                return await fetchSeries(series);
            } catch (error) {
                if (signal?.aborted) throw error;
                return createPanelSeriesErrorResult(series.key, error);
            }
        }),
    );
}

function createPanelSeriesErrorResult(
    seriesKey: string,
    error: unknown,
): PanelSeriesFetchResult {
    const message: string = getUnknownErrorMessage(
        error,
        'Series data request failed.',
    );

    return {
        seriesKey,
        data: [],
        error: {
            // The server reports an empty tag as a reason string. This affects row
            // availability only and must never classify a local diagnostic as a server answer.
            kind: !(error instanceof SeriesSchemaError || error instanceof LocalQueryError || error instanceof TableMetadataLocalError)
                && message.trim().startsWith(DATA_DOES_NOT_EXIST_PREFIX) ? 'no-data' : 'request-failed',
            message,
            ...(error instanceof SeriesSchemaError ? { local: error.local } : {}),
            ...(error instanceof LocalQueryError ? { queryLocal: { key: error.kind, ...(error.status === undefined ? {} : { status: error.status }) } } : {}),
            ...(error instanceof TableMetadataLocalError ? { metadataLocal: { key: error.key, ...(error.status === undefined ? {} : { status: error.status }) } } : {}),
            ...(!getUnknownErrorMessage(error, '') ? { queryLocal: { key: 'fallback' as const } } : {}),
        },
    };
}

async function fetchCalculatedSeriesData(
    series: PanelSeriesDefinition,
    timeRange: AxisRange,
    interval: IntervalOption,
    rowLimit: number,
    rollupTables: RollupTableMap,
    options?: CalculatedSeriesFetchOptions,
): Promise<PanelSeriesFetchResult> {
    const columns: ValidatedPanelSeriesSourceColumns =
        await validateSeriesSchema(series.table, series.sourceColumns, options?.signal);
    const tableName: string = assertSqlIdentifierPath(
        addAdminSchemaIfNeeded(series.table),
        'table',
    );
    const rollupMode: RollupMode | undefined =
        options?.numericBucketWidth === undefined
            ? resolveCalculatedRollupMode(
                  series,
                  columns,
                  interval,
                  rollupTables,
              )
            : undefined;
    const rows: SeriesDataRow[] = keepLeadingCalculatedBucketInRange(
        await fetchChartRows(
            buildCalculatedSeriesSql(
                tableName,
                series.sourceTagName,
                columns,
                timeRange,
                series.calculationMode,
                interval,
                rowLimit,
                rollupMode,
                options?.numericBucketWidth,
            ),
            options?.signal,
        ),
        timeRange.start,
    );
    const usesRollup: boolean = rollupMode !== undefined;
    const usesBoundedNumericBuckets: boolean =
        !usesRollup && isNumericBaseTimeSourceColumns(columns);
    const isLimitReached: boolean =
        !usesBoundedNumericBuckets && rows.length > rowLimit;
    const data: SeriesDataRow[] = isLimitReached
        ? rows.slice(0, rowLimit)
        : mergeSeriesRows(
              rows,
              await fetchCalculatedSeriesEdgeRows(
                  series,
                  tableName,
                  columns,
                  timeRange,
                  interval,
                  rollupMode,
                  options?.signal,
              ),
          );

    return {
        seriesKey: series.key,
        data,
        metadata: {
            kind: 'calculated',
            isLimitReached,
            usesRollup,
        },
    };
}

function keepLeadingCalculatedBucketInRange(
    rows: SeriesDataRow[],
    rangeStart: number,
): SeriesDataRow[] {
    const firstRow: SeriesDataRow | undefined = rows[0];
    if (firstRow === undefined || firstRow[0] >= rangeStart) return rows;

    return [[rangeStart, firstRow[1]], ...rows.slice(1)];
}

async function fetchCalculatedSeriesEdgeRows(
    series: PanelSeriesDefinition,
    tableName: string,
    columns: ValidatedPanelSeriesSourceColumns,
    timeRange: AxisRange,
    interval: IntervalOption,
    rollupMode: RollupMode | undefined,
    signal?: AbortSignal,
): Promise<SeriesDataRow[]> {
    if (
        columns.timeBaseTime !== true ||
        isNumericBaseTimeSourceColumns(columns)
    ) {
        return [];
    }

    const intervalMs: number = getIntervalMs(
        interval.IntervalType,
        interval.IntervalValue,
    );
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) return [];

    const locatorSql: string = [
        buildCalculatedSeriesBoundaryBucketSql(
            tableName,
            series.sourceTagName,
            columns,
            timeRange.start,
            'before',
            interval,
        ),
        buildCalculatedSeriesBoundaryBucketSql(
            tableName,
            series.sourceTagName,
            columns,
            timeRange.end,
            'after',
            interval,
        ),
    ].join('\nUNION ALL\n');
    const edgeRanges: AxisRange[] = (
        await fetchChartTimestamps(locatorSql, signal)
    )
        .map((startTime) => ({
            start: startTime,
            end: startTime + intervalMs,
        }))
        .filter(
            (range, index, ranges) =>
                ranges.findIndex(
                    (candidate) => candidate.start === range.start,
                ) === index,
        );
    if (edgeRanges.length === 0) return [];

    const edgeSql: string = edgeRanges
        .map((edgeRange) =>
            buildCalculatedSeriesSql(
                tableName,
                series.sourceTagName,
                columns,
                edgeRange,
                series.calculationMode,
                interval,
                2,
                rollupMode,
            ),
        )
        .join('\nUNION ALL\n');
    const edgeRows: SeriesDataRow[] = await fetchChartRows(edgeSql, signal);

    // BETWEEN can also return the bucket at an edge range's inclusive end.
    return edgeRows.filter(([timestamp]) =>
        edgeRanges.some(
            (range) =>
                timestamp >= range.start &&
                timestamp < range.end,
        ),
    );
}

function mergeSeriesRows(
    rows: SeriesDataRow[],
    edgeRows: SeriesDataRow[],
): SeriesDataRow[] {
    const rowsByTimestamp: Map<number, SeriesDataRow> = new Map();

    for (const row of edgeRows) rowsByTimestamp.set(row[0], row);
    for (const row of rows) rowsByTimestamp.set(row[0], row);

    return [...rowsByTimestamp.values()].sort((left, right) =>
        left[0] - right[0],
    );
}

function resolveCalculatedRollupMode(
    series: PanelSeriesDefinition,
    columns: ValidatedPanelSeriesSourceColumns,
    interval: IntervalOption,
    rollupTables: RollupTableMap,
): RollupMode | undefined {
    if (columns.arrayIndex !== undefined || columns.timeBaseTime !== true) {
        return undefined;
    }

    const intervalMs: number = getIntervalMs(
        interval.IntervalType,
        interval.IntervalValue,
    );
    const tableRollups: RollupTableEntry | undefined =
        findRollupTableEntry(rollupTables, series.table);
    if (!tableRollups || intervalMs <= 0) {
        return undefined;
    }

    const requiresFirstLastSupport: boolean =
        series.calculationMode === PanelSeriesCalculationMode.First ||
        series.calculationMode === PanelSeriesCalculationMode.Last;
    for (const columnName of getRollupColumnNameCandidates(
        columns.value,
        columns.jsonKey,
    )) {
        const match: RollupDefinition | undefined =
            tableRollups[columnName]?.find(
                ({ intervalMs: rollupIntervalMs }) =>
                    intervalMs % rollupIntervalMs === 0,
            );
        if (!match) continue;

        if (requiresFirstLastSupport && !match.supportsFirstLast) {
            return undefined;
        }

        return columns.jsonKey && columnName === columns.value
            ? 'base-json'
            : 'standard';
    }

    return undefined;
}

/**
 * A bare table name, given the owner *and database* a bare name would have resolved against.
 *
 * The owner half is old; the database half is not. `SYS.SENSOR` means "SENSOR in whichever database
 * this session is in", which was unambiguous until v8.7 allowed several — after which the same
 * two-part name reads a different table depending on the session, without an error to say so.
 * Everything upstream now carries three parts (`fetchTableNames`, `resolveStoredTableName`), so this
 * is a backstop for a name that slipped through rather than the normal path; it should still say
 * what it means rather than lean on the session a second time.
 *
 * An already-qualified name is returned untouched — prefixing it would give
 * `MACHBASEDB.SYS.FACTORY_A.SYS.SENSOR`, which resolves to nothing.
 */
function addAdminSchemaIfNeeded(
    tableName: string,
): string {
    return tableName.includes('.')
        ? tableName
        : qualifyThreePart(
              getCurrentDatabaseName(),
              ADMIN_ID.toUpperCase(),
              tableName,
          );
}

const RANGE_REQUEST_FAILED_MESSAGE: string =
    'Series full-range request failed.';
const MALFORMED_RANGE_MESSAGE: string =
    'Series full-range response contained malformed rows.';

type SeriesFullRangeSource = {
    table: string;
    sourceTagName: string;
    sourceColumns: PanelSeriesSourceColumns;
};

async function fetchSeriesFullRange(
    seriesList: SeriesFullRangeSource[],
    onSeriesError?: (message: string) => void,
): Promise<AxisRange> {
    if (seriesList.length === 0) {
        throw new SeriesRangeLocalError('Cannot resolve a full range without any series.', { key: 'empty-series' });
    }
    // `buildSeriesFullRangeSql` reads the catalogue synchronously to decide whether a table can
    // be read through its statistics view, and the catalogue is filled by an async probe. This
    // runs from a mount effect, so without the await the first request of a page load asks an
    // empty list — and a mounted table then gets a `V$<TABLE>_STAT` query that does not exist.
    const session = getRequestSession();
    await ensureCurrentDatabase();
    // A range must have real bounds. Use the caller's normal cancellation
    // path instead of inventing an empty interval for a superseded login.
    if (session !== getRequestSession()) throw new CanceledError('Login session changed.');
    if (hasMixedXAxisValueKinds(seriesList)) {
        throw new SeriesRangeLocalError(
            'Numeric basetime and datetime series cannot be mixed in one panel.', { key: 'mixed-axis' },
        );
    }

    const errors: Error[] = [];
    const reportSeriesError = (series: SeriesFullRangeSource, error: unknown) => {
        const message: string = getSeriesFullRangeErrorMessage(series, error);
        const prefix = `${series.table.trim() || '<missing table>'}.${series.sourceTagName.trim() || '<missing tag>'}: `;
        errors.push(error instanceof SeriesSchemaError ? new SeriesSchemaError(message, error.local, prefix)
            : error instanceof TableMetadataLocalError ? new SeriesMetadataLocalError(message, { key: error.key, ...(error.status === undefined ? {} : { status: error.status }) }, prefix)
            : error instanceof SeriesRangeLocalError ? new SeriesRangeLocalError(message, error.rangeLocal, prefix)
            : error instanceof LocalQueryError ? new SeriesRangeLocalError(message, { key: error.kind, ...(error.status === undefined ? {} : { status: error.status }) }, prefix)
            : !getUnknownErrorMessage(error, '') ? new SeriesRangeLocalError(message, { key: 'request' }, prefix)
            : new Error(message));
        onSeriesError?.(message);
        return undefined;
    };
    const rangeRequests: Map<string, Promise<AxisRange | undefined>> =
        new Map();
    const schemas = seriesList.map((series) => validateSeriesSchema(series.table, series.sourceColumns)
        .then((columns) => ({ columns, error: undefined }), (error: unknown) => ({ columns: undefined, error })));
    for (const [index, series] of seriesList.entries()) {
        try {
            if (!series.table.trim()) {
                throw new SeriesRangeLocalError('Series table is missing.', { key: 'missing-table' });
            }
            if (!series.sourceTagName.trim()) {
                throw new SeriesRangeLocalError('Series tag is missing.', { key: 'missing-tag' });
            }

            const tableName: string = assertSqlIdentifierPath(
                series.table,
                'table',
            );
            const schema = await schemas[index];
            if (session !== getRequestSession()) break;
            if (!schema.columns) throw schema.error;
            const columns: ValidatedPanelSeriesSourceColumns = schema.columns;
            const usesNumericTime: boolean =
                isNumericBaseTimeSourceColumns(columns);
            const sqlQueries: SeriesFullRangeSqlQueries =
                buildSeriesFullRangeSql(
                    tableName,
                    series.sourceTagName,
                    columns,
                );
            const requestKey: string = sqlQueries.join('\u0000');
            if (!rangeRequests.has(requestKey)) {
                rangeRequests.set(
                    requestKey,
                    fetchSingleSeriesRange(
                        session,
                        usesNumericTime,
                        sqlQueries,
                        // Only the view has something to fall back *from*. Where the scan was
                        // already chosen, a retry would repeat the same read verbatim.
                        usesTagStatViewForFullRange(tableName, columns)
                            ? () => buildSeriesFullRangeSql(
                                  tableName,
                                  series.sourceTagName,
                                  columns,
                                  { forceSourceTable: true },
                              )
                            : undefined,
                    ).catch((error: unknown) =>
                        session === getRequestSession() ? reportSeriesError(series, error) : undefined),
                );
            }
        } catch (error) {
            reportSeriesError(series, error);
        }
    }

    const ranges: AxisRange[] = (
        await Promise.all(rangeRequests.values())
    ).filter((range): range is AxisRange => range !== undefined);
    if (session !== getRequestSession()) throw new CanceledError('Login session changed.');
    if (ranges.length === 0) {
        throw errors[0] ?? new SeriesRangeLocalError('Cannot resolve a full range because no series has a usable data range.', { key: 'unusable' });
    }
    return ranges.reduce(getEnclosingRange);
}

/**
 * Is this the view answering the question, rather than failing to be asked?
 *
 * "Data does not exist" is an answer — the tag is empty — and re-asking it over a scan costs a full
 * table read to arrive at the same place. A malformed response is not worth a second round trip
 * either. Everything else means the *view* was unusable, whatever the engine called it, and the
 * source table can still answer.
 */
function isSeriesRangeAnswer(error: unknown): boolean {
    if (error instanceof SeriesRangeLocalError) {
        return error.rangeLocal.key === 'no-data' || error.rangeLocal.key === 'malformed';
    }
    if (error instanceof LocalQueryError) return error.kind === 'malformed';

    // Old servers can return these answers without a code. Never localize them.
    if (error instanceof SeriesSchemaError || error instanceof SeriesMetadataLocalError || error instanceof TableMetadataLocalError) return false;
    const message = error instanceof Error ? error.message : error;
    return message === 'Data does not exist.' ||
        message === 'Series full-range response contained malformed rows.';
}

/**
 * A series' full extent, with one retry against the source table.
 *
 * Different engines can reject or omit a statistics view with different error codes. Enumerating
 * those codes is brittle, so anything that is not an *answer* retries once against the source
 * table, which works across databases.
 *
 * This is not a second safety net over `usesTagStatViewForFullRange` — that one decides which query
 * to send, this one decides what to do when the sent query fails, and the retry it governs already
 * existed. What changed is only how it recognises a failure: by what an answer looks like, which is
 * a closed set this module owns, rather than by a list of engine error codes, which is not.
 */
async function fetchSingleSeriesRange(
    session: number,
    usesNumericTime: boolean,
    sqlQueries: SeriesFullRangeSqlQueries,
    buildSourceTableQueries?: () => SeriesFullRangeSqlQueries,
): Promise<AxisRange> {
    try {
        return await resolveSeriesRange(session, usesNumericTime, sqlQueries);
    } catch (error: unknown) {
        if (session !== getRequestSession() || !buildSourceTableQueries || isSeriesRangeAnswer(error)) {
            throw error;
        }
        return resolveSeriesRange(session, usesNumericTime, buildSourceTableQueries());
    }
}

async function resolveSeriesRange(
    session: number,
    usesNumericTime: boolean,
    sqlQueries: SeriesFullRangeSqlQueries,
): Promise<AxisRange> {
    const responses: QueryResponse[] = await Promise.all(
        sqlQueries.map(sql => fetchSeriesRangeResponse(sql, session)),
    );
    const divisor: number = usesNumericTime
        ? 1
        : NANOSECONDS_PER_MILLISECOND;
    const row: unknown = responses.length === 1
        ? responses[0].rows[0]
        : responses.map(getBoundaryValue);
    const noDataError: Error = new SeriesRangeLocalError('Data does not exist.', { key: 'no-data' });
    if (row === undefined) throw noDataError;
    if (!Array.isArray(row) || row.length < 2) {
        throw new SeriesRangeLocalError(MALFORMED_RANGE_MESSAGE, { key: 'malformed' });
    }

    const [startValue, endValue]: unknown[] = row;
    if (startValue === null || endValue === null) throw noDataError;
    const start: number | undefined = parseFiniteNumber(startValue);
    const end: number | undefined = parseFiniteNumber(endValue);
    if (start === undefined || end === undefined) {
        throw new SeriesRangeLocalError(MALFORMED_RANGE_MESSAGE, { key: 'malformed' });
    }
    const first = start / divisor;
    const second = end / divisor;
    if (first === second) {
        const width = usesNumericTime
            ? SINGLE_POINT_NUMERIC_WIDTH
            : SINGLE_POINT_TIME_WIDTH_MS;
        return {
            start: first,
            end: first + width,
        };
    }
    const fullRange = createNonEmptyAxisRange(first, second);
    if (!fullRange) throw noDataError;

    return fullRange;
}

async function fetchSeriesRangeResponse(sql: string, session: number): Promise<QueryResponse> {
    return parseQueryResponse(
        await requestSqlQuery(sql, undefined, session),
        RANGE_REQUEST_FAILED_MESSAGE,
        MALFORMED_RANGE_MESSAGE,
    );
}

function getBoundaryValue(response: QueryResponse): unknown {
    const row: unknown = response.rows[0];
    if (row === undefined) return null;
    if (!Array.isArray(row) || row.length === 0) {
        throw new SeriesRangeLocalError(MALFORMED_RANGE_MESSAGE, { key: 'malformed' });
    }
    return row[0];
}

function getSeriesFullRangeErrorMessage(
    series: SeriesFullRangeSource,
    error: unknown,
): string {
    const target: string = `${series.table.trim() || '<missing table>'}.${
        series.sourceTagName.trim() || '<missing tag>'
    }`;
    return `${target}: ${getUnknownErrorMessage(
        error,
        RANGE_REQUEST_FAILED_MESSAGE,
    )}`;
}

function fetchSeriesRows(
    query: SeriesRowsQuery,
    { signal }: { signal?: AbortSignal } = {},
): Promise<PanelDataFetchResult | undefined> {
    if (query.kind === 'calculated') {
        return fetchPanelSeriesRows(
            query.seriesList,
            signal,
            (series) =>
                fetchCalculatedSeriesData(
                    series,
                    query.range,
                    query.interval,
                    query.rowLimit,
                    query.rollupTables,
                    { numericBucketWidth: query.numericBucketWidth, signal },
                ),
        );
    }
    return fetchRawSeriesRowsByQuery(
        query.seriesList,
        query.range,
        query.useOrderBy,
        query.kind === 'sampled-raw'
            ? { kind: 'sampled', sampleCount: query.sampleCount }
            : { kind: 'raw' },
        signal,
    );
}
