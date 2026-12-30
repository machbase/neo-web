import request from '@/api/core';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { validateSeriesSchema } from './seriesSchemaValidation';
import { TimeUnit } from '../rangeExpression/intervalResolver';
import {
    PanelSeriesCalculationMode,
    type PanelSeriesDefinition,
} from '../seriesModel';
import { seriesDataApi, type SeriesRowsQuery } from './seriesDataApi';
import { LocalQueryError } from './machbaseClient';
import { TableMetadataLocalError, tableMetadataApi } from './tableMetadataApi';
import { SeriesMetadataLocalError, SeriesRangeLocalError, SeriesSchemaError } from './seriesSchemaError';
import { localizeSeriesError } from '../format/localizeSeriesError';
import i18n from '@/i18n';

jest.mock('@/api/core', () => jest.fn());
jest.mock('@/api/repository/currentDatabase', () => ({
    ensureCurrentDatabase: jest.fn().mockResolvedValue(undefined),
}));

const mockedRequest = request as unknown as jest.Mock;
const SERIES: PanelSeriesDefinition = {
    key: 'temperature',
    table: 'TAG',
    sourceTagName: 'TEMPERATURE',
    alias: 'Temperature',
    calculationMode: PanelSeriesCalculationMode.Average,
    color: undefined,
    useSecondaryAxis: false,
    id: undefined,
    useRollupTable: false,
    sourceColumns: {
        name: 'NAME',
        time: 'TIME',
        value: 'VALUE',
        timeBaseTime: false,
    },
};
const NUMERIC_SERIES: PanelSeriesDefinition = {
    ...SERIES,
    sourceColumns: {
        ...SERIES.sourceColumns,
        time: 'ODOMETER_M',
        timeBaseTime: true,
    },
};
const RANGE = { start: 0, end: 100 };

it('shares ARRAY column reads within one login but starts a new read when the same user logs in again', async () => {
    const source = { ...SERIES.sourceColumns, arrayType: 145, arrayIndex: 0 };
    const read = () => validateSeriesSchema('SYS.TAG', source);
    const columns = { success: true, data: { rows: [['VALUE', 145, 0]] } };
    let finish!: () => void;
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    mockedRequest.mockReset()
        .mockImplementationOnce(async () => { await delayed; return columns; })
        .mockResolvedValueOnce(columns)
        .mockResolvedValueOnce({ data: { success: true, data: { rows: [[145, 2, 0, 0]] } } });
    localStorage.setItem('accessToken', 'mock.' + btoa(JSON.stringify({ sub: 'SYS' })) + '.test');
    try {
        const previous = read().catch(error => error);
        await Promise.resolve();
        expect(mockedRequest).toHaveBeenCalledTimes(1);
        invalidateRequestSession();
        const current = Promise.all([read(), read()]);
        finish();
        await expect(current).resolves.toEqual([
            expect.objectContaining({ arrayMetadata: expect.objectContaining({ cardinality: 2 }) }),
            expect.objectContaining({ arrayMetadata: expect.objectContaining({ cardinality: 2 }) }),
        ]);
        expect(await previous).toBeInstanceOf(SeriesSchemaError);
        expect(mockedRequest).toHaveBeenCalledTimes(3);
    } finally {
        finish();
        localStorage.removeItem('accessToken');
    }
});

