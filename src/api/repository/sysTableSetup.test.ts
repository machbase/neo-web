import request from '../core';
import { addOptionalColumns, setupSql, setUpSysTable, type SetupStep, type SysTableSpec } from './sysTableSetup';

jest.mock('../core', () => ({ __esModule: true, default: jest.fn() }));
const mockRequest = request as unknown as jest.Mock;

const SPEC: SysTableSpec = {
    name: '_T',
    columns: [
        { name: 'ID', type: 'VARCHAR(36)', rule: 'PRIMARY KEY' },
        { name: 'AT', type: 'DATETIME', rule: 'NOT NULL' },
        { name: 'SIZE', type: 'LONG' },
    ],
    indexes: [
        { name: '_T_IX1', columns: ['SIZE', 'AT'] },
        { name: '_T_UX2', columns: ['AT'], unique: true },
    ],
};
const COLUMNS = [
    ['ID', 5, 36],
    ['AT', 6, 8],
    ['SIZE', 12, 8],
    ['_RID', 12, 8],
];
const INDEXES = [
    ['__PK_IDX__T_1', 'ID'],
    ['_T_IX1', 'AT'],
    ['_T_IX1', 'SIZE'],
    ['_T_UX2', 'AT'],
];
const rows = (aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const refused = (aReason: string) => ({ status: 500, data: { success: false, reason: aReason } });
const LOST = Object.assign(new Error('Network Error'), { name: 'AxiosError' });

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const writes = () => mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig)).filter((aSql) => !aSql.startsWith('SELECT'));

/** A server with a catalog; `answers` stands in for the ones that start with (or name) its key. */
const server = ({ table = false, columns = COLUMNS, indexes = INDEXES, answers = {} as Record<string, unknown> } = {}) => {
    let sTable = table;
    const sIndexes = table ? [...indexes] : [];
    mockRequest.mockImplementation(async (aConfig: any) => {
        const sSql = sqlOf(aConfig);
        const sAnswer = Object.keys(answers).find((aKey) => sSql.includes(aKey));
        if (sAnswer) return answers[sAnswer];
        if (sSql.startsWith('CREATE TABLE')) sTable = true;
        const sIndex = /INDEX IF NOT EXISTS (\w+)/.exec(sSql)?.[1];
        if (sIndex) sIndexes.push(...INDEXES.filter(([aName]) => aName === sIndex));
        if (sSql.includes('M$SYS_TABLES')) return rows(sTable ? [[7, 1]] : []);
        if (sSql.includes('M$SYS_COLUMNS')) return rows(columns);
        return sSql.includes('M$SYS_INDEXES') ? rows(sIndexes) : { success: true };
    });
};
const use = jest.fn();
const states = (aSteps: SetupStep[]) => aSteps.map(({ state }) => state).join(' ');

beforeEach(() => {
    mockRequest.mockReset();
    use.mockReset().mockResolvedValue({ data: 'x', note: 'Works' });
});

it('makes the table, then its indexes, checks them and does what it was made for', async () => {
    server();
    const sSeen: string[] = [];
    const sResult = await setUpSysTable(SPEC, use, (aSteps) => sSeen.push(states(aSteps)));
    expect(sResult).toMatchObject({ ok: true, data: 'x' });
    expect(sResult.steps.map(({ note }) => note)).toEqual([
        { found: 'name-free' },
        '_T',
        '_IX1, _UX2',
        { found: { columns: 3, indexes: 2 } },
        'Works',
    ]);
    expect(sSeen[0]).toBe('run wait wait wait wait');
    expect(sSeen.at(-1)).toBe('ok ok ok ok ok');
    expect(
        writes()
            .map((aSql) => `${aSql};`)
            .join('\n'),
    ).toBe(setupSql(SPEC));
    expect(setupSql(SPEC)).toBe(
        [
            'CREATE TABLE IF NOT EXISTS MACHBASEDB.SYS._T (',
            '    ID    VARCHAR(36)  PRIMARY KEY,',
            '    AT    DATETIME     NOT NULL,',
            '    SIZE  LONG',
            ');',
            'CREATE INDEX IF NOT EXISTS _T_IX1 ON MACHBASEDB.SYS._T (SIZE, AT);',
            'CREATE UNIQUE INDEX IF NOT EXISTS _T_UX2 ON MACHBASEDB.SYS._T (AT);',
        ].join('\n'),
    );
});

