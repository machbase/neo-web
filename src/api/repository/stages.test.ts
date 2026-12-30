import {
    countStageRows,
    createStage,
    dropStage,
    findStageEntries,
    formatOfFile,
    giveStage,
    hasStage,
    isInstant,
    isLocalTime,
    listStageEntries,
    listStageFiles,
    listStageFolders,
    listStageGrants,
    listStageLevel,
    listStages,
    readStageEntry,
    readStageHead,
    renameStage,
    revokeStage,
    setStageMode,
    stageFileQuery,
    stageSource,
    withFormat,
} from './stages';
import { NoAnswerError } from './sysTable';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const refused = (reason: string) => ({ status: 500, data: { success: false, reason } });
const answers = (aAnswers: Record<string, unknown>) =>
    mockRequest.mockImplementation(async (aConfig) => aAnswers[Object.keys(aAnswers).find((aStart) => sqlOf(aConfig).startsWith(aStart))!]);
const STAGES_SQL = 'SELECT OWNER_NAME, NAME, PROVIDER, ACCESS_MODE, CAN_READ, CAN_WRITE, COMMENT, LOCATION, CREATED_TIME FROM M$SYS_STAGES ORDER BY OWNER_NAME, NAME';
const entriesSql = (aStage: string) =>
    `SELECT RELATIVE_PATH, SIZE_BYTES, LAST_MODIFIED FROM READ('@${aStage}/', 'stage.recursive=true') WHERE ENTRY_TYPE = 'FILE' ORDER BY RELATIVE_PATH LIMIT 501`;
const stage = (aName: string, aCanRead = 1) => ['SYS', aName, 'LOCAL', 'READ ONLY', aCanRead, 0, null, `/data/${aName}`, 1_700_000_000_000_000_000];

beforeEach(() => mockRequest.mockReset());

it('lists the files a query can read, of the stages this account reads', async () => {
    answers({
        [STAGES_SQL]: rows(stage('PLC'), stage('LOCKED', 0), stage('GONE')),
        [entriesSql('SYS.PLC')]: rows(['sub/a.csv', 1892, 1_700_000_000_000_000_000], ['notes.log', 5, 0], ['b.jsonl.gz', 9, 0]),
        [entriesSql('SYS.GONE')]: refused('no such folder'),
    });
    const sResult = await listStageFiles();
    expect(sResult).toEqual({
        ok: true,
        data: {
            files: [
                { stage: 'SYS.PLC', path: 'sub/a.csv', size: 1892, modified: 1_700_000_000_000, format: 'CSV' },
                { stage: 'SYS.PLC', path: 'b.jsonl.gz', size: 9, modified: 0, format: 'JSON Lines' },
            ],
            unread: [{ stage: 'SYS.GONE', reason: 'no such folder' }],
            cut: [],
        },
    });
    expect(mockRequest).toHaveBeenCalledTimes(3);
    expect(mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig))).toEqual([STAGES_SQL, entriesSql('SYS.PLC'), entriesSql('SYS.GONE')]);
});

it('says why a server has none to list', async () => {
    answers({ [STAGES_SQL]: refused('table not found') });
    await expect(listStageFiles()).resolves.toEqual({ ok: false, reason: 'table not found' });
});

it('reads a file where it is, whatever its name', () => {
    expect(stageFileQuery({ stage: 'SYS.PLC', path: "sub/o'k 1.csv" })).toBe("SELECT *\nFROM READ('@SYS.PLC/sub/o''k 1.csv')\nLIMIT 200;\n");
    expect(['a.CSV', 'a.parquet', 'a.json', 'a.txt', 'a.txt.gz', 'a.log', 'csv'].map(formatOfFile)).toEqual(['CSV', 'Parquet', 'JSON', 'TXT', 'TXT', undefined, undefined]);
});

it('registers a folder, and finds a name that is taken', async () => {
    answers({ [STAGES_SQL]: rows(stage('PLC')), 'CREATE STAGE': { success: true } });
    await expect(hasStage('plc', 'sys')).resolves.toEqual({ ok: true, data: true });
    await expect(hasStage('LAB', 'sys')).resolves.toEqual({ ok: true, data: false });
    await expect(createStage('LAB', "/data/o'k", false)).resolves.toMatchObject({ ok: true });
    expect(sqlOf(mockRequest.mock.lastCall![0])).toBe("CREATE STAGE LAB LOCATION '/data/o''k' READ ONLY");
    await createStage('OUT', '/data/out', true, "the line's");
    expect(sqlOf(mockRequest.mock.lastCall![0])).toBe("CREATE STAGE OUT LOCATION '/data/out' READ WRITE COMMENT 'the line''s'");
});

