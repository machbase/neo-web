import { analysisCells, chartTql, type WorksheetSource } from '../catalog/analysisWorksheet';
import { toolFields } from './openInTool';

const source = (aFields: Partial<WorksheetSource> = {}): WorksheetSource => ({
    table: { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '7', kind: 'TAG', readable: true },
    schema: {
        columns: [
            { name: 'NAME', type: 'VARCHAR(80)', flag: 0, role: '', numeric: false, meta: false },
            { name: 'VALUE', type: 'DOUBLE', flag: 0, role: '', numeric: true, meta: false },
        ],
        indexes: [],
        listed: [
            ['NAME', 5, 80, 0, 0],
            ['TIME', 6, 8, 1, 0],
            ['VALUE', 20, 8, 2, 0],
        ],
        tag: 'NAME',
        axis: { column: 'TIME', kind: 'time' },
    },
    tags: ["it's `a`", 'b'],
    value: 'VALUE',
    range: [0, 3_600_000],
    known: [undefined, undefined],
    ...aFields,
});
const DISTANCE = source({ schema: { ...source().schema, listed: [['KM', 20, 8, 1, 0]], axis: { column: 'KM', kind: 'distance' } }, range: [0.5, 100.5] });

it('opens the rows in the SQL editor', () => {
    expect(toolFields('sql', source())!.code).toMatch(/^SELECT NAME, VALUE\nFROM MACHBASEDB\.SYS\.VIB\nWHERE NAME IN \('it''s `a`', 'b'\)/);
    // cut off at the limit, it is the oldest rows of all the tags that go, not the last tag
    expect(toolFields('sql', source())!.code).toMatch(/\nORDER BY \w+ DESC, NAME\nLIMIT 1000;$/);
});

it('opens a worksheet with text, a chart and the rows', () => {
    const { sheet } = toolFields('wrk', source()) as { sheet: { type: string }[] };
    expect(sheet.map(({ type }) => type)).toEqual(['mrk', 'tql', 'sql']);
});

it('draws one line for each tag, on the axis the table has', () => {
    const sTql = chartTql(source({ tags: ['a', 'b'] }));
    expect(sTql).toContain("SQL(`SELECT DATE_BIN('second', 15, TIME) AS AT");
    expect(sTql.match(/type: "line"/g)).toHaveLength(2);
    // a backtick in a name would end the text between backticks
    expect(chartTql(source())).toMatch(/^SQL\('/);
    expect(chartTql(DISTANCE)).toContain('FLOOR(KM / 0.5) * 0.5');
});

it('opens a dashboard over the same tags and range', () => {
    const { dashboard } = toolFields('dsh', source()) as any;
    expect(dashboard.timeRange).toMatchObject({ start: 0, end: 3_600_000 });
    expect(dashboard.panels[0].blockList).toHaveLength(2);
    expect((toolFields('dsh', DISTANCE) as any).dashboard.distanceRange).toEqual({ start: 0.5, end: 100.5 });
});

it.each([
    ['time', source(), { start: 0, end: 3_600_000 }],
    ['distance', DISTANCE, { start: 0.5, end: 100.5 }],
])('opens the Tag Analyzer on the whole range of a %s, and lets it follow the board', (_kind, aSource, aRange) => {
    const { time } = (toolFields('taz', aSource) as any).panels[0];
    expect(time).toMatchObject({ useLastViewedRange: true, lastViewedRange: { mainRange: aRange, navigatorRange: aRange } });
    // a range of the panel's own would hold it still when the board's range changes
    expect(time.rangeInput).toEqual({ start: '', end: '' });
});

it('hands the Tag Analyzer the range as the board range', () => {
    expect((toolFields('taz', DISTANCE) as any).boardNumericRange).toEqual({ start: '0.5', end: '100.5' });
});

it('saves the numbers and the note, with names that would break the table escaped', () => {
    const [{ contents }] = analysisCells(source(), {
        title: 'Check',
        unit: 'mm/s',
        stats: [{ tag: 'a|b', count: 10, average: 1.5, min: 1, max: 2, deviation: 0.1, change: 0.25 }],
        note: 'Warm at *14:00*',
    });
    expect(contents).toContain('| a\\|b | 10 | 1.50 | 1 | 2 | 0.1000 | +0.2500 |');
    expect(contents).toContain('- Value: VALUE (mm/s)');
    expect(contents).toMatch(/## Notes\n\nWarm at \*14:00\*$/);
});
