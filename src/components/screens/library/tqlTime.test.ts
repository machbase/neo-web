import { withTime } from './tqlTime';

const SEOUL = { format: '2006-01-02 15:04:05', zone: 'Asia/Seoul' };
const OPTIONS = "tz('Asia/Seoul'), timeformat('2006-01-02 15:04:05')";

it.each([
    ['an output with nothing in it', 'SQL(`select 1`)\nCSV()', `SQL(\`select 1\`)\nCSV(${OPTIONS})`],
    ['one that has its own: they come after, and hold', "FAKE(linspace(0,1,2))\nJSON( tz('UTC') )", `FAKE(linspace(0,1,2))\nJSON(${OPTIONS},  tz('UTC') )`],
    ['one of several lines, with comments after it', 'FAKE(csv("a"))\nMARKDOWN(\n  html(true)\n)\n// CSV()\n# JSON()', `FAKE(csv("a"))\nMARKDOWN(${OPTIONS}, \n  html(true)\n)\n// CSV()\n# JSON()`],
    ['the last, not one in a text or a script', 'SCRIPT({\n  // it\'s "one\n  $.yield("CSV(");\n})\nBOX()', `SCRIPT({\n  // it's "one\n  $.yield("CSV(");\n})\nBOX(${OPTIONS})`],
    ['one that starts with a CSV source', 'CSV(file("a.csv"))\nNDJSON()', `CSV(file("a.csv"))\nNDJSON(${OPTIONS})`],
])('tells %s how to write times', (_, aScript, aTold) => expect(withTime(aScript, SEOUL)).toBe(aTold));

it('writes only what is set, and numbers past what the page can read as text', () => {
    expect(withTime('CSV()', { format: '', zone: 'UTC' })).toBe("CSV(tz('UTC'))");
    expect(withTime('CSV()', { format: '', zone: '' })).toBe('CSV()');
    expect(withTime('CSV()', { format: 'ns', zone: '' })).toBe("CSV(timeformat('ns'))");
    expect(withTime('JSON()', { format: 'ns', zone: '' })).toBe("JSON(timeformat('ns.str'))");
});

it.each(['SQL(`select 1`)\nCHART()', 'HTML("{{ .V }}")', '', "CSV('", 'CSV(', 'CSV())'])('leaves alone what takes none, or cannot be read: %j', (aScript) =>
    expect(withTime(aScript, SEOUL)).toBeUndefined(),
);
