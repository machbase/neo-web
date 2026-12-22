import type { STATEMENT_TYPE } from '@/utils/sqlFormatter';

/** POSITION INTERFACE */
export interface PositionType {
    column: number;
    lineNumber: number;
}
/** SELECTION INTERFACE */
export interface SelectionType {
    endColumn: number;
    endLineNumber: number;
    positionColumn: number;
    positionLineNumber: number;
    selectionStartColumn: number;
    selectionStartLineNumber: number;
    startColumn: number;
    startLineNumber: number;
}
export interface LocationType {
    position: PositionType;
    selection: SelectionType;
}
export interface SplitItemType {
    beginLine: number;
    endLine: number;
    env: STATEMENT_TYPE['env'];
    isComment: boolean;
    text: string;
    length?: number;
}

export const SqlSplitHelper = (aLocation: LocationType, aSplitList: SplitItemType[], aRunAll?: boolean): SplitItemType[] => {
    let parsedQuery: SplitItemType[] = [];
    if (aRunAll) return aSplitList?.filter((statement) => !statement?.isComment);
    // SINGLE
    if (aLocation.selection.endColumn === aLocation.selection.startColumn && aLocation.selection.endLineNumber === aLocation.selection.startLineNumber) {
        parsedQuery = aSplitList?.filter((statement: SplitItemType) => {
            if (!statement.isComment && statement.beginLine <= aLocation.selection.startLineNumber && aLocation.selection.startLineNumber <= statement.endLine) {
                return statement;
            }
        });
    }
    // MULTIPLE
    else {
        parsedQuery = aSplitList?.filter((statement: SplitItemType) => {
            if (!statement.isComment && statement.endLine >= aLocation.selection.startLineNumber && statement.beginLine <= aLocation.selection.endLineNumber) return statement;
        });
    }
    return parsedQuery;
};

/**
 * Why a run at the cursor or on a selection had nothing to run (#1606). Call it only with the
 * statements a split returned — a split that failed or was stopped says nothing about the text.
 */
export const nothingRunNotice = (aLocation: LocationType, aSplitList: SplitItemType[]): string => {
    const { startColumn, startLineNumber, endColumn, endLineNumber } = aLocation.selection;
    if (startColumn !== endColumn || startLineNumber !== endLineNumber) return 'Nothing was run: no SQL in the selection.';
    const sIsOnComment = aSplitList.some((aItem) => aItem.isComment && aItem.beginLine <= startLineNumber && startLineNumber <= aItem.endLine);
    return sIsOnComment ? 'Nothing was run: the cursor is on a comment.' : 'Nothing was run: no SQL at the cursor.';
};
