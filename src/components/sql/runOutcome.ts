import { getChartRequestFailureDetails } from '@/utils/fileRequestResult';
import { SQL_EDITOR_PAGE_SIZE } from '@/utils/sqlFormatter';

/**
 * `4.100208ms` from the TQL sink, as `4.1 ms` for the result footer. An unfamiliar shape is passed
 * through untouched rather than dropped — a number we cannot parse is still information.
 */
export const formatElapse = (aElapse: unknown): string => {
    const sText = String(aElapse ?? '').trim();
    const sMatch = /^([0-9]*\.?[0-9]+)\s*([a-zµ]+)$/i.exec(sText);
    if (!sMatch) return sText;
    return `${Number(sMatch[1]).toFixed(1)} ${sMatch[2]}`;
};

/** `INSERT`, `CREATE` … answer one MESSAGE cell, which is not a result set. */
export const isMessageOnly = (aSql: string, aData: { columns?: readonly string[] } | undefined) =>
    aData?.columns?.length === 1 && aData.columns[0] === 'MESSAGE' && !/^\s*(select|with)\b/i.test(aSql);

/** What the server answered, for the query history (#1610). */
export const runOutcome = (aSql: string, aResult: any) => {
    if (!aResult?.data?.success) return { status: 'failed' as const, error: getChartRequestFailureDetails(aResult)?.reason ?? 'Request failed.' };
    const sData = aResult.data.data;
    const sRows: number | undefined = isMessageOnly(aSql, sData) ? undefined : sData?.rows?.length;
    const sResponse = aResult.request?.response;
    return {
        status: 'completed' as const,
        rows: sRows,
        partial: sRows !== undefined && sRows >= SQL_EDITOR_PAGE_SIZE,
        bytes: typeof sResponse === 'string' ? new TextEncoder().encode(sResponse).length : undefined,
    };
};