it('lists the stages and files that cannot be read too, for the screen that shows them', async () => {
    answers({ [STAGES_SQL]: rows(stage('PLC'), stage('LOCKED', 0)), [entriesSql('SYS.PLC')]: rows(['notes.log', 5, 0]) });
    await expect(listStages()).resolves.toMatchObject({
        ok: true,
        data: [
            { stage: 'SYS.PLC', owner: 'SYS', canRead: true, isWritable: false, comment: '', folder: '/data/PLC', createdAt: 1_700_000_000_000 },
            { stage: 'SYS.LOCKED', name: 'LOCKED', canRead: false },
        ],
    });
    await expect(listStageEntries('SYS.PLC')).resolves.toEqual({
        ok: true,
        data: { files: [{ stage: 'SYS.PLC', path: 'notes.log', size: 5, modified: 0, format: undefined }], isCut: false },
    });
});

it('checks one exact file path independently of the listing limit and distinguishes a missing file from a refusal', async () => {
    const sSql =
        "SELECT RELATIVE_PATH, SIZE_BYTES, LAST_MODIFIED FROM READ('@SYS.PLC/', 'stage.recursive=true') " +
        "WHERE ENTRY_TYPE = 'FILE' AND RELATIVE_PATH = 'sub/o''k_501.CSV' LIMIT 1";
    const read = () => readStageEntry('SYS.PLC', "sub/o'k_501.CSV");
    answers({ [sSql]: rows(["sub/o'k_501.CSV", '12', '1700000000000123456']) });
    await expect(read()).resolves.toEqual({
        ok: true,
        data: { stage: 'SYS.PLC', path: "sub/o'k_501.CSV", size: 12, modified: 1_700_000_000_000, format: 'CSV' },
    });
    expect(sqlOf(mockRequest.mock.calls[0][0])).toBe(sSql);
    answers({ [sSql]: rows() });
    await expect(read()).resolves.toEqual({ ok: true, data: undefined });
    answers({ [sSql]: refused('cannot access stage') });
    await expect(read()).resolves.toEqual({ ok: false, reason: 'cannot access stage' });
});

it('sets isCut only when more than 500 files exist', async () => {
    const makeRows = (aCount: number) => Array.from({ length: aCount }, (_, i) => [`f${String(i).padStart(3, '0')}.csv`, 10, 0]);
    answers({ [entriesSql('SYS.PLC')]: rows(...makeRows(500)) });
    const sExact = await listStageEntries('SYS.PLC');
    expect(sExact).toMatchObject({ ok: true, data: { isCut: false } });
    if (sExact.ok) expect(sExact.data.files).toHaveLength(500);

    answers({ [entriesSql('SYS.PLC')]: rows(...makeRows(501)) });
    const sOver = await listStageEntries('SYS.PLC');
    expect(sOver).toMatchObject({ ok: true, data: { isCut: true } });
    if (sOver.ok) expect(sOver.data.files).toHaveLength(500);
});

it('tells the columns of a file, its first rows and how many there are', async () => {
    const FILE = { stage: 'SYS.PLC', path: "o'k.parquet" };
    expect(stageSource(FILE, 'delimiter=;')).toBe("READ('@SYS.PLC/o''k.parquet', 'delimiter=;')");
    answers({
        'SELECT * FROM READ': { success: true, data: { columns: ['ts', 'at'], types: ['datetime', 'TIMESTAMP WITHOUT TIME ZONE'], rows: [[1, 'x']] } },
        'SELECT COUNT(*)': rows([5000]),
    });
    const sHead = await readStageHead(FILE, 10);
    expect(sHead).toEqual({
        ok: true,
        data: {
            columns: [
                { name: 'ts', type: 'datetime' },
                { name: 'at', type: 'TIMESTAMP WITHOUT TIME ZONE' },
            ],
            rows: [[1, 'x']],
        },
    });
    if (sHead.ok)
        expect(sHead.data.columns.map((aColumn) => [isInstant(aColumn), isLocalTime(aColumn)])).toEqual([
            [true, false],
            [false, true],
        ]);
    await expect(countStageRows(FILE)).resolves.toEqual({ ok: true, data: 5000 });
});

