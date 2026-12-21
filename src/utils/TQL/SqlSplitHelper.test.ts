import { LocationType, nothingRunNotice, SplitItemType } from './SqlSplitHelper';

const at = (startLineNumber: number, startColumn = 1, endLineNumber = startLineNumber, endColumn = startColumn): LocationType => ({
    position: { lineNumber: endLineNumber, column: endColumn },
    selection: {
        startLineNumber,
        startColumn,
        endLineNumber,
        endColumn,
        positionLineNumber: endLineNumber,
        positionColumn: endColumn,
        selectionStartLineNumber: startLineNumber,
        selectionStartColumn: startColumn,
    },
});
const item = (beginLine: number, endLine: number, isComment: boolean): SplitItemType => ({ beginLine, endLine, isComment, env: {}, text: '' });

// What sql.split answers for: a comment, a blank line, a comment, then a two-line SELECT.
const statements = [item(1, 1, true), item(3, 3, true), item(4, 5, false)];

test.each([
    ['a comment line', at(1), statements, 'comment'],
    ['the middle of a comment line', at(3, 4), statements, 'comment'],
    ['a blank line between comments', at(2), statements, 'cursor'],
    ['a line after everything', at(9), statements, 'cursor'],
    ['an empty editor', at(1), [], 'cursor'],
    ['a selection within a comment line', at(1, 1, 1, 5), statements, 'selection'],
    ['a selection over comment lines', at(1, 1, 3, 1), statements, 'selection'],
])('%s', (_name, location, list, notice) => {
    expect(nothingRunNotice(location, list)).toBe(notice);
});
