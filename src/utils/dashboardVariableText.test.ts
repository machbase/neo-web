import { literalReplacement, normalizeTypedFilterSql, variableKeyRegExp, variableMatcher } from './dashboardVariableText';
import { replaceVariablesInTql } from './TqlVariableReplacer';
import { VariableParser } from './DashboardQueryParser';
import { VariableParser as PublicVariableParser } from '../public-dashboard/utils/DashboardQueryParser';
import SCRIPT from './TqlGenerator/MAP/SCRIPT';
import { TqlChartParser } from './DashboardTqlChartParser';

const time = { interval: { IntervalType: 'min', IntervalValue: 10 }, start: 1700000000000, end: 1700003600000 };
const variable = (key: string, value: string) => ({ id: key, label: key, key, type: 'SELECT', use: { id: 'u', type: 'CSV', value }, valueList: [{ id: 'u', type: 'CSV', value }] }) as any;

describe('matching a registered name at a formula cursor', () => {
    const { matchAt } = variableMatcher([
        { key: 'A-B', value: 'short' }, { key: 'A-B-C', value: 'long' }, { key: 'A-B-C', value: 'duplicate' },
        { key: '12--K.x', value: 'A-B' }, { key: 'rate', value: '5' },
    ]);
    test('prefers the longest complete name, falling back only at a valid boundary', () => {
        expect(matchAt('D*A-B-C-A-B', 2)).toEqual({ key: 'A-B-C', value: 'long', end: 7 });
        expect(matchAt('D*A-B-CC', 2)).toEqual({ key: 'A-B', value: 'short', end: 5 });
        expect(matchAt('D*A-B-C (1)', 2)?.key).toBe('A-B');
        expect(matchAt('D*12--K.x', 2)).toEqual({ key: '12--K.x', value: 'A-B', end: 9 });
        expect(matchAt('D*12--K.x', 0)).toBeUndefined();
    });
    test.each(['Xrate', '값rate', '.rate', '$rate', 'rate9', 'rate값', 'rate.x', 'rate$', 'rate  (1)'])('protects %s', text => {
        expect(matchAt(text, text.indexOf('rate'))).toBeUndefined();
    });
});

test('only ordinary typed filter values use double quotes for string selections', () => {
    const vars = variableMatcher([{ key: '{{kind}}', value: "O'Brien" }]);
    const sql = '"{{kind}}" = "{{kind}}" AND VALUE IN ("{{kind}}", "{{kind}}")';
    expect(vars.sql(sql)).toBe(`"O'Brien" = "O'Brien" AND VALUE IN ("O'Brien", "O'Brien")`);
    expect(variableMatcher([]).sql(sql, true, vars.replace)).toBe(`"{{kind}}" = 'O''Brien' AND VALUE IN ('O''Brien', 'O''Brien')`);
});

test.each(['=', '!=', '<>', '<', '<=', '>', '>=', 'LIKE', 'NOT ILIKE', 'REGEXP', 'RLIKE'])('typed %s takes a literal even across a comment', operator => {
    const sql = `"V""ALUE" ${operator} /* AND ( */ "a""b"`;
    expect(normalizeTypedFilterSql(sql)).toBe(`"V""ALUE" ${operator} /* AND ( */ 'a''b'`);
    expect(normalizeTypedFilterSql(sql, true)).toBe(sql);
});

test.each([
    ['NOT ("NAME" = "A") OR "NOTE" = "B"', `NOT ("NAME" = 'A') OR "NOTE" = 'B'`],
    ['"NAME" = "A" AND "VALUE" = "B"', `"NAME" = 'A' AND "VALUE" = 'B'`],
    ['VALUE BETWEEN (("a")) AND ("z") AND "NAME" = "A"', `VALUE BETWEEN (('a')) AND ('z') AND "NAME" = 'A'`],
    ['VALUE IN (("a"), ("b", "c"))', "VALUE IN (('a'), ('b', 'c'))"],
    ['VALUE LIKE "prefix" || "%"', "VALUE LIKE 'prefix' || '%'"],
    ['VALUE = LOWER("IDLE")', "VALUE = LOWER('IDLE')"],
    ['VALUE = CONCAT("a","b")', "VALUE = CONCAT('a','b')"],
    ['VALUE = LOWER("A") || ("B" || "C") AND LOWER("NAME") = "a"', `VALUE = LOWER('A') || ('B' || 'C') AND LOWER("NAME") = 'a'`],
    ['VALUE BETWEEN CONCAT("a", "b") AND "z" OR "NAME" = "A"', `VALUE BETWEEN CONCAT('a', 'b') AND 'z' OR "NAME" = 'A'`],
    ['VALUE = "a" + "b" - "c" * "d" / "e" % "f", "NAME" = "A"', `VALUE = 'a' + 'b' - 'c' * 'd' / 'e' % 'f', "NAME" = 'A'`],
    ['COALESCE("VALUE", "NAME") = "A"', `COALESCE("VALUE", "NAME") = 'A'`],
])('tracks the role of quotes through the whole predicate %s', (sql, expected) => {
    expect(normalizeTypedFilterSql(sql)).toBe(expected);
});

