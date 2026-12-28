import { lastLoadOf, listImportJobs, updateImportJob, type ImportJob } from './importJobs';

const mockRequest = jest.fn();
let mockAccount = 'sys';
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => mockAccount }));

const FILE = { name: 'a.csv', path: 'b/a.csv', size: 9, rows: 3, saved: 3, left: 0, refused: 0, unknown: 0 };
const JOB: ImportJob = {
    id: '1',
    status: 'completed',
    stage: 'SYS.PLC',
    database: 'MACHBASEDB',
    user: 'SYS',
    table: 'VIB',
    files: [FILE],
    spec: {},
    bytes: 9,
    rows: 3,
    left: 0,
    saved: 3,
    refused: 0,
    unknown: 0,
    createdAt: 1,
    updatedAt: 1,
};

beforeEach(() => {
    mockRequest.mockReset();
    mockAccount = 'sys';
});

it('keeps the loads of an account other than SYS in its own table', async () => {
    mockAccount = 'amy';
    mockRequest.mockResolvedValue({ success: true, data: { rows: [[7, 1]] } });
    await expect(updateImportJob(JOB)).resolves.toBeUndefined();
    expect(mockRequest.mock.calls[0][0].data.q).toContain('UPDATE MACHBASEDB.AMY._NEO_IMPORT_JOB SET');
    mockRequest.mockClear();
    await listImportJobs({ stage: 'SYS.PLC' });
    const [sTable, sRead] = mockRequest.mock.calls.map(([{ url }]) => decodeURIComponent(url));
    expect(sTable).toContain("MU.NAME = 'AMY' AND MT.NAME = '_NEO_IMPORT_JOB'");
    expect(sRead).toContain('FROM MACHBASEDB.AMY._NEO_IMPORT_JOB WHERE CREATED_AT');
});

it('finds the latest load that saved rows of a file', () => {
    const sNone = { ...JOB, id: '2', files: [{ ...FILE, saved: 0 }] };
    expect(lastLoadOf([sNone, JOB], 'SYS.PLC', 'b/a.csv')).toBe(JOB);
    expect(lastLoadOf([JOB], 'SYS.PLC', 'other.csv')).toBeUndefined();
});

it('persists updated SPEC fields when updateImportJob records runtime outcome changes', async () => {
    mockRequest.mockResolvedValueOnce({ success: true });
    await expect(
        updateImportJob({ ...JOB, status: 'review', spec: { writeMode: 'replace', cleared: 'unknown', cause: 'clear' } }),
    ).resolves.toBeUndefined();
    const sSql = String(mockRequest.mock.calls[0]?.[0]?.data?.q ?? '');
    expect(sSql).toContain('UPDATE MACHBASEDB.SYS._NEO_IMPORT_JOB SET');
    expect(sSql).toContain('SPEC =');
    expect(sSql).toContain('"cleared":"unknown"');
    expect(sSql).toContain('"cause":"clear"');
});

it("tells the server's reason, and none when no answer came", async () => {
    mockRequest.mockResolvedValueOnce({ success: false, reason: 'Session closed' });
    expect(await listImportJobs()).toEqual({ status: 'error', reason: 'Session closed' });
    mockRequest.mockResolvedValueOnce(new Error('Network Error'));
    expect(await listImportJobs()).toEqual({ status: 'error', reason: '' });
});
