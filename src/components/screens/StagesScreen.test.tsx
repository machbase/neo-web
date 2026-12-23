import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot, useRecoilValue } from 'recoil';
import * as catalog from '@/api/repository/catalog';
import { listImportJobs } from '@/api/repository/importJobs';
import * as stages from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import { StagesSide } from '@/components/side/Stages';
import { gImportStageFiles, gStudioSources } from '@/recoil/stages';
import { StagesScreen } from './StagesScreen';

const mockOpen = jest.fn();
const mockOpenEditor = jest.fn();
jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: mockOpen }), useActiveTabKind: () => 'stages' }));
jest.mock('./shared/useOpenInTool', () => ({ useOpenEditor: () => mockOpenEditor }));
jest.mock('./shared/StageModal', () => ({ StageModal: () => <p>register here</p> }));
jest.mock('./catalog/DataGrid', () => ({ DataGrid: ({ rows }: any) => <pre data-testid="grid">{JSON.stringify(rows)}</pre> }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));
jest.mock('@/api/repository/importJobs', () => ({ ...jest.requireActual('@/api/repository/importJobs'), listImportJobs: jest.fn() }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn(), listStageEntries: jest.fn() }));
jest.mock('@/api/repository/catalog', () => ({ ...jest.requireActual('@/api/repository/catalog'), readFileHead: jest.fn() }));

const mockStages = stages.listStages as jest.Mock;
const mockEntries = stages.listStageEntries as jest.Mock;
const mockRows = catalog.readFileHead as jest.Mock;

const entry = (path: string, stage = 'SYS.PLC') => ({ stage, path, size: 2048, modified: Date.UTC(2026, 11, 22), format: stages.formatOfFile(path) });
const FILES = [entry('readme.txt'), entry('motor.csv'), entry('b/press.parquet')];

const Asked = () => <output>{JSON.stringify([useRecoilValue(gImportStageFiles), useRecoilValue(gStudioSources)])}</output>;
const asked = () => JSON.parse(document.querySelector('output')!.textContent!);
const show = () =>
    render(
        <RecoilRoot>
            <StagesSide />
            <StagesScreen />
            <Asked />
        </RecoilRoot>,
    );

beforeEach(() => {
    jest.clearAllMocks();
    mockStages.mockResolvedValue({ ok: true, data: [{ stage: 'SYS.PLC', canRead: true, canWrite: false }] });
    mockEntries.mockResolvedValue({ ok: true, data: { files: FILES, isCut: false } });
    mockRows.mockResolvedValue({ columns: ['time', 'v'], types: ['string', 'double'], rows: [['a', 1]], ms: 2 });
});

it('shows the first file that can be read, and leaves word for the tools', async () => {
    show();
    expect((await screen.findByTestId('grid')).textContent).toBe('[["a",1]]');
    expect(screen.getByRole('heading', { name: 'motor.csv' })).toBeTruthy();
    // loads are not recorded: nothing is asked, and nothing is said of them
    expect(listImportJobs).not.toHaveBeenCalled();
    expect(screen.queryByText('Latest load')).toBeNull();

    fireEvent.click(screen.getByTestId('stage-file-import'));
    expect(mockOpen).toHaveBeenLastCalledWith('import', expect.anything());
    fireEvent.click(screen.getByTestId('stage-file-studio'));
    expect(mockOpen).toHaveBeenLastCalledWith('studio', expect.anything());
    const sFile = { stage: 'SYS.PLC', path: 'motor.csv' };
    expect(asked()).toEqual([[sFile], [sFile]]);
    fireEvent.click(screen.getByTestId('stage-file-sql'));
    expect(mockOpenEditor).toHaveBeenCalledWith('sql', { code: stages.stageFileQuery(sFile) });
});

it('does not read a file of another format, and says why one could not be read', async () => {
    show();
    await screen.findByTestId('grid');
    mockRows.mockClear();
    fireEvent.click(screen.getByTestId('stages-file-SYS.PLC/readme.txt'));
    expect(await screen.findByText('This format cannot be read')).toBeTruthy();
    expect(mockRows).not.toHaveBeenCalled();

    mockRows.mockRejectedValueOnce(new StatementError('CORRUPT_DATA'));
    fireEvent.click(screen.getByTestId('stages-file-SYS.PLC/b/press.parquet'));
    expect(await screen.findByText(/CORRUPT_DATA/)).toBeTruthy();
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByTestId('grid')).toBeTruthy();
});

