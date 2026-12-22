import type { TableMetadataErrorKey } from './tableMetadataApi';
import { SeriesSchemaError, validateArrayElement, type IdentifierLabel, type SeriesSchemaErrorInfo } from '../seriesSchemaCore';

export { SeriesSchemaError, validateArrayElement, type IdentifierLabel, type SeriesSchemaErrorInfo };

export type SeriesQueryErrorInfo = { key: 'request' | 'malformed' | 'http' | 'fallback'; status?: number };

export type SeriesMetadataErrorInfo = { key: TableMetadataErrorKey; status?: number };

export type SeriesRangeErrorInfo = { key: 'request' | 'malformed' | 'http' | 'no-data' | 'empty-series' | 'mixed-axis' | 'missing-table' | 'missing-tag' | 'unusable'; status?: number };

export class SeriesMetadataLocalError extends Error {
    constructor(message: string, public readonly metadataLocal: SeriesMetadataErrorInfo, public readonly prefix?: string) { super(message); }
}

export class SeriesRangeLocalError extends Error {
    constructor(message: string, public readonly rangeLocal: SeriesRangeErrorInfo, public readonly prefix?: string) { super(message); }
}

export type SeriesErrorDetails = {
    message: string;
    local?: SeriesSchemaErrorInfo;
    queryLocal?: SeriesQueryErrorInfo;
    rangeLocal?: SeriesRangeErrorInfo;
    metadataLocal?: SeriesMetadataErrorInfo;
    prefix?: string;
};