test('only registered placeholders can contain SQL delimiters and comments stay opaque', () => {
    const matcher = variableMatcher([{ key: "{{O'Brien}}", value: "O'Neil" }, { key: '{{a--b}}', value: '5' }, { key: '{{a/*b*/c}}', value: '6' }]);
    const comments = '-- "NAME" {{a--b}}\n/* AND "VALUE" {{a--b}} */';
    const input = `VALUE = '{{O'Brien}}' AND READING > {{a--b}} + {{a/*b*/c}} ${comments}`;
    expect(matcher.sql(input, true)).toBe(`VALUE = 'O''Neil' AND READING > 5 + 6 ${comments}`);
    expect(matcher.sql('"VALUE" = "NAME"')).toBe('"VALUE" = "NAME"');
    expect(matcher.sql("NOTE = 'unrelated -- /* */'")).toBe("NOTE = 'unrelated -- /* */'");
});

test('legacy apostrophes and an inserted pair of double quotes survive a second filter read', () => {
    const input = `"NAME" = "A" AND VALUE IN ('O""Neil', "{{kind}}", "NAME")`;
    const resolved = variableMatcher([{ key: '{{kind}}', value: 'a""b' }]).sql(input, true);
    expect(resolved).toBe(`"NAME" = 'A' AND VALUE IN ('O''Neil', 'a\\""b', 'NAME')`);
    expect(normalizeTypedFilterSql(resolved)).toBe(resolved);
    expect(normalizeTypedFilterSql(input, true)).toBe(input);
});

describe('variableKeyRegExp (#1558)', () => {
    test.each(['{{a(b}}', '{{a[b}}', '{{a+}}', '{{a.b}}', '{{a*b?}}', '{{a|b}}', '{{a^b$}}', '{{a\\b}}'])('%s compiles and matches only itself', (key) => {
        expect(() => variableKeyRegExp(key)).not.toThrow();
        expect(`x ${key} y`.replaceAll(variableKeyRegExp(key), 'V')).toBe('x V y');
    });

    test('a regex-looking name no longer matches other names', () => {
        expect('{{aaa}} {{axb}}'.replace(variableKeyRegExp('{{a+}}'), 'V')).toBe('{{aaa}} {{axb}}');
        expect('{{axb}}'.replace(variableKeyRegExp('{{a.b}}'), 'V')).toBe('{{axb}}');
    });
});

describe('literalReplacement (#1558)', () => {
    test.each(['a$&b', "a$'b", 'a$`b', 'a$1b', 'a$$b', 'plain'])('%s is inserted as typed', (value) => {
        expect('[X]'.replace('X', literalReplacement(value))).toBe(`[${value}]`);
    });
});

describe.each([
    ['editor', replaceVariablesInTql, VariableParser],
    ['public', replaceVariablesInTql, PublicVariableParser],
])('%s variable substitution (#1558)', (_, replace, parse) => {
    test('ordinary variables are replaced as before', () => {
        expect(replace("NAME = '{{tag}}' AND {{period}}", [variable('{{tag}}', 'sine-a')], time as any)).toBe("NAME = 'sine-a' AND 10m");
    });

    test('a name with ( or [ no longer throws and is replaced', () => {
        expect(() => parse([variable('{{a(b}}', 'x'), variable('{{a[b}}', 'y')], time as any)).not.toThrow();
        expect(replace('{{a(b}}-{{a[b}}', [variable('{{a(b}}', 'x'), variable('{{a[b}}', 'y')], time as any)).toBe('x-y');
    });

    test.each(['roll-$&', "a$'b", 'a$1b', 'a$$b'])('value %s is inserted as typed', (value) => {
        expect(replace("NAME = '{{tag}}'", [variable('{{tag}}', value)], time as any)).toBe(`NAME = '${value}'`);
    });
});

describe.each([
    ['editor', '/web/ui/', '/web/api/tql'],
    ['public', '/web/ui/board/A.dsh', '/db/tql'],
])('%s SCRIPT request body (#1558)', (_, path, endpoint) => {
    test('a body with $& $\' $1 is kept as typed', () => {
        const body = JSON.stringify("SQL(\"SELECT '$&' , '$1', 'it$'s' FROM T\")");
        const previous = window.location.href;
        try {
            window.history.replaceState(null, '', path);
            const script = SCRIPT.RequestDoQuick(body);
            expect(script).toContain(body);
            expect(script).toContain(window.location.origin + endpoint);
        } finally {
            window.history.replaceState(null, '', previous);
        }
    });
});