describe('dropping a stage', () => {
    const DROP = 'DROP STAGE SYS.PLC';

    it('names its owner, and asks nothing more once it is dropped', async () => {
        answers({ [DROP]: { success: true } });
        await expect(dropStage('SYS.PLC')).resolves.toEqual({ ok: true });
        expect(mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig))).toEqual([DROP]);
    });

    it('tells one in use by the code of the refusal', async () => {
        answers({ [DROP]: refused('MACHCLI-ERR-2031, Resource busy (PLC).'), [STAGES_SQL]: rows(stage('PLC')) });
        await expect(dropStage('SYS.PLC')).resolves.toMatchObject({ ok: false, cause: 'in-use' });
        answers({ [DROP]: refused('MACHCLI-ERR-20310, Something else.'), [STAGES_SQL]: rows(stage('PLC')) });
        await expect(dropStage('SYS.PLC')).resolves.toMatchObject({ ok: false, cause: 'refused', reason: 'MACHCLI-ERR-20310, Something else.' });
    });

    it.each([
        ['it had been dropped elsewhere', refused('MACHCLI-ERR-2848, STAGE does not exist')],
        ['no answer came back', undefined],
    ])('takes it as dropped when it is not in the list, though %s', async (_, aAnswer) => {
        answers({ [DROP]: aAnswer, [STAGES_SQL]: rows(stage('LAB')) });
        await expect(dropStage('SYS.PLC')).resolves.toEqual({ ok: true });
    });

    it('does not know when neither the drop nor the list is answered, and does when the list still has it', async () => {
        answers({});
        await expect(dropStage('SYS.PLC')).resolves.toMatchObject({ ok: false, cause: 'unsure' });
        answers({ [STAGES_SQL]: rows(stage('PLC')) });
        await expect(dropStage('SYS.PLC')).resolves.toMatchObject({ ok: false, cause: 'no-response' });
    });
});

describe('one folder of a stage', () => {
    const levelSql = (aFolder: string) => `SELECT RELATIVE_PATH, ENTRY_TYPE, SIZE_BYTES, LAST_MODIFIED FROM READ('@SYS.PLC/${aFolder}', 'stage.recursive=false')`;

    it('lists what is right in it, and only when there is more than 500 says so', async () => {
        answers({ [levelSql("o''k/")]: rows(["o'k/2026/", 'DIRECTORY', null, null], ["o'k/a.csv", 'FILE', 12, 1_700_000_000_000_000_000]) });
        await expect(listStageLevel('SYS.PLC', "o'k/")).resolves.toEqual({
            ok: true,
            data: {
                folders: ["o'k/2026/"],
                files: [{ stage: 'SYS.PLC', path: "o'k/a.csv", size: 12, modified: 1_700_000_000_000, format: 'CSV' }],
                isCut: false,
            },
        });
        answers({ [levelSql('')]: rows(...Array.from({ length: 501 }, (_, i) => [`${i}.csv`, 'FILE', 1, 0])) });
        const sCut = await listStageLevel('SYS.PLC', '');
        expect(sCut).toMatchObject({ ok: true, data: { isCut: true } });
        if (sCut.ok) expect(sCut.data.files).toHaveLength(500);
    });

    it('tells one that is gone from one that cannot be read by the folder over it', async () => {
        const sAsked = { [`${levelSql('a/b/')} ORDER`]: refused('IO_ERROR') };
        answers({ ...sAsked, [`${levelSql('a/')} WHERE RELATIVE_PATH = 'a/b/'`]: rows() });
        await expect(listStageLevel('SYS.PLC', 'a/b/')).resolves.toMatchObject({ ok: true, data: { isMissing: true } });
        answers({ ...sAsked, [`${levelSql('a/')} WHERE`]: rows(['a/b/', 'DIRECTORY', null, null]) });
        await expect(listStageLevel('SYS.PLC', 'a/b/')).resolves.toMatchObject({ ok: false, reason: 'IO_ERROR' });
        // the stage's own folder has none over it, and silence says nothing of a folder
        answers({ [levelSql('')]: refused('IO_ERROR') });
        await expect(listStageLevel('SYS.PLC', '')).resolves.toMatchObject({ ok: false, reason: 'IO_ERROR' });
        answers({});
        await expect(listStageLevel('SYS.PLC', 'a/b/')).resolves.toMatchObject({ ok: false, unanswered: true });
    });
});

it('lists every folder of a stage, and none of them when there are too many', async () => {
    const sSql = "SELECT RELATIVE_PATH FROM READ('@SYS.PLC/', 'stage.recursive=true') WHERE ENTRY_TYPE = 'DIRECTORY'";
    answers({ [sSql]: rows(['2026/'], ['2026/line a/']) });
    await expect(listStageFolders('SYS.PLC')).resolves.toEqual({ ok: true, data: ['2026', '2026/line a'] });
    answers({ [sSql]: rows(...Array.from({ length: 2001 }, (_, i) => [`${i}/`])) });
    await expect(listStageFolders('SYS.PLC')).resolves.toEqual({ ok: true, data: undefined });
    answers({ [sSql]: refused('IO_ERROR') });
    await expect(listStageFolders('SYS.PLC')).resolves.toMatchObject({ ok: false });
});

