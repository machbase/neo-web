import { clipBytes, historyErrorText, sqlHistoryText } from './sqlHistoryText';

describe('what the history keeps of a statement', () => {
    it.each([
        ["select 'not-kept',42 from t", 'select ?,? from t'],
        ["select 'a''not-kept'", 'select ?'],
        ["select 'a\\'not-kept', b", 'select ?, b'],
        ['select "not-kept", `not-kept`', 'select ?, ?'],
        ['select a /*not-kept*/ from t', 'select a   from t'],
        ['select a --not-kept\nfrom t', 'select a  from t'],
        ['select a // not-kept', 'select a'],
        ["select 'not-kept", 'select ?'],
        ['select a /* not-kept', 'select a'],
        ['select 1.5e10, .25, x*-3', 'select ?, ?, x*-?'],
        ["select '한글' from 표1 where t1.c2 = 7", 'select ? from 표1 where t1.c2 = ?'],
    ])('%s', (aSql, aText) => {
        expect(sqlHistoryText(aSql)).toEqual({ text: aText, masked: true });
    });

    it('is the statement itself when there is nothing to take out', () => {
        const sSql = 'SELECT t1.NAME, t1.TEMP FROM test1 t1\nWHERE name = :signal';
        expect(sqlHistoryText(sSql)).toEqual({ text: sSql, masked: false });
    });

    it.each(["ALTER USER sys IDENTIFIED BY manager", 'select token from t', "select 'a', Password from t"])('is nothing for %s', (aSql) => {
        expect(sqlHistoryText(aSql)).toEqual({ text: '', masked: true });
    });

    it('takes a long quoted text', () => {
        expect(sqlHistoryText(`select '${'x'.repeat(2_000_000)}'`).text).toBe('select ?');
    });
});

it('cuts by bytes, between characters', () => {
    expect(clipBytes('abc', 3)).toBe('abc');
    expect(clipBytes('가나다', 7)).toBe('가나…');
    expect(clipBytes('abcd', 3)).toBe('abc…');
});

it('keeps the engine code of a failure and hides the values it quotes', () => {
    expect(historyErrorText("MACHCLI-ERR-2010, Syntax error: near token ('kim' 42).")).toBe('MACHCLI-ERR-2010, Syntax error: near token (? ?).');
    expect(historyErrorText('Network Error')).toBe('Network Error');
    expect(historyErrorText('MACHCLI-ERR-1, invalid password kim')).toBe('MACHCLI-ERR-1, The statement failed.');
    expect(historyErrorText('')).toBe('');
});
