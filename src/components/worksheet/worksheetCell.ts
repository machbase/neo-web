/**
 * Why a saved worksheet cell cannot be shown, or undefined when it can (#1547).
 *
 * A cell the editor cannot use — not an object, or text that is not text — used to throw inside
 * the editor and, before the cell boundaries, took the app down. Known up front, it is shown as an
 * error card straight away and nothing has to be thrown (or logged) for it. The cell stays in the
 * sheet as saved.
 */
export type WorksheetCellValueKind =
    | 'null'
    | 'list'
    | 'object'
    | 'string'
    | 'number'
    | 'boolean'
    | 'undefined'
    | 'bigint'
    | 'symbol'
    | 'function';

export type WorksheetCellIssue = {
    code: 'invalid-cell' | 'invalid-content';
    valueKind: WorksheetCellValueKind;
};

const valueKindOf = (aValue: unknown): WorksheetCellValueKind =>
    aValue === null ? 'null' : Array.isArray(aValue) ? 'list' : typeof aValue;

const describe = (kind: WorksheetCellValueKind): string =>
    kind === 'null' ? 'null' : kind === 'list' ? 'a list' : kind === 'object' ? 'an object' : `a ${kind}`;

export const getWorksheetCellIssue = (aCell: unknown): WorksheetCellIssue | undefined => {
    if (aCell === null || typeof aCell !== 'object' || Array.isArray(aCell)) {
        return { code: 'invalid-cell', valueKind: valueKindOf(aCell) };
    }
    const sContents = (aCell as { contents?: unknown }).contents;
    if (sContents !== undefined && sContents !== null && typeof sContents !== 'string') {
        return { code: 'invalid-content', valueKind: valueKindOf(sContents) };
    }
    return undefined;
};

export const getWorksheetCellLoadError = (aCell: unknown): string | undefined => {
    const issue = getWorksheetCellIssue(aCell);
    if (!issue) return undefined;
    const value = describe(issue.valueKind);
    return issue.code === 'invalid-cell'
        ? `the cell is ${value}, not a cell`
        : `its contents are ${value}, not text`;
};
