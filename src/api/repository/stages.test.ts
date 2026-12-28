import {
    countStageRows,
    createStage,
    dropStage,
    formatOfFile,
    hasStage,
    isInstant,
    isLocalTime,
    listStageEntries,
    listStageFiles,
    listStages,
    readStageEntry,
    readStageHead,
    stageFileQuery,
    stageSource,
} from './stages';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const refused = (reason: string) => ({ status: 500, data: { success: false, reason } });
const answers = (aAnswers: Record<string, unknown>) =>
    mockRequest.mockImplementation(async (aConfig) => aAnswers[Object.keys(aAnswers).find((aStart) => sqlOf(aConfig).startsWith(aStart))!]);
const STAGES_SQL = 'SELECT OWNER_NAME, NAME, PROVIDER, ACCESS_MODE, CAN_READ, CAN_WRITE, COMMENT, LOCATION FROM M$SYS_STAGES ORDER BY OWNER_NAME, NAME';
const entriesSql = (aStage: string) =>
    `SELECT RELATIVE_PATH, SIZE_BYTES, LAST_MODIFIED FROM READ('@${aStage}/', 'stage.recursive=true') WHERE ENTRY_TYPE = 'FILE' ORDER BY RELATIVE_PATH LIMIT 501`;
const stage = (aName: string, aCanRead = 1) => ['SYS', aName, 'LOCAL', 'READ ONLY', aCanRead, 0, null, `/data/${aName}`];

beforeEach(() => mockRequest.mockReset());

it('lists the files a query can read, of the stages this account reads', async () => {
    answers({
        [STAGES_SQL]: rows(stage('PLC'), stage('LOCKED', 0), stage('GONE')),
        [entriesSql('SYS.PLC')]: rows(['sub/a.csv', 1892, 1_700_000_000_000_000_000], ['notes.txt', 5, 0], ['b.jsonl.gz', 9, 0]),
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
    expect(['a.CSV', 'a.parquet', 'a.json', 'a.txt', 'csv'].map(formatOfFile)).toEqual(['CSV', 'Parquet', 'JSON', undefined, undefined]);
});

it('registers a folder, and finds a name that is taken', async () => {
    answers({ [STAGES_SQL]: rows(stage('PLC')), 'CREATE STAGE': { success: true } });
    await expect(hasStage('plc', 'sys')).resolves.toEqual({ ok: true, data: true });
    await expect(hasStage('LAB', 'sys')).resolves.toEqual({ ok: true, data: false });
    await expect(createStage('LAB', "/data/o'k", false)).resolves.toMatchObject({ ok: true });
    expect(sqlOf(mockRequest.mock.lastCall![0])).toBe("CREATE STAGE LAB LOCATION '/data/o''k' READ ONLY");
});

it('lists the stages and files that cannot be read too, for the screen that shows them', async () => {
    answers({ [STAGES_SQL]: rows(stage('PLC'), stage('LOCKED', 0)), [entriesSql('SYS.PLC')]: rows(['notes.txt', 5, 0]) });
    await expect(listStages()).resolves.toMatchObject({
        ok: true,
        data: [
            { stage: 'SYS.PLC', canRead: true },
            { stage: 'SYS.LOCKED', name: 'LOCKED', canRead: false },
        ],
    });
    await expect(listStageEntries('SYS.PLC')).resolves.toEqual({
        ok: true,
        data: { files: [{ stage: 'SYS.PLC', path: 'notes.txt', size: 5, modified: 0, format: undefined }], isCut: false },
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
