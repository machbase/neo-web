import { elapseText, engineTimes, isRead, isSelect, planSteps, readSource, renameTable, similarNames, tablesNamed, withoutLeadingComments } from './sqlResult';

const statement = (text: string, stmtType = '') => ({ text, stmtType, beginLine: 1, endLine: 1, isComment: false, env: {} }) as any;

describe('what a statement is', () => {
    test.each([
        ['select 1', 'select', true, true],
        ['-- note\nWITH a AS (select 1) select * from a', '', true, true],
        ['/* a */ show tables', '', true, false],
        ['insert into t values (1)', 'insert', false, false],
        ['drop table t', '', false, false],
        ['', '', false, false],
    ])('%s', (aText, aKind, aIsRead, aIsSelect) => {
        expect(isRead(statement(aText, aKind))).toBe(aIsRead);
        expect(isSelect(statement(aText, aKind))).toBe(aIsSelect);
    });

    test('only the comments in front are taken off', () => {
        expect(withoutLeadingComments("  -- a\n/* b\n */ select '--x' -- c")).toBe("select '--x' -- c");
    });
});

test('the time the server took is written short', () => {
    expect(['984.25µs', '4.100208ms', '1.25s', '1m2.5s', '', 'soon'].map(elapseText)).toEqual(['0.98 ms', '4.1 ms', '1.25 s', '62.50 s', '', 'soon']);
});

describe('EXPLAIN', () => {
    const answer = [
        [' PROJECT'],
        ['  GROUP AGGREGATE'],
        ['   TAG READ (RAW)'],
        [''],
        [' NAME COUNT ACCUM(ms) AVG(ms)'],
        [' PREPARE  1  0.055  0.055'],
        [' CURSOR_OPEN  1  3.3  3.3'],
        [' IDLE  0  0.000  0.000'],
    ];
    test('steps are set in by their level', () => {
        expect(planSteps(answer.slice(0, 3))).toEqual([
            { text: 'PROJECT', depth: 0 },
            { text: 'GROUP AGGREGATE', depth: 1 },
            { text: 'TAG READ (RAW)', depth: 2 },
        ]);
    });
    test('engine times are the longest first, without the ones that took none', () => {
        expect(engineTimes(answer)).toEqual([
            { name: 'CURSOR_OPEN', count: 1, ms: 3.3 },
            { name: 'PREPARE', count: 1, ms: 0.055 },
        ]);
        expect(engineTimes(answer.slice(0, 3))).toEqual([]);
    });
});

describe('a table that is not there', () => {
    test('tables are read from the statement, not from its literals, comments or WITH names', () => {
        expect(tablesNamed("with w as (select 1) select 'from x' from DB.SYS.VIB v join w on 1=1 -- from y\n join _T_META")).toEqual(['VIB']);
        expect(tablesNamed('select * from (select * from a)')).toEqual(['a']);
        expect(tablesNamed('insert into t values (1)')).toEqual(['t']);
    });
    test('the closest names come first, and far ones not at all', () => {
        expect(similarNames('VIBRATON', ['MOTOR', 'vibrations', 'VIBRATION', 'T'])).toEqual(['VIBRATION', 'VIBRATIONS']);
        expect(similarNames('AB', ['XY'])).toEqual([]);
    });
    test('the name is put right in that statement only, and not in its text values', () => {
        const code = "select * from vib;\nselect 'vib' from VIB\nwhere vibx = 1;";
        expect(renameTable(code, { beginLine: 2, endLine: 3 }, 'VIB', 'VIBRATION')).toBe("select * from vib;\nselect 'vib' from VIBRATION\nwhere vibx = 1;");
    });
});

describe('what a statement reads, for another tool', () => {
    test('its table, whole or not, and the texts that may be tags', () => {
        expect(readSource("select 'x' from vib -- 'no'\nwhere name in ('it''s', 'b')", 'DB1', 'AMY')).toEqual({
            database: 'DB1',
            user: 'AMY',
            table: 'VIB',
            tags: ['x', "it's", 'b'],
            noPeriod: true,
        });
        expect(readSource('select * from db2.bob.vib', 'DB1', 'AMY')).toMatchObject({ database: 'DB2', user: 'BOB', table: 'VIB' });
        expect(readSource('select 1', 'DB1', 'AMY')).toBeUndefined();
    });
    test('the period, when both its ends are numbers', () => {
        const sql = 'select * from t where time between from_timestamp(1000000000) and FROM_TIMESTAMP( 3000000000 )';
        expect(readSource(sql, 'D', 'U')).toMatchObject({ from: 1000, to: 3000 });
        expect(readSource('select * from t where time > from_timestamp(1000000000)', 'D', 'U')).toMatchObject({ noPeriod: true });
    });
});
