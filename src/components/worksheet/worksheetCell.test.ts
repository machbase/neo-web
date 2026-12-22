import i18n from '@/i18n';
import { getWorksheetCellIssue, getWorksheetCellLoadError } from './worksheetCell';
import { localizeWorksheetCellIssue } from './localizeWorksheetCellIssue';

describe('getWorksheetCellLoadError', () => {
    it.each([null, 'x', 7, []])('rejects a cell that is not a cell object: %j', (aCell) => {
        expect(getWorksheetCellLoadError(aCell)).toEqual(expect.any(String));
    });

    it.each([7, {}, []])('rejects contents that are not text: %j', (aContents) => {
        expect(getWorksheetCellLoadError({ id: 'c', contents: aContents })).toEqual(expect.any(String));
    });

    it.each([{ id: 'c', contents: '# text' }, { id: 'c', contents: '' }, { id: 'c' }, { id: 'c', contents: null }])('accepts %j', (aCell) => {
        expect(getWorksheetCellIssue(aCell)).toBeUndefined();
        expect(getWorksheetCellLoadError(aCell)).toBeUndefined();
    });
});

it('localizes each invalid value without changing the original reason or cell', async () => {
    await i18n.changeLanguage('ko');
    try {
        const cases: Array<[unknown, string, string]> = [
            [null, 'the cell is null, not a cell', '셀이 null이며 올바른 셀이 아닙니다'],
            [[], 'the cell is a list, not a cell', '셀이 목록이며 올바른 셀이 아닙니다'],
            ['x', 'the cell is a string, not a cell', '셀이 문자열이며 올바른 셀이 아닙니다'],
            [{ contents: 7 }, 'its contents are a number, not text', '내용이 숫자이며 텍스트가 아닙니다'],
            [{ contents: {} }, 'its contents are an object, not text', '내용이 객체이며 텍스트가 아닙니다'],
            [{ contents: [] }, 'its contents are a list, not text', '내용이 목록이며 텍스트가 아닙니다'],
        ];
        for (const [cell, english, korean] of cases) {
            const before = JSON.stringify(cell);
            expect(getWorksheetCellLoadError(cell)).toBe(english);
            expect(localizeWorksheetCellIssue(getWorksheetCellIssue(cell), i18n.t.bind(i18n))).toBe(korean);
            expect(JSON.stringify(cell)).toBe(before);
        }
    } finally { await i18n.changeLanguage('en'); }
});
