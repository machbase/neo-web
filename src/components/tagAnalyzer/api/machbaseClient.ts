import request from '@/api/core';
import { sqlQueryUrl } from '@/utils/queryText';
import { getErrorMessageFromValue } from '../errorMessage';
import { isPlainObject } from '../objectGuards';

export class LocalQueryError extends Error {
    constructor(message: string, readonly kind: 'request' | 'malformed' | 'http', readonly status?: number) { super(message); }
}

export type QueryResponse = {
    rows: unknown[];
    columns: unknown[] | undefined;
};

export function requestSqlQuery(sql: string, signal?: AbortSignal, loginSession?: number): Promise<unknown> {
    return request({
        loginSession,
        method: 'GET',
        url: sqlQueryUrl(sql),
        ...(signal ? { signal } : {}),
    });
}

export function parseQueryResponse(
    response: unknown,
    requestFailureMessage: string,
    malformedRowsMessage = requestFailureMessage,
): QueryResponse {
    if (!isPlainObject(response)) {
        throw new LocalQueryError(requestFailureMessage, 'request');
    }

    const responseEnvelope: QueryResponseEnvelope = response;
    const hasHttpError: boolean =
        typeof responseEnvelope.status === 'number' &&
        responseEnvelope.status >= 400;

    if (hasHttpError || responseEnvelope.success !== true) {
        const errorMessage: string | undefined =
            getResponseErrorMessage(responseEnvelope);
        if (errorMessage !== undefined) throw new Error(errorMessage);
        if (hasHttpError) throw new LocalQueryError(`Request failed (${responseEnvelope.status})`, 'http', responseEnvelope.status as number);
        throw new LocalQueryError(requestFailureMessage, 'request');
    }

    if (
        !isPlainObject(responseEnvelope.data) ||
        !Array.isArray(responseEnvelope.data.rows)
    ) {
        throw new LocalQueryError(malformedRowsMessage, 'malformed');
    }

    return {
        rows: responseEnvelope.data.rows,
        columns: Array.isArray(responseEnvelope.data.columns)
            ? responseEnvelope.data.columns
            : undefined,
    };
}

export function getUnknownErrorMessage(
    error: unknown,
    fallbackMessage: string,
): string {
    const message = getOptionalErrorMessageFromValue(error);
    return message?.trim() ? message : fallbackMessage;
}

// -------------------- Local --------------------

type QueryResponseEnvelope = {
    status?: unknown;
    statusText?: unknown;
    success?: unknown;
    data?: unknown;
    reason?: unknown;
    message?: unknown;
    error?: unknown;
};

function getResponseErrorMessage(
    response: QueryResponseEnvelope,
): string | undefined {
    return getOptionalErrorMessageFromValue(response.data) ??
        getOptionalErrorMessageFromValue({
            reason: response.reason,
            message: response.message,
            error: response.error,
        }) ??
        (typeof response.statusText === 'string'
            ? response.statusText
            : undefined);
}

function getOptionalErrorMessageFromValue(value: unknown): string | undefined {
    const message = getErrorMessageFromValue(value);
    return message && message !== '{}' ? message : undefined;
}
