import { getChartRequestFailureDetails } from '@/utils/fileRequestResult';
import { TqlCsvParser, tqlCsvColumnTypes } from '@/utils/tqlCsvParser';
import { DetermineTqlResultType, E_TQL_SCR, TqlResType } from '@/utils/TQL/TqlResParser';
import type { SqlDiagnostic } from '@/components/sql/sqlDiagnostic';

/** Rows with the names of their columns, whatever they came from. */
export interface TableData {
    columns: readonly string[];
    types: readonly string[];
    rows: readonly (readonly unknown[])[];
    /** The columns have no names of their own: these stand in for them, and are not written to a file. */
    isNameless?: boolean;
}

/** What a TQL script made (#1610). */
export type TqlOutput =
    | { kind: 'table'; table: TableData }
    /** A CSV has no word on whether its first row is the names. */
    | { kind: 'csv'; rows: readonly (readonly unknown[])[]; isHeaded: boolean }
    | { kind: 'visual' | 'markdown' | 'html' | 'text'; data: any }
    | { kind: 'failed'; reason: SqlDiagnostic };

/** Whether the script asks its CSV for a row of names. */
export const isHeadedCsv = (aScript: string) =>
    /\bCSV\s*\([\s\S]*\b(?:header|heading)\s*\(\s*true\s*\)/.test(aScript.replace(/^\s*(?:\/\/|#|--).*$/gm, ''));

const isRows = (aRows: unknown): aRows is unknown[][] => Array.isArray(aRows) && aRows.every(Array.isArray);

const KINDS: Partial<Record<TqlResType, 'visual' | 'markdown' | 'html'>> = { [TqlResType.VISUAL]: 'visual', [TqlResType.MRK]: 'markdown', [TqlResType.XHTML]: 'html' };

/** Reads the answer of a run; the request layer answers a failure too. */
export const tqlOutput = (aScript: string, aAnswer: any): TqlOutput => {
    const sBody = aAnswer?.data;
    if (aAnswer?.status !== 200 || sBody?.success === false) {
        const sFailure = getChartRequestFailureDetails(aAnswer);
        return { kind: 'failed', reason: sFailure && !sFailure.fallbackUsed ? sFailure.reason : { kind: 'request-failed' } };
    }
    const sData = sBody?.data;
    if (Array.isArray(sData?.columns) && isRows(sData.rows)) return { kind: 'table', table: { columns: sData.columns.map(String), types: sData.types ?? [], rows: sData.rows } };
    const { parsedType, parsedData } = DetermineTqlResultType(E_TQL_SCR.TQL, { status: aAnswer.status, headers: aAnswer.headers, data: sBody, text: aAnswer.request?.response });
    if (parsedType === TqlResType.CSV) return { kind: 'csv', rows: TqlCsvParser(parsedData)[0], isHeaded: isHeadedCsv(aScript) };
    return { kind: KINDS[parsedType] ?? 'text', data: KINDS[parsedType] ? parsedData : String(parsedData ?? '') };
};

/** A name for every column: an empty one, and one that is there already, cannot be told apart. */
export const tableOfCsv = (aRows: readonly (readonly unknown[])[], aIsHeaded: boolean): TableData => {
    const sRows = aIsHeaded ? aRows.slice(1) : aRows;
    const sCount = aRows.reduce((aMost, aRow) => Math.max(aMost, aRow.length), 0);
    const columns = Array.from({ length: sCount }, (_, i) => (aIsHeaded ? String(aRows[0]?.[i] ?? '') : `column${i}`));
    return { columns, types: tqlCsvColumnTypes(sRows as unknown[][]), rows: sRows, ...(aIsHeaded ? {} : { isNameless: true }) };
};