function useBoardPath(surface: string) {
    const previous = window.location.href;
    beforeEach(() => window.history.replaceState(null, '', surface === 'public' ? '/web/ui/board/A.dsh' : '/web/ui/'));
    afterEach(() => window.history.replaceState(null, '', previous));
}

describe.each(['editor', 'public'])('%s TQL chart parameters (#1558)', surface => {
    useBoardPath(surface);
    const interval = { IntervalType: 'min', IntervalValue: 10 };
    const chart = (name: string) => ({ path: '/a.tql', params: [{ name, value: 'tag' }] });

    test('a CSV key only replaces whole words on either side of a parameter', () => {
        const vars = [variable('id', '17'), variable('{{id}}', '17'), variable('CSV_TAG', 'ok'), variable('온도', '24')];
        const parse = (...pairs: string[][]) => TqlChartParser({
            path: 'trend.tql', params: pairs.map(([value, name]) => ({ value, name })),
        }, time, interval, vars);
        expect(parse(['device_id', '42'], ['type', 'grid'])).toBe('trend.tql?device_id=42&type=grid');
        expect(parse(['id', 'id'], ['x', 'device_{{id}}'], ['y', 'CSV_TAG'])).toBe('trend.tql?17=17&x=device_17&y=ok');
        expect(parse(['장치id', '평균온도'], ['id', '온도'], ['x', '장치_{{id}}'])).toBe('trend.tql?장치id=평균온도&17=24&x=장치_17');
        expect(parse(['𐐀id', 'id𝟙'], ['온도𐐀', '𝟙온도'])).toBe('trend.tql?𐐀id=id𝟙&온도𐐀=𝟙온도');
    });

    test('an ordinary variable fills its parameter', () => {
        expect(TqlChartParser(chart('{{tag}}'), time, interval, [variable('{{tag}}', 'sine-a')])).toBe('/a.tql?tag=sine-a');
    });

    test('resolves both sides once, preserving raw text, duplicates and right-only time shorthand', () => {
        const params = [{ value: '{{key}}', name: '{{tag}}' }, { value: '{{key}}', name: '$period' }, { value: '$from_ms', name: '$from_ms' }];
        const vars = [variable('{{key}}', 'K{{period}}'), variable('{{tag}}', 'a$&b')];
        expect(TqlChartParser({ params }, time, interval, vars)).toBe('?K{{period}}=a$&b&K{{period}}=10m&$from_ms=1700000000000');
    });

    test('a value with $& and a name with ( are kept as typed', () => {
        expect(TqlChartParser(chart('{{tag}}'), time, interval, [variable('{{tag}}', 'a$&b')])).toBe('/a.tql?tag=a$&b');
        expect(TqlChartParser(chart('{{t(}}'), time, interval, [variable('{{t(}}', 'x')])).toBe('/a.tql?tag=x');
    });
});

// #1566 (F-39): a panel saved with an empty x-axis unit (old or hand-edited board).
describe.each(['editor', 'public'])('%s {{period}} / $period with no unit', surface => {
    useBoardPath(surface);
    test.each([
        [{ IntervalType: 'min', IntervalValue: 10 }, '10m'],
        [{ IntervalType: '', IntervalValue: 10 }, ''],
        [{ IntervalType: '', IntervalValue: '' }, ''],
    ])('%o gives %p', (interval, expected) => {
        expect(replaceVariablesInTql("'{{period}}'", [], { ...time, interval } as any)).toBe(`'${expected}'`);
        expect(TqlChartParser({ path: '/a.tql', params: [{ name: '$period', value: 'p' }] }, time, interval as any, [])).toBe(`/a.tql?p=${expected}`);
    });
});

test('variables are consumed once in raw text and TQL parameters', () => {
    const vars = [variable('', 'bad'), variable('CSV', 'short'), variable('CSV_TAG', 'ok'), variable('CSV_TAG', 'bad'),
        variable('{{long_variable}}', '{{to_ms}}'), variable('{{tag(}}', "$& $' $1 $$")];
    const input = 'CSV_TAG {{long_variable}} {{tag(}}';
    expect(replaceVariablesInTql(input, vars, time)).toBe("ok {{to_ms}} $& $' $1 $$");
    const params = ['CSV_TAG', '{{long_variable}}', '$from', '$to', '{{from}}', '$period', '$from_ms', '$to_ms'].map(name => ({ value: 'p', name }));
    expect(TqlChartParser({ params }, time, time.interval, vars)).toBe('?p=ok&p={{to_ms}}&p=$from&p=$to&p={{from}}&p=10m&p=1700000000000&p=1700003600000');
});