describe('seriesDataApi.fetchSeriesRows', () => {
    beforeEach(() => {
        mockedRequest.mockReset();
        mockedRequest.mockResolvedValue({
            success: true,
            data: { rows: [[50, 1]], columns: [] },
        });
    });

    it('keeps a JSON path failure local without querying and preserves the exact server reason', async () => {
        const series = { ...SERIES, sourceColumns: { ...SERIES.sourceColumns, jsonKey: "['']" } };
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [series], range: RANGE, useOrderBy: true };
        const local = await seriesDataApi.fetchSeriesRows(query);
        expect(mockedRequest).not.toHaveBeenCalled();
        const ko = i18n.getFixedT('ko');
        expect(localizeSeriesError(local![0].error!, ko)).toBe(ko('json-picker.unsupported-key.error', { key: '""' }));
        const reason = '  This JSON key cannot be queried: ""  ';
        mockedRequest.mockResolvedValueOnce({ success: false, reason });
        const server = await seriesDataApi.fetchSeriesRows({ ...query, seriesList: [SERIES] });
        expect(localizeSeriesError(server![0].error!, ko)).toBe(reason);
        expect(mockedRequest).toHaveBeenCalledTimes(1);
    });

    it('distinguishes local malformed chart rows from the same server message', async () => {
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [SERIES], range: RANGE, useOrderBy: true };
        mockedRequest.mockResolvedValueOnce({ success: true, data: { rows: [['bad', 1]] } })
            .mockResolvedValueOnce({ success: false, reason: 'Chart data response contained malformed rows.' });
        const local = await seriesDataApi.fetchSeriesRows(query);
        expect(local?.[0].error).toMatchObject({ message: 'Chart data response contained malformed rows.', queryLocal: { key: 'malformed' } });
        const server = await seriesDataApi.fetchSeriesRows(query);
        expect(server?.[0].error).toEqual({ kind: 'request-failed', message: 'Chart data response contained malformed rows.' });
    });

    it.each([
        [{ success: false }, { key: 'request' }],
        [{ status: 503, success: false }, { key: 'http', status: 503 }],
        [{ success: true, data: {} }, { key: 'malformed' }],
    ])('marks local chart request failures without changing query data', async (response, expected) => {
        mockedRequest.mockResolvedValue(response);
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [SERIES], range: RANGE, useOrderBy: true };
        const result = await seriesDataApi.fetchSeriesRows(query);
        expect(result?.[0].error?.queryLocal).toEqual(expected);
        const sql = decodeURIComponent(String(mockedRequest.mock.calls[0][0].url));
        expect(sql).toContain('TEMPERATURE');
        expect(sql).toContain('TAG');
    });

    it('marks an absent error reason as a local fallback without changing equal server text', async () => {
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns');
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [{ ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 0 } }], range: RANGE, useOrderBy: true };
        try {
            schema.mockRejectedValueOnce(undefined).mockRejectedValueOnce(new Error('Series data request failed.'));
            const local = await seriesDataApi.fetchSeriesRows(query);
            expect(local?.[0].error).toMatchObject({ message: 'Series data request failed.', queryLocal: { key: 'fallback' } });
            await i18n.changeLanguage('ko');
            expect(localizeSeriesError(local![0].error!, i18n.t.bind(i18n))).toBe('계열 데이터를 불러오지 못했습니다.');
            await i18n.changeLanguage('en');
            const server = await seriesDataApi.fetchSeriesRows(query);
            expect(server?.[0].error).toEqual({ kind: 'request-failed', message: 'Series data request failed.' });
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); await i18n.changeLanguage('en'); }
    });

    it('preserves local metadata error identity when validating an ARRAY series', async () => {
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns');
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [{ ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 0 } }], range: RANGE, useOrderBy: true };
        try {
            schema.mockRejectedValueOnce(new TableMetadataLocalError('Table columns request failed.', 'columns-failed'));
            const local = await seriesDataApi.fetchSeriesRows(query);
            expect(local?.[0].error).toMatchObject({ metadataLocal: { key: 'columns-failed' } });
            schema.mockRejectedValueOnce(new Error('Table columns request failed.'));
            const server = await seriesDataApi.fetchSeriesRows(query);
            expect(server?.[0].error).toEqual({ kind: 'request-failed', message: 'Table columns request failed.' });
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); }
    });

    it('marks invalid SQL identifiers locally while preserving the exact name and server text', async () => {
        const message = 'SQL tag name column is missing a name: A..B';
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [{ ...SERIES, sourceColumns: { ...SERIES.sourceColumns, name: 'A..B' } }], range: RANGE, useOrderBy: true };
        const local = await seriesDataApi.fetchSeriesRows(query);
        expect(local?.[0].error).toMatchObject({ message, local: { key: 'invalid-identifier', label: 'tag-column', identifier: 'A..B' } });
        try {
            await i18n.changeLanguage('ko');
            expect(localizeSeriesError(local![0].error!, i18n.t.bind(i18n))).toBe('SQL 태그 이름 열에 이름이 빠졌습니다: A..B');
        } finally { await i18n.changeLanguage('en'); }
        expect(mockedRequest).not.toHaveBeenCalled();
        const validQuery: SeriesRowsQuery = { kind: 'raw', seriesList: [SERIES], range: RANGE, useOrderBy: true };
        mockedRequest.mockResolvedValue({ success: false, reason: message });
        const server = await seriesDataApi.fetchSeriesRows(validQuery);
        expect(server?.[0].error).toEqual({ kind: 'request-failed', message });
    });

    it('marks only schema validation errors as local while preserving identical server errors', async () => {
        const message = 'The selected value column is no longer an ARRAY.';
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns');
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [{ ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 2 } }], range: RANGE, useOrderBy: true };
        try {
            schema.mockResolvedValueOnce([{ name: 'VALUE', type: 8, flag: 0 }]);
            const local = await seriesDataApi.fetchSeriesRows(query);
            expect(local?.[0].error).toEqual({ kind: 'request-failed', message, local: { key: 'not-array' } });
            schema.mockRejectedValueOnce(new Error(message));
            const server = await seriesDataApi.fetchSeriesRows(query);
            expect(server?.[0].error).toEqual({ kind: 'request-failed', message });
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); }
    });

    it.each([
        [{ arrayType: 8, arrayIndex: 0 }, 'invalid-type', 'Invalid ARRAY column type.'],
        [{ arrayType: 145 }, 'missing-element', 'Select an ARRAY element before querying.'],
        [{ arrayIndex: 0, jsonKey: 'x' }, 'array-with-json', 'An ARRAY element cannot also select a JSON key.'],
        [{ arrayIndex: -1 }, 'invalid-index', 'Array element index is outside the declared length.'],
    ])('classifies local ARRAY source validation without issuing a query', async (source, key, message) => {
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [{ ...SERIES, sourceColumns: { ...SERIES.sourceColumns, ...source } }], range: RANGE, useOrderBy: true };
        const result = await seriesDataApi.fetchSeriesRows(query);
        expect(result?.[0].error).toEqual({ kind: 'request-failed', message, local: { key } });
        expect(mockedRequest).not.toHaveBeenCalled();
    });

    it('uses the declared ARRAY length when classifying an out-of-range element', async () => {
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([{ name: 'VALUE', type: 145, flag: 0, arrayMetadata: { kind: 'array', elementType: 8, cardinality: 2 } }]);
        const query: SeriesRowsQuery = { kind: 'raw', seriesList: [{ ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 2 } }], range: RANGE, useOrderBy: true };
        try {
            const result = await seriesDataApi.fetchSeriesRows(query);
            expect(result?.[0].error).toEqual({ kind: 'request-failed', message: 'Array element index is outside the declared length.', local: { key: 'invalid-index' } });
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); }
    });

    it.each<{
        query: SeriesRowsQuery;
        expectedMetadataKind: 'raw' | 'calculated';
    }>([
        {
            query: {
                kind: 'raw',
                seriesList: [SERIES],
                range: RANGE,
                useOrderBy: true,
            },
            expectedMetadataKind: 'raw',
        },
        {
            query: {
                kind: 'sampled-raw',
                seriesList: [SERIES],
                range: RANGE,
                sampleCount: 10,
                useOrderBy: true,
            },
            expectedMetadataKind: 'raw',
        },
        {
            query: {
                kind: 'calculated',
                seriesList: [SERIES],
                range: RANGE,
                interval: {
                    IntervalType: TimeUnit.Second,
                    IntervalValue: 1,
                },
                rowLimit: 100,
                rollupTables: {},
            },
            expectedMetadataKind: 'calculated',
        },
    ])(
        'dispatches a $query.kind query to its row strategy',
        async ({ query, expectedMetadataKind }) => {
            const result = await seriesDataApi.fetchSeriesRows(query);

            expect(result?.[0]).toMatchObject({
                seriesKey: SERIES.key,
                data: [[50, 1]],
                metadata: { kind: expectedMetadataKind },
            });
            expect(mockedRequest).toHaveBeenCalledTimes(1);
        },
    );

    it.each<{
        label: string;
        query: SeriesRowsQuery;
        expectedInRangeHint: string;
    }>([
        {
            label: 'raw',
            query: {
                kind: 'raw',
                seriesList: [SERIES],
                range: { start: 0, end: seriesDataApi.rawRowLimit },
                useOrderBy: false,
            },
            expectedInRangeHint: 'SELECT /*+ SCAN_FORWARD(TAG) */',
        },
        {
            label: 'sampled raw',
            query: {
                kind: 'sampled-raw',
                seriesList: [SERIES],
                range: { start: 0, end: seriesDataApi.rawRowLimit },
                sampleCount: 10,
                useOrderBy: false,
            },
            expectedInRangeHint:
                'SELECT /*+ SAMPLING(10) SCAN_FORWARD(TAG) */',
        },
    ])('keeps the earliest $label rows when the limit is exceeded', async ({
        query,
        expectedInRangeHint,
    }) => {
        const limit = seriesDataApi.rawRowLimit;
        const beforeRow = [-1, -1];
        const insideRows = Array.from(
            { length: limit + 1 },
            (_, timestamp) => [timestamp, timestamp],
        );
        const afterRow = [limit + 1, limit + 1];
        mockedRequest.mockResolvedValue({
            success: true,
            data: {
                rows: [beforeRow, ...insideRows, afterRow],
                columns: [],
            },
        });

        const result = await seriesDataApi.fetchSeriesRows(query);

        const requestUrl = mockedRequest.mock.calls[0][0].url as string;
        const sql = decodeURIComponent(requestUrl);
        expect(sql).toContain(expectedInRangeHint);
        expect(sql.match(/SCAN_FORWARD\(TAG\)/g)).toHaveLength(2);
        expect(result?.[0]).toMatchObject({
            metadata: { kind: 'raw', isLimitReached: true },
        });
        expect(result?.[0].data).toHaveLength(limit);
        expect(result?.[0].data[0]).toEqual(insideRows[0]);
        expect(result?.[0].data[limit - 1]).toEqual(insideRows[limit - 1]);
        expect(result?.[0].data).not.toContainEqual(insideRows[limit]);
        expect(result?.[0].data).not.toContainEqual(beforeRow);
        expect(result?.[0].data).not.toContainEqual(afterRow);
    });

    it('retains surrounding raw anchor rows when the limit is not reached', async () => {
        const rows = [[-1, 0], [50, 1], [101, 2]];
        mockedRequest.mockResolvedValue({
            success: true,
            data: { rows, columns: [] },
        });

        const result = await seriesDataApi.fetchSeriesRows({
            kind: 'raw',
            seriesList: [SERIES],
            range: RANGE,
            useOrderBy: true,
        });

        expect(result?.[0]).toMatchObject({
            data: rows,
            metadata: { kind: 'raw', isLimitReached: false },
        });
    });

    it('keeps the leading calculated bucket inside the requested range', async () => {
        mockedRequest.mockResolvedValue({
            success: true,
            data: {
                rows: [[-5, 10.5], [90, 20.5]],
                columns: [],
            },
        });

        const result = await seriesDataApi.fetchSeriesRows({
            kind: 'calculated',
            seriesList: [SERIES],
            range: RANGE,
            interval: {
                IntervalType: TimeUnit.Second,
                IntervalValue: 1,
            },
            rowLimit: 100,
            rollupTables: {},
        });

        expect(result?.[0].data).toEqual([[0, 10.5], [90, 20.5]]);
    });
});