it('keeps the other stages when one could not be listed, and tries that one again', async () => {
    mockStages.mockResolvedValue({
        ok: true,
        data: [
            { stage: 'SYS.LAB', canRead: true, canWrite: false },
            { stage: 'KEV.OWN', canRead: false, canWrite: false },
            { stage: 'SYS.PLC', canRead: true, canWrite: false },
        ],
    });
    mockEntries.mockImplementation(async (aStage: string) =>
        aStage === 'SYS.LAB' ? { ok: false, reason: 'cannot access' } : { ok: true, data: { files: FILES, isCut: false } },
    );
    show();
    expect(await screen.findByTestId('stages-file-SYS.PLC/motor.csv')).toBeTruthy();
    expect(screen.getByText('No permission to read')).toBeTruthy();
    const sError = screen.getByTestId('stages-error-SYS.LAB');
    expect(sError.textContent).toContain('cannot access');
    mockEntries.mockResolvedValue({ ok: true, data: { files: [entry('x.csv', 'SYS.LAB')], isCut: false } });
    mockEntries.mockClear();
    fireEvent.click(sError.querySelector('button')!);
    expect(await screen.findByTestId('stages-file-SYS.LAB/x.csv')).toBeTruthy();
    expect(mockEntries.mock.calls).toEqual([['SYS.LAB']]);
});

it('marks a stage this account only reads, in the list and over its file', async () => {
    mockStages.mockResolvedValue({
        ok: true,
        data: [
            { stage: 'SYS.PLC', canRead: true, canWrite: false },
            { stage: 'SYS.OUT', canRead: true, canWrite: true },
            { stage: 'KEV.OWN', canRead: false, canWrite: false },
        ],
    });
    mockEntries.mockImplementation(async (aStage: string) => ({ ok: true, data: { files: [entry('motor.csv', aStage)], isCut: false } }));
    show();
    await screen.findByTestId('grid');
    expect(screen.getByTestId('stages-folder-SYS.PLC').textContent).toContain('Read only');
    expect(screen.getByTestId('stages-folder-SYS.OUT').textContent).not.toContain('Read only');
    // one that is not even read says so below
    expect(screen.getByTestId('stages-folder-KEV.OWN').textContent).not.toContain('Read only');
    expect(screen.getByTestId('screen-stages').textContent).toContain('Read only');
    fireEvent.click(screen.getByTestId('stages-file-SYS.OUT/motor.csv'));
    await screen.findByTestId('grid');
    expect(screen.getByTestId('screen-stages').textContent).not.toContain('Read only');
});

it('finds files in every stage, folded or not', async () => {
    show();
    fireEvent.click(await screen.findByTestId('stages-folder-SYS.PLC'));
    expect(screen.queryByTestId('stages-file-SYS.PLC/motor.csv')).toBeNull();
    fireEvent.change(screen.getByTestId('stages-search'), { target: { value: 'PRESS' } });
    expect(screen.getByTestId('stages-file-SYS.PLC/b/press.parquet')).toBeTruthy();
    expect(screen.queryByTestId('stages-file-SYS.PLC/motor.csv')).toBeNull();
    fireEvent.change(screen.getByTestId('stages-search'), { target: { value: 'nothing' } });
    expect(screen.getByText('No matching files')).toBeTruthy();
});

it('says why a server without stages has none, and offers to register the first where it can', async () => {
    mockStages.mockResolvedValue({ ok: false, reason: 'syntax error' });
    const { unmount } = show();
    expect(await screen.findByText('Could not list the stages')).toBeTruthy();
    expect(screen.queryByTestId('stages-register')).toBeNull();
    unmount();

    mockStages.mockResolvedValue({ ok: true, data: [] });
    show();
    fireEvent.click(await screen.findByTestId('stages-empty-register'));
    await waitFor(() => expect(screen.getByText('register here')).toBeTruthy());
});
