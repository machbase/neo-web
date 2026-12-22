import { addImportJob, lastLoadOf, listImportJobs, recordsImportJobs, updateImportJob, type ImportJob } from './importJobs';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys', isCurUserEqualAdmin: () => true }));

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

it('asks the server nothing while Load history is off, for SYS too, and calls that no failure', async () => {
    expect(recordsImportJobs()).toBe(false);
    await expect(listImportJobs()).resolves.toEqual({ status: 'off' });
    await expect(listImportJobs({ stage: 'SYS.PLC' })).resolves.toEqual({ status: 'off' });
    await expect(addImportJob(JOB)).resolves.toBeUndefined();
    await expect(updateImportJob(JOB)).resolves.toBeUndefined();
    expect(lastLoadOf([JOB], 'SYS.PLC', 'b/a.csv')).toBeUndefined();
    expect(mockRequest).not.toHaveBeenCalled();
});
