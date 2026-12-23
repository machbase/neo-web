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

it("tells the server's reason, and none when no answer came", async () => {
    mockIsAdmin = true;
    mockRequest.mockResolvedValueOnce({ success: false, reason: 'Session closed' });
    expect(await listImportJobs()).toEqual({ status: 'error', reason: 'Session closed' });
    mockRequest.mockResolvedValueOnce(new Error('Network Error'));
    expect(await listImportJobs()).toEqual({ status: 'error', reason: '' });
});