it('changes a stage and who may use it, and says why it did not', async () => {
    answers({ ALTER: { success: true }, GRANT: { success: true }, REVOKE: { success: true } });
    await renameStage('SYS.PLC', 'LINE');
    await setStageMode('SYS.PLC', true);
    await setStageMode('SYS.PLC', false);
    await giveStage('SYS.PLC', 'BOB', ['READ', 'WRITE']);
    await expect(revokeStage('SYS.PLC', 'BOB', 'WRITE')).resolves.toEqual({ ok: true });
    expect(mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig))).toEqual([
        'ALTER STAGE SYS.PLC RENAME TO LINE',
        'ALTER STAGE SYS.PLC SET READ WRITE',
        'ALTER STAGE SYS.PLC SET READ ONLY',
        'GRANT READ, WRITE ON STAGE SYS.PLC TO BOB',
        'REVOKE WRITE ON STAGE SYS.PLC FROM BOB',
    ]);
    answers({ ALTER: refused('MACHCLI-ERR-2031, Resource busy (DDL).') });
    await expect(renameStage('SYS.PLC', 'LINE')).resolves.toMatchObject({ ok: false, cause: 'in-use' });
    answers({ ALTER: refused('MACHCLI-ERR-2080, no user') });
    await expect(renameStage('SYS.PLC', 'LINE')).resolves.toEqual({ ok: false, cause: 'refused', reason: 'MACHCLI-ERR-2080, no user' });
    answers({});
    await expect(renameStage('SYS.PLC', 'LINE')).resolves.toMatchObject({ ok: false, cause: 'no-response' });
});

it('lists who was given what', async () => {
    answers({ 'SELECT GRANTOR_NAME': rows(['SYS', 'BOB', 'READ', '1700000000000000000']) });
    await expect(listStageGrants('AMY.LINE')).resolves.toEqual({ ok: true, data: [{ grantor: 'SYS', grantee: 'BOB', permission: 'READ', at: 1_700_000_000_000 }] });
    expect(sqlOf(mockRequest.mock.lastCall![0])).toContain("WHERE OWNER_NAME = 'AMY' AND STAGE_NAME = 'LINE'");
});

it('goes on with a folder from what is listed already, and finds files past the end of a list', async () => {
    mockRequest.mockResolvedValue(rows());
    await listStageLevel('SYS.PLC', 'many/', 500);
    expect(sqlOf(mockRequest.mock.lastCall![0])).toMatch(/ORDER BY ENTRY_TYPE, RELATIVE_PATH LIMIT 500, 501$/);
    await findStageEntries('SYS.PLC', "O'K_100%");
    expect(sqlOf(mockRequest.mock.lastCall![0])).toMatch(/WHERE ENTRY_TYPE = 'FILE' AND INSTR\(LOWER\(RELATIVE_PATH\), 'o''k_100%'\) > 0 ORDER BY RELATIVE_PATH LIMIT 501$/);
});

describe('what a TXT file holds', () => {
    const FILE = { stage: 'SYS.PLC', path: 'a.txt' };
    const head = (...columns: string[]) => ({ success: true, data: { columns, types: columns.map(() => 'string'), rows: [] } });
    const reads = (aLines: unknown, aWhole: unknown) => answers({ "SELECT * FROM READ('@SYS.PLC/a.txt', 'format=jsonl')": aLines, "SELECT * FROM READ('@SYS.PLC/a.txt', 'format=json')": aWhole });
    it.each([
        ['records on lines', head('time', 'v'), refused('no'), 'jsonl'],
        ['an array of records', refused('no'), head('time', 'v'), 'json'],
        ['lines that are only numbers', head('VALUE'), refused('no'), 'csv'],
        ['text', refused('no'), refused('no'), 'csv'],
    ])('tells %s', async (_, aLines, aWhole, holds) => {
        reads(aLines, aWhole);
        await expect(withFormat(FILE)).resolves.toEqual({ ...FILE, holds });
    });
    it('goes into every query, and is not asked of another file', async () => {
        expect(stageSource({ ...FILE, holds: 'jsonl' })).toBe("READ('@SYS.PLC/a.txt', 'format=jsonl')");
        await expect(withFormat({ stage: 'SYS.PLC', path: 'a.csv' })).resolves.toEqual({ stage: 'SYS.PLC', path: 'a.csv' });
        expect(mockRequest).not.toHaveBeenCalled();
    });
    it('is not told by no answer', async () => {
        mockRequest.mockResolvedValue(undefined);
        await expect(withFormat(FILE)).rejects.toBeInstanceOf(NoAnswerError);
    });
});