it('leaves a table that is there as it is, with more columns and longer text than it needs too', async () => {
    server({ table: true, columns: [['ID', 5, 64], ...COLUMNS.slice(1), ['OLD_MS', 20, 8]] });
    const sResult = await setUpSysTable(SPEC, use);
    expect(states(sResult.steps)).toBe('ok pass pass ok ok');
    expect(writes()).toEqual([]);
});

it('goes on from the indexes when only they are missing', async () => {
    server({ answers: { 'CREATE INDEX': refused('disk is full') } });
    const sFailed = await setUpSysTable(SPEC, use);
    expect(states(sFailed.steps)).toBe('ok ok fail wait wait');
    expect(sFailed).toMatchObject({ failure: { at: 2, cause: 'refused', reason: 'disk is full', problem: undefined } });
    server({ table: true, indexes: INDEXES.slice(0, 1) });
    mockRequest.mockClear();
    expect(states((await setUpSysTable(SPEC, use)).steps)).toBe('ok pass ok ok ok');
    expect(writes()).toHaveLength(2);
});

it('says what is different in a table of another structure, and touches nothing', async () => {
    server({
        table: true,
        columns: [
            ['ID', 5, 20],
            ['AT', 5, 8],
        ],
        indexes: [['_T_UX2', 'ID']],
    });
    const sResult = await setUpSysTable(SPEC, use);
    expect(states(sResult.steps)).toBe('ok pass pass fail wait');
    expect(sResult).toMatchObject({
        failure: {
            at: 3,
            cause: 'shape',
            reason: '3 columns and 2 indexes are not as needed.',
            problem: { columns: 3, indexes: 2 },
            diffs: [
                { name: 'ID', expected: 'VARCHAR(36)', found: 'VARCHAR(20)' },
                { name: 'AT', expected: 'DATETIME', found: 'VARCHAR(8)' },
                { name: 'SIZE', expected: 'LONG', found: '' },
                { name: '_T_IX1', expected: 'SIZE, AT', found: '' },
                { name: '_T_UX2', expected: 'AT', found: 'ID' },
            ],
        },
    });
    expect(writes()).toEqual([]);
    expect(use).not.toHaveBeenCalled();
});

it('takes no answer for not known, and a page from something in front of the server for no answer', async () => {
    for (const sAnswer of [LOST, { status: 502, data: '<html>Bad Gateway</html>' }]) {
        server({ answers: { 'CREATE TABLE': sAnswer } });
        const sResult = await setUpSysTable(SPEC, use);
        expect(states(sResult.steps)).toBe('ok unknown wait wait wait');
        expect(sResult).toMatchObject({ ok: false, failure: { at: 1, cause: 'unanswered' } });
    }
});

it('leaves a cancelled request to the caller', async () => {
    mockRequest.mockRejectedValue(new Error('canceled'));
    await expect(setUpSysTable(SPEC, use)).rejects.toThrow('canceled');
});

describe('an optional column', () => {
    const sSpec: SysTableSpec = { ...SPEC, columns: [...SPEC.columns, { name: 'NOTE_MS', type: 'DOUBLE', optional: true }] };
    const sAdd = 'ALTER TABLE MACHBASEDB.SYS._T ADD COLUMN (NOTE_MS DOUBLE)';

    it('is made with the table, and added to one that was made without it', async () => {
        expect(setupSql(sSpec)).toContain('NOTE_MS  DOUBLE');
        server({ table: true });
        await setUpSysTable(sSpec, use);
        expect(writes()).toEqual([sAdd]);
    });

    it('is done without when it is refused, and is no other structure', async () => {
        server({ table: true, answers: { ALTER: refused('no') } });
        const sResult = await setUpSysTable(sSpec, use);
        expect(sResult).toMatchObject({ ok: true });
        expect(sResult.steps[3].note).toEqual({ found: { columns: 3, indexes: 2 } });
        await expect(addOptionalColumns(sSpec, { id: 7, databaseId: 1 })).resolves.toEqual([]);
    });

    it('is not added to a table of another structure, nor over a column of its name', async () => {
        server({ table: true, columns: COLUMNS.slice(1) });
        await expect(addOptionalColumns(sSpec, { id: 7, databaseId: 1 })).resolves.toEqual([]);
        server({ table: true, columns: [...COLUMNS, ['NOTE_MS', 5, 10]] });
        await expect(addOptionalColumns(sSpec, { id: 7, databaseId: 1 })).resolves.toEqual([]);
        expect(writes()).toEqual([]);
    });
});
