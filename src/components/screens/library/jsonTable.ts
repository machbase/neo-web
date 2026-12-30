import type { TableData } from './tqlOutput';

const isRecord = (aValue: unknown): aValue is Record<string, unknown> => typeof aValue === 'object' && aValue !== null && !Array.isArray(aValue);

/** A whole number past what this language holds stays as it was written: a time in nanoseconds is one. */
const exact = (_aKey: string, aValue: unknown, aContext?: { source?: string }) =>
    typeof aValue === 'number' && Number.isInteger(aValue) && !Number.isSafeInteger(aValue) && aContext?.source ? aContext.source : aValue;

/** The rows of a JSON that is a list of objects. invalid: it is no JSON; other: it holds something else. */
export const jsonTable = (aText: string): TableData | 'invalid' | 'other' => {
    let sValue: unknown;
    try {
        sValue = JSON.parse(aText, exact);
    } catch {
        return 'invalid';
    }
    if (!Array.isArray(sValue) || !sValue.length || !sValue.every(isRecord)) return 'other';
    const columns = [...new Set(sValue.flatMap((aRow) => Object.keys(aRow)))];
    const types = columns.map((aName) => {
        const sCells = sValue.map((aRow: Record<string, unknown>) => aRow[aName]).filter((aCell) => aCell !== null && aCell !== undefined);
        return sCells.length && sCells.every((aCell) => typeof aCell === 'number') ? 'double' : sCells.length && sCells.every((aCell) => typeof aCell === 'boolean') ? 'boolean' : 'string';
    });
    return { columns, types, rows: sValue.map((aRow: Record<string, unknown>) => columns.map((aName) => aRow[aName] ?? null)) };
};
