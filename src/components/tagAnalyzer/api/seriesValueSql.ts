import { SeriesSchemaError, validateArrayElement } from './seriesSchemaError';
import { JsonPathError, jsonValueFieldToNumericSql, toSqlValueExpressionForAggregator } from '@/utils/dashboardJsonValue';
import type { ValidatedPanelSeriesSourceColumns } from '../seriesModel';

/** One projection shared by raw data, aggregation, boundary rows and FFT. */
export function seriesValueSql(columns: ValidatedPanelSeriesSourceColumns, aggregator?: string): string {
    if (columns.arrayIndex !== undefined) {
        return validateArrayElement(columns.value, columns.arrayIndex, columns.arrayMetadata);
    }
    try {
        return aggregator
            ? toSqlValueExpressionForAggregator(columns.value, aggregator, columns.jsonKey)
            : jsonValueFieldToNumericSql(columns.value, columns.jsonKey);
    } catch (error) {
        if (error instanceof JsonPathError) throw new SeriesSchemaError(error.message, { key: 'json-path', issue: error.issue });
        throw error;
    }
}