describe('seriesDataApi.fetchSeriesFullRange', () => {
    beforeEach(() => {
        mockedRequest.mockReset();
    });

    it.each([
        new SeriesRangeLocalError('range/empty', { key: 'no-data' }),
        new SeriesRangeLocalError('range/rows', { key: 'malformed' }),
        new LocalQueryError('query/rows', 'malformed'),
    ])('does not scan the source table after a structured answer %s', async error => {
        mockedRequest.mockRejectedValue(error);
        await expect(seriesDataApi.fetchSeriesFullRange([SERIES])).rejects.toBeInstanceOf(SeriesRangeLocalError);
        expect(decodeURIComponent(mockedRequest.mock.calls[0][0].url)).toContain('V$TAG_STAT');
        expect(mockedRequest).toHaveBeenCalledTimes(1);
    });

    it.each(['Data does not exist.', 'Series full-range response contained malformed rows.'])('leaves a legacy server answer verbatim without retrying %s', async reason => {
        mockedRequest.mockResolvedValue({ success: false, reason });
        const error = await seriesDataApi.fetchSeriesFullRange([SERIES]).catch(error => error);
        expect(error).not.toBeInstanceOf(SeriesRangeLocalError);
        expect(error.message).toBe(`TAG.TEMPERATURE: ${reason}`);
        expect(mockedRequest).toHaveBeenCalledTimes(1);
    });

    it.each([
        new LocalQueryError('Data does not exist.', 'request'),
        new SeriesRangeLocalError('Data does not exist.', { key: 'request' }),
    ])('retries a typed request failure even when its diagnostic matches a legacy answer %s', async error => {
        mockedRequest.mockRejectedValueOnce(error)
            .mockResolvedValueOnce({ success: true, data: { rows: [[0, 1000000]] } });
        await expect(seriesDataApi.fetchSeriesFullRange([SERIES])).resolves.toEqual({ start: 0, end: 1 });
        expect(mockedRequest).toHaveBeenCalledTimes(2);
        expect(decodeURIComponent(mockedRequest.mock.calls[1][0].url)).not.toContain('V$TAG_STAT');
    });

    it('checks missing tags and incompatible axis kinds without querying', async () => {
        const noTag = await seriesDataApi.fetchSeriesFullRange([{ ...SERIES, sourceTagName: '' }]).catch(reason => reason);
        expect(noTag).toMatchObject({ rangeLocal: { key: 'missing-tag' }, message: 'TAG.<missing tag>: Series tag is missing.' });
        const mixed = await seriesDataApi.fetchSeriesFullRange([SERIES, NUMERIC_SERIES]).catch(reason => reason);
        expect(mixed).toMatchObject({ rangeLocal: { key: 'mixed-axis' } });
        const empty = await seriesDataApi.fetchSeriesFullRange([]).catch(reason => reason);
        expect(empty).toMatchObject({ rangeLocal: { key: 'empty-series' } });
        expect(mockedRequest).not.toHaveBeenCalled();
    });

    it('marks locally missing series values while keeping the original names and avoiding SQL', async () => {
        const missing = { ...SERIES, table: '' };
        const error = await seriesDataApi.fetchSeriesFullRange([missing]).catch(reason => reason);
        expect(error).toBeInstanceOf(SeriesRangeLocalError);
        expect(error.message).toBe('<missing table>.TEMPERATURE: Series table is missing.');
        await i18n.changeLanguage('ko');
        try { expect(localizeSeriesError(error, i18n.t.bind(i18n))).toBe('<missing table>.TEMPERATURE: 계열 테이블이 없습니다.'); }
        finally { await i18n.changeLanguage('en'); }
        expect(mockedRequest).not.toHaveBeenCalled();
    });

    it('marks malformed range responses locally while keeping equal server reasons unchanged', async () => {
        mockedRequest.mockResolvedValue({ success: true, data: { rows: [['bad', 9]] } });
        const local = await seriesDataApi.fetchSeriesFullRange([SERIES]).catch(error => error);
        expect(local).toBeInstanceOf(SeriesRangeLocalError);
        expect(local.message).toBe('TAG.TEMPERATURE: Series full-range response contained malformed rows.');
        await i18n.changeLanguage('ko');
        try { expect(localizeSeriesError(local, i18n.t.bind(i18n))).toBe('TAG.TEMPERATURE: 계열 전체 범위 응답의 행 형식이 올바르지 않습니다.'); }
        finally { await i18n.changeLanguage('en'); }
        mockedRequest.mockResolvedValue({ success: false, reason: 'Series full-range response contained malformed rows.' });
        const server = await seriesDataApi.fetchSeriesFullRange([SERIES]).catch(error => error);
        expect(server).not.toBeInstanceOf(SeriesRangeLocalError);
        expect(server.message).toBe('TAG.TEMPERATURE: Series full-range response contained malformed rows.');
    });

    it('marks a missing full-range error reason as local while keeping the series name', async () => {
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockRejectedValue(undefined);
        const series = { ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 0 } };
        try {
            const error = await seriesDataApi.fetchSeriesFullRange([series]).catch(reason => reason);
            expect(error).toBeInstanceOf(SeriesRangeLocalError);
            expect(error.message).toBe('TAG.TEMPERATURE: Series full-range request failed.');
            await i18n.changeLanguage('ko');
            expect(localizeSeriesError(error, i18n.t.bind(i18n))).toBe('TAG.TEMPERATURE: 계열 전체 범위를 불러오지 못했습니다.');
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); await i18n.changeLanguage('en'); }
    });

    it('preserves local metadata errors and the source name during range calculation', async () => {
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockRejectedValue(new TableMetadataLocalError('Table columns request failed.', 'columns-failed'));
        const series = { ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 0 } };
        try {
            const error = await seriesDataApi.fetchSeriesFullRange([series]).catch(reason => reason);
            expect(error).toBeInstanceOf(SeriesMetadataLocalError);
            await i18n.changeLanguage('ko');
            expect(localizeSeriesError(error, i18n.t.bind(i18n))).toBe('TAG.TEMPERATURE: 테이블 열을 불러오지 못했습니다.');
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); await i18n.changeLanguage('en'); }
    });

    it('preserves local error identity and source names through full-range resolution', async () => {
        const schema = jest.spyOn(tableMetadataApi, 'fetchTableColumns').mockResolvedValue([{ name: 'VALUE', type: 8, flag: 0 }]);
        const series = { ...SERIES, sourceColumns: { ...SERIES.sourceColumns, arrayIndex: 0 } };
        const report = jest.fn();
        try {
            const error = await seriesDataApi.fetchSeriesFullRange([series], report).catch((reason) => reason);
            expect(error).toBeInstanceOf(SeriesSchemaError);
            expect(error.message).toBe('TAG.TEMPERATURE: The selected value column is no longer an ARRAY.');
            expect(report).toHaveBeenCalledWith(error.message);
            await i18n.changeLanguage('ko');
            expect(localizeSeriesError(error, i18n.t.bind(i18n))).toBe('TAG.TEMPERATURE: 선택한 값 열이 더 이상 ARRAY가 아닙니다.');
            expect(mockedRequest).not.toHaveBeenCalled();
        } finally { schema.mockRestore(); await i18n.changeLanguage('en'); }
    });

    it('adds one second after a single datetime point', async () => {
        mockedRequest.mockResolvedValue({
            success: true,
            data: {
                rows: [[1_000_000_000, 1_000_000_000]],
                columns: [],
            },
        });

        await expect(seriesDataApi.fetchSeriesFullRange([SERIES])).resolves.toEqual({
            start: 1_000,
            end: 2_000,
        });
    });

    it('adds one unit after a single numeric point', async () => {
        mockedRequest.mockResolvedValue({
            success: true,
            data: {
                rows: [[0]],
                columns: [],
            },
        });

        await expect(
            seriesDataApi.fetchSeriesFullRange([NUMERIC_SERIES]),
        ).resolves.toEqual({
            start: 0,
            end: 1,
        });
    });
});
