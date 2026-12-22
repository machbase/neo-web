import type { JsonPathIssue } from '@/utils/dashboardJsonValue';
import { ArrayValueError, buildArrayElementSql, type ArrayColumnMetadata } from '@/utils/arrayValue';

export type IdentifierLabel = 'identifier' | 'table' | 'tag-column' | 'time-column' | 'value-column';

export type SeriesSchemaErrorInfo =
    | { key: 'json-path'; issue: JsonPathIssue }
    | { key: 'missing-column' | 'missing-element' | 'missing-metadata' | 'not-array' | 'invalid-type' | 'array-with-json' | 'invalid-index' | 'invalid-column' | 'invalid-identifier'; column?: string; label?: IdentifierLabel; identifier?: string };

export class SeriesSchemaError extends Error {
    constructor(message: string, public readonly local: SeriesSchemaErrorInfo, public readonly prefix?: string) {
        super(message);
    }
}

/** Classify errors from the shared ARRAY validator without changing its rules. */
export const validateArrayElement = (column: string, index: number, metadata?: ArrayColumnMetadata): string => {
    try {
        return buildArrayElementSql(column, index, metadata);
    } catch (error) {
        if (error instanceof ArrayValueError && (error.code === 'invalid-column' || error.code === 'invalid-index')) {
            throw new SeriesSchemaError(error.message, { key: error.code });
        }
        throw error;
    }
};
