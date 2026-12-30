import { getTqlChart } from './machiot';
import { canCopy, copySql, exportToStage, EXPORT_FORMATS } from './resultExport';
import { readStageEntry } from './stages';

jest.mock('./machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('./stages', () => ({ readStageEntry: jest.fn() }));
const run = getTqlChart as unknown as jest.Mock;
const look = readStageEntry as unknown as jest.Mock;

const statement = (text: string, env = {}) => ({ text, env, beginLine: 1, endLine: 1, isComment: false });
const PARQUET = EXPORT_FORMATS[0];
const target = { stage: { stage: 'SYS.OUTS', canRead: true }, path: "a/it's.parquet", format: PARQUET };
const DONE = { status: 200, data: { success: true, data: {} } };

beforeEach(() => {
    jest.resetAllMocks();
    look.mockResolvedValue({ ok: true, data: undefined });
});

it('takes a query, comments before it and all, and nothing else', () => {
    expect(canCopy(statement('-- a\n/* b */ select 1'))).toBe(true);
    expect(canCopy(statement('WITH a AS (SELECT 1) SELECT * FROM a'))).toBe(true);
    for (const sText of ['SHOW TABLES', 'INSERT INTO t SELECT 1', '-- select 1', 'selected']) expect(canCopy(statement(sText))).toBe(false);
    expect(canCopy(statement('SELECT 1', { bridge: 'pg' }))).toBe(false);
});

it('keeps a comment at the end of the query from taking the bracket', () => {
    expect(copySql('SELECT 1 -- one', target)).toBe("COPY (\nSELECT 1 -- one\n)\nTO FILE '@SYS.OUTS/a/it''s.parquet'\nFORMAT PARQUET");
    expect(copySql('SELECT 1;\n', target)).toContain('(\nSELECT 1\n)');
});

it('runs it in the database the query was run in, and tells how large the file is', async () => {
    run.mockResolvedValue(DONE);
    look.mockResolvedValueOnce({ ok: true, data: undefined }).mockResolvedValue({ ok: true, data: { size: 42 } });
    await expect(exportToStage(statement('SELECT 1', { use: 'FACTORY' }), target)).resolves.toEqual({ ok: true, size: 42 });
    expect(run.mock.calls[0][0]).toContain("SQL(use('FACTORY'),`COPY (");
});

it('does not ask for a file that is there already', async () => {
    look.mockResolvedValue({ ok: true, data: { size: 1 } });
    await expect(exportToStage(statement('SELECT 1'), target)).resolves.toEqual({ ok: false, cause: 'taken' });
    expect(run).not.toHaveBeenCalled();
});

it('tells a refusal from no answer', async () => {
    run.mockResolvedValueOnce({ status: 200, data: { success: false, reason: 'COPY IO_ERROR' } });
    await expect(exportToStage(statement('SELECT 1'), target)).resolves.toEqual({ ok: false, cause: 'refused', reason: 'COPY IO_ERROR' });
    run.mockResolvedValueOnce(undefined);
    await expect(exportToStage(statement('SELECT 1'), target)).resolves.toEqual({ ok: false, cause: 'unanswered' });
});

it('does not look into a stage it can only write to', async () => {
    run.mockResolvedValue(DONE);
    await expect(exportToStage(statement('SELECT 1'), { ...target, stage: { stage: 'SYS.OUTS', canRead: false } })).resolves.toEqual({ ok: true, size: undefined });
    expect(look).not.toHaveBeenCalled();
});

it('asks for the whole result, with nothing that pages or cuts it', async () => {
    run.mockResolvedValue(DONE);
    await exportToStage(statement('SELECT 1', { named: { a: '1' } }), target);
    expect(run.mock.calls[0][0]).not.toMatch(/DROP\(|TAKE\(/);
    expect(run.mock.calls[0][0]).toMatch(/^SQL\(`COPY \([\s\S]+FORMAT PARQUET`, ?.+\)\nJSON\(\)$/);
});

it.each([
    ['50,000 rows rollup executed.', 50000],
    ['a row rollup executed.', 1],
    ['no rows rollup executed.', 0],
    ['executed.', undefined],
])('tells how many rows were written: %s', async (aMessage, rows) => {
    run.mockResolvedValue({ status: 200, data: { success: true, data: { columns: ['MESSAGE'], rows: [[aMessage]] } } });
    await expect(exportToStage(statement('SELECT 1'), target)).resolves.toEqual({ ok: true, size: undefined, rows });
});
