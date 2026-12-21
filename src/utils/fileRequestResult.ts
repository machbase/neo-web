import axios from 'axios';

export type FileRequestFailure = { reason: string; transport: boolean };
export type FileRequestFailureDetails = FileRequestFailure & { fallbackUsed: boolean };

// tag check, not instanceof: an ArrayBuffer from another realm (worker, test env) is still bytes
const isBytes = (aValue: unknown): aValue is ArrayBuffer | ArrayBufferView =>
    Object.prototype.toString.call(aValue) === '[object ArrayBuffer]' || ArrayBuffer.isView(aValue);

const hasOwn = (aValue: unknown, aKey: string) => typeof aValue === 'object' && aValue !== null && Object.prototype.hasOwnProperty.call(aValue, aKey);

/** HTTP errors on image paths carry the same Neo JSON envelope as bytes. */
export const getFileResponseBody = (response: any): any => {
    let data = response?.data ?? response;
    if (isBytes(data)) {
        try { data = new TextDecoder().decode(data as ArrayBuffer); }
        catch { return undefined; }
    }
    if (typeof data === 'string') {
        try { return JSON.parse(data); }
        catch { return data; }
    }
    return data;
};

/**
 * The request layer (src/api/core) never rejects: an HTTP error resolves to `error.response`
 * (`{ data: { success:false, reason }, status, headers }`) and a network failure resolves to the
 * AxiosError itself. Callers must therefore judge the resolved value. Returns null on success.
 *
 * - AxiosError                         → transport failure
 * - HTTP error response (has headers)  → server failure, reason from `data.reason` (an ArrayBuffer body is decoded)
 * - `{ success:false, reason }` body   → server failure
 * - ArrayBuffer / Blob / string body   → binary or text success (e.g. image move/rename)
 * - `{ success:true }`                 → success
 */
export const getFileRequestFailureDetails = (aRes: any, aFallback: string = 'Request failed.'): FileRequestFailureDetails | null => {
    if (aRes === undefined || aRes === null) return { reason: aFallback, transport: true, fallbackUsed: true };
    if (axios.isAxiosError(aRes)) return { reason: (aRes as any).message || aFallback, transport: true, fallbackUsed: !(aRes as any).message };
    if (aRes instanceof ArrayBuffer || (typeof Blob !== 'undefined' && aRes instanceof Blob) || typeof aRes === 'string') return null;
    if (hasOwn(aRes, 'headers') && hasOwn(aRes, 'status')) {
        if (typeof aRes.status === 'number' && aRes.status >= 200 && aRes.status < 300) {
            if (aRes.success === false) {
                return { reason: String(aRes.reason || aFallback), transport: false, fallbackUsed: !aRes.reason };
            }
            return null;
        }
        const sData = getFileResponseBody(aRes);
        const sReason = (sData && typeof sData === 'object' && sData.reason) || aRes.statusText || aFallback;
        return { reason: String(sReason), transport: false, fallbackUsed: !((sData && typeof sData === 'object' && sData.reason) || aRes.statusText) };
    }
    if (typeof aRes === 'object' && aRes.success === false) return { reason: String(aRes.reason || aFallback), transport: false, fallbackUsed: !aRes.reason };
    if (typeof aRes === 'object' && aRes.success === true) return null;
    // unknown object shape without a success flag — treat as success (e.g. parsed JSON file content)
    return null;
};

/** Preserve the original result shape for callers that do not need to distinguish a fallback. */
export const getFileRequestFailure = (aRes: any, aFallback: string = 'Request failed.'): FileRequestFailure | null => {
    const details = getFileRequestFailureDetails(aRes, aFallback);
    return details ? { reason: details.reason, transport: details.transport } : null;
};

/** A POST acknowledgement requires a top-level boolean `success: true` on the response body. */
export const isSuccessfulFileWrite = (response: any): boolean =>
    !getFileRequestFailure(response) && response?.success === true;

export type ChartRequestFailureDetails = { reason: string; fallbackUsed: boolean };

/**
 * Why a dashboard panel's chart request failed, or null when it can be drawn. A refused query comes
 * back as a body with `reason`, as an HTTP error, or as a transport failure; the last two used to pass
 * as a success with no chart data, so a failed Refresh left every panel blank and silent (#1565).
 */
export const getChartRequestFailureDetails = (aRes: any): ChartRequestFailureDetails | null => {
    if (aRes?.data?.reason) return { reason: String(aRes.data.reason), fallbackUsed: false };
    const details = getFileRequestFailureDetails(aRes, 'Failed to load the chart.');
    return details ? { reason: details.reason, fallbackUsed: details.fallbackUsed } : null;
};

export const getChartRequestFailureReason = (aRes: any): string | null =>
    getChartRequestFailureDetails(aRes)?.reason ?? null;

/**
 * The panel editor's message for a formula or typed query that did not pass its check run: with the
 * server's reason when the run failed, rather than the fixed sentence alone (#1566). A run that
 * succeeded but returned no row has no reason to add.
 */
export const enteredFormulaErrorDetails = (aRes?: any): ChartRequestFailureDetails | null =>
    aRes?.data?.success === true || aRes === undefined ? null : getChartRequestFailureDetails(aRes);

export const enteredFormulaError = (aRes?: any, aPrefix = 'Please check the entered formula.'): string => {
    const sReason = enteredFormulaErrorDetails(aRes)?.reason ?? null;
    return sReason ? `${aPrefix} ${sReason}` : aPrefix;
};
