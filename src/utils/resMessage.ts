import type { TFunction } from 'i18next';

const isFailureMessage = (value: unknown): value is string => {
    if (typeof value !== 'string') return false;
    const message = value.trim();
    return message !== '' && message !== 'success';
};

/** Query failures may arrive as an HTTP response, a network error or plain text. */
export const queryFailureMessage = (response: any): string => {
    const data = response?.data;
    return [data?.reason, response?.reason, data?.message, response?.message, data, response, response?.statusText].find(isFailureMessage) ?? '';
};

/**
 * Pull a human-readable message out of a FAILED repository response.
 *
 * The repositories do not agree on where the message lands, so a fallback chain is required:
 *   - bridge.ts / timer.ts / sshKey.ts  → `errEnvelope` fills reason + data.reason + statusText
 *   - key.ts / token.ts                 → `reason` only
 *   - api.ts `shellRpcEnvelope`         → data.reason + statusText only; it deliberately leaves
 *                                         top-level `reason` UNSET (see the comment there), so a
 *                                         `res.reason`-only reader silently gets nothing for
 *                                         shell.add / shell.copy / shell.update failures.
 *
 * Success envelopes carry `reason: 'success'`, which is never a message worth showing — it is
 * filtered out so an accidental call on a success response degrades to the fallback rather than
 * printing "success" in an error toast.
 *
 * Only meaningful on failures; callers guard with `if (!res.success)`.
 */
export const resMessage = (aRes: any, aFallback: string, t?: TFunction): string => {
    if (t && typeof aRes?.rpcErrorCode === 'number') return t('common.rpc-error.error', { code: aRes.rpcErrorCode });
    const sRaw = aRes?.reason ?? aRes?.data?.reason ?? aRes?.statusText;
    return isFailureMessage(sRaw) ? sRaw.trim() : aFallback;
};

/** Keep the origin so an app fallback can follow the selected language. */
export type InlineResponseError = { kind: 'local' } | { kind: 'rpc'; code: number } | { kind: 'server'; message: string };
export const inlineResponseError = (response: unknown): InlineResponseError => {
    const code = (response as { rpcErrorCode?: number } | null)?.rpcErrorCode;
    if (typeof code === 'number') return { kind: 'rpc', code };
    const message = resMessage(response, '');
    return message ? { kind: 'server', message } : { kind: 'local' };
};

export const inlineErrorText = (error: InlineResponseError, fallback: string, t: TFunction): string => {
    if (error.kind === 'rpc') return t('common.rpc-error.error', { code: error.code });
    return error.kind === 'server' ? error.message : fallback;
};
