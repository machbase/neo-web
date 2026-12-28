import { addImportJob, lastLoadOf, listImportJobs, recordsImportJobs, updateImportJob, type ImportJob } from './importJobs';

const mockRequest = jest.fn();
let mockIsAdmin = true;
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys', isCurUserEqualAdmin: () => mockIsAdmin }));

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

it('asks the server nothing for an account other than SYS, and calls that no failure', async () => {
    mockIsAdmin = false;
    expect(recordsImportJobs()).toBe(false);
    await expect(listImportJobs()).resolves.toEqual({ status: 'off' });
    await expect(listImportJobs({ stage: 'SYS.PLC' })).resolves.toEqual({ status: 'off' });
    await expect(addImportJob(JOB)).resolves.toBeUndefined();
    await expect(updateImportJob(JOB)).resolves.toBeUndefined();
    expect(lastLoadOf([JOB], 'SYS.PLC', 'b/a.csv')).toBeUndefined();
    expect(mockRequest).not.toHaveBeenCalled();
});

it('finds the latest load that saved rows of a file, for SYS', () => {
    mockIsAdmin = true;
    expect(recordsImportJobs()).toBe(true);
    const sNone = { ...JOB, id: '2', files: [{ ...FILE, saved: 0 }] };
    expect(lastLoadOf([sNone, JOB], 'SYS.PLC', 'b/a.csv')).toBe(JOB);
    expect(lastLoadOf([JOB], 'SYS.PLC', 'other.csv')).toBeUndefined();
});

it('persists updated SPEC fields when updateImportJob records runtime outcome changes', async () => {
    mockIsAdmin = true;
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
    mockIsAdmin = true;
    mockRequest.mockResolvedValueOnce({ success: false, reason: 'Session closed' });
    expect(await listImportJobs()).toEqual({ status: 'error', reason: 'Session closed' });
    mockRequest.mockResolvedValueOnce(new Error('Network Error'));
    expect(await listImportJobs()).toEqual({ status: 'error', reason: '' });
});
