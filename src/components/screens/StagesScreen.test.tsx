import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecoilRoot, useRecoilValue, useSetRecoilState } from 'recoil';
import * as catalog from '@/api/repository/catalog';
import { listImportJobs } from '@/api/repository/importJobs';
import * as stages from '@/api/repository/stages';
import { NoAnswerError, StatementError } from '@/api/repository/sysTable';
import { StagesSide } from '@/components/side/Stages';
import i18n from '@/i18n';
import { chooseFromList } from '@/components/workspaceNav/useNavActions';
import { gImportStageFiles, gStageTarget, gStudioSources } from '@/recoil/stages';
import { StagesScreen } from './StagesScreen';

const mockOpen = jest.fn();
const mockOpenEditor = jest.fn();
jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: mockOpen }), useActiveTabKind: () => 'stages' }));
jest.mock('@/components/workspaceNav/useNavActions', () => ({ chooseFromList: jest.fn() }));
jest.mock('./shared/useOpenInTool', () => ({ useOpenEditor: () => mockOpenEditor }));
jest.mock('./shared/StageModal', () => ({ StageModal: () => <p>register here</p> }));
jest.mock('./catalog/DataGrid', () => ({ DataGrid: ({ rows }: any) => <pre data-testid="grid">{JSON.stringify(rows)}</pre> }));
const mockIsAdmin = jest.fn(() => true);
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys', isCurUserEqualAdmin: () => mockIsAdmin() }));
jest.mock('@/api/repository/importJobs', () => ({ ...jest.requireActual('@/api/repository/importJobs'), listImportJobs: jest.fn() }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn(), listStageEntries: jest.fn(), dropStage: jest.fn(), readStageEntry: jest.fn(), findStageEntries: jest.fn(), listStageLevel: jest.fn(), listStageGrants: jest.fn(), countStageRows: jest.fn() }));
jest.mock('@/api/repository/catalog', () => ({ ...jest.requireActual('@/api/repository/catalog'), readFileHead: jest.fn() }));

const mockStages = stages.listStages as jest.Mock;
const mockEntries = stages.listStageEntries as jest.Mock;
const mockRows = catalog.readFileHead as jest.Mock;
const mockDrop = stages.dropStage as jest.Mock;
const mockFind = stages.findStageEntries as jest.Mock;
const mockEntry = stages.readStageEntry as jest.Mock;

/** Takes the item of a stage's menu that removes it. */
const askToDrop = (aStage: string) => {
    fireEvent.click(screen.getByTestId(`stages-menu-${aStage}`));
    fireEvent.click(screen.getByTestId('stages-menu-drop'));
};
const fold = (aStage: string) => fireEvent.click(screen.getByTestId(`stages-folder-${aStage}`).querySelector('[data-side-fold]')!);

const entry = (path: string, stage = 'SYS.PLC') => ({ stage, path, size: 2048, modified: Date.UTC(2026, 11, 22), format: stages.formatOfFile(path) });
const FILES = [entry('readme.log'), entry('motor.csv'), entry('b/press.parquet')];

const pane = () => within(screen.getByTestId('screen-stages'));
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
    mockIsAdmin.mockReturnValue(true);
    mockStages.mockResolvedValue({ ok: true, data: [{ stage: 'SYS.PLC', canRead: true, canWrite: false, isWritable: false }] });
    mockEntries.mockResolvedValue({ ok: true, data: { files: FILES, isCut: false } });
    mockEntry.mockImplementation(async (aStage: string, aPath: string) => ({ ok: true, data: entry(aPath, aStage) }));
    (listImportJobs as jest.Mock).mockResolvedValue({
        status: 'ok',
        jobs: [{ id: '1', status: 'completed', stage: 'SYS.PLC', table: 'VIB', files: [{ name: 'motor.csv', path: 'motor.csv' }], createdAt: Date.now(), updatedAt: Date.now() }],
    });
    mockRows.mockResolvedValue({ columns: ['time', 'v'], types: ['string', 'double'], rows: [['a', 1]], ms: 2 });
});

it('shows the first file that can be read, and leaves word for the tools', async () => {
    show();
    expect((await screen.findByTestId('grid')).textContent).toBe('[["a",1]]');
    expect(screen.getByRole('heading', { name: 'motor.csv' })).toBeTruthy();
    expect((await screen.findByTestId('stage-file-load')).textContent).toMatch(/^VIB, /);
    // what is said of the file, beside its name
    const sFacts = pane().getByTitle(/Read as/);
    expect(sFacts.title).toMatch(/^Read only\nFormat: CSV\nSize: 2(\.0)? KB\nChanged: .+\nRead as: @SYS\.PLC\/motor\.csv$/);
    expect(sFacts.textContent).toMatch(/^Read only · CSV · 2(\.0)? KB · .+ · @SYS\.PLC\/motor\.csv$/);
    expect(sFacts.nextElementSibling!.textContent).toMatch(/^Load history Completed/);

    fireEvent.click(screen.getByTestId('stage-file-import'));
    expect(mockOpen).toHaveBeenLastCalledWith('import', expect.anything());
    fireEvent.click(screen.getByTestId('stage-file-studio'));
    expect(mockOpen).toHaveBeenLastCalledWith('studio', expect.anything());
    const sFile = { stage: 'SYS.PLC', path: 'motor.csv' };
    expect(asked()).toEqual([[sFile], [sFile]]);
    fireEvent.click(screen.getByTestId('stage-file-sql'));
    expect(mockOpenEditor).toHaveBeenCalledWith('sql', { name: 'motor.sql', code: stages.stageFileQuery(sFile) });
});

it('says how many rows there are in all when it shows only the first', async () => {
    const mockCount = stages.countStageRows as jest.Mock;
    let tell!: (aValue: unknown) => void;
    mockCount.mockReturnValue(new Promise((aResolve) => (tell = aResolve)));
    mockRows.mockResolvedValue({ columns: ['v'], types: ['double'], rows: Array.from({ length: 200 }, (_, i) => [i]), ms: 2, holds: 'csv' });
    const { unmount } = show();
    expect(await screen.findByText('First 200 rows · Counting all rows…')).toBeTruthy();
    expect(screen.getByTestId('grid')).toBeTruthy();
    expect(mockCount).toHaveBeenCalledWith(expect.objectContaining({ path: 'motor.csv', holds: 'csv' }));
    await act(async () => tell({ ok: true, data: 50000 }));
    expect(screen.getByText('First 200 of 50,000 rows')).toBeTruthy();
    unmount();

    mockCount.mockResolvedValue({ ok: true, data: 200 });
    const next = show();
    expect(await screen.findByText('200 rows')).toBeTruthy();
    next.unmount();

    // it is only a note: the rows stay when it cannot be told
    mockCount.mockResolvedValue({ ok: false, reason: 'IO_ERROR' });
    show();
    expect(await screen.findByText('First 200 rows')).toBeTruthy();
    expect(screen.getByTestId('grid')).toBeTruthy();
});

it('tells the last load of a file to an account other than SYS too, from its own loads', async () => {
    mockIsAdmin.mockReturnValue(false);
    show();
    await screen.findByTestId('grid');
    expect(await screen.findByTestId('stage-file-load')).toHaveTextContent('VIB');
    expect(listImportJobs).toHaveBeenCalledWith({ stage: 'SYS.PLC' });
});

it('does not read a file of another format, and says why one could not be read', async () => {
    show();
    await screen.findByTestId('grid');
    mockRows.mockClear();
    fireEvent.click(screen.getByTestId('stages-file-SYS.PLC/readme.log'));
    expect(await screen.findByText('This format cannot be read')).toBeTruthy();
    expect(mockRows).not.toHaveBeenCalled();

    mockRows.mockRejectedValueOnce(new StatementError('CORRUPT_DATA'));
    fireEvent.click(screen.getByTestId('stages-file-SYS.PLC/b/press.parquet'));
    expect(await screen.findByText(/CORRUPT_DATA/)).toBeTruthy();
    // no answer says nothing of the file
    mockRows.mockRejectedValueOnce(new NoAnswerError('Network Error'));
    fireEvent.click(screen.getByText('Try again'));
    expect(await pane().findByText('The server is not answering. Check the connection, then try again.')).toBeTruthy();
    expect(pane().queryByText(/Network Error/)).toBeNull();
    fireEvent.click(pane().getByText('Try again'));
    expect(await screen.findByTestId('grid')).toBeTruthy();
});

it('takes no answer for no answer, and a refused list for a server that may have no stages', async () => {
    mockStages.mockResolvedValue({ ok: false, reason: 'Network Error', unanswered: true });
    show();
    expect((await pane().findByRole('alert')).textContent).toBe('Could not list the stagesThe server did not answer. Try again');
    mockStages.mockResolvedValue({ ok: false, reason: 'syntax error' });
    fireEvent.click(pane().getByText('Try again'));
    expect(await pane().findByText('syntax error A server without stages answers this too.')).toBeTruthy();
});

it('keeps the other stages when one could not be listed, and tries that one again', async () => {
    mockStages.mockResolvedValue({
        ok: true,
        data: [
            { stage: 'SYS.LAB', canRead: true, canWrite: false, isWritable: false },
            { stage: 'KEV.OWN', canRead: false, canWrite: false },
            { stage: 'SYS.PLC', canRead: true, canWrite: false, isWritable: false },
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
            { stage: 'SYS.PLC', canRead: true, canWrite: false, isWritable: false },
            { stage: 'SYS.OUT', canRead: true, canWrite: false, isWritable: true },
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
    await screen.findByTestId('stages-folder-SYS.PLC');
    fold('SYS.PLC');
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

it('folds a stage in what was found without folding it for good', async () => {
    show();
    const folder = () => screen.getByTestId('stages-folder-SYS.PLC');
    await screen.findByTestId('stages-file-SYS.PLC/motor.csv');
    const look = (value: string) => fireEvent.change(screen.getByTestId('stages-search'), { target: { value } });
    look('motor');
    fold('SYS.PLC');
    expect(folder()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('stages-file-SYS.PLC/motor.csv')).toBeNull();
    // looking for something else starts over
    look('press');
    expect(screen.getByTestId('stages-file-SYS.PLC/b/press.parquet')).toBeTruthy();
    fold('SYS.PLC');
    fireEvent.click(screen.getByTestId('stages-search-clear'));
    expect(screen.getByTestId('stages-search')).toHaveValue('');
    expect(screen.getByTestId('stages-search')).toHaveFocus();
    expect(folder()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('stages-file-SYS.PLC/readme.log')).toBeTruthy();
});

it('keeps a stage whose files are not all listed when none of them is like what is searched for', async () => {
    mockStages.mockResolvedValue({
        ok: true,
        data: ['SYS.CUT', 'SYS.PLC', 'SYS.SLOW'].map((stage) => ({ stage, canRead: true, canWrite: true })),
    });
    mockEntries.mockImplementation((aStage: string) =>
        aStage === 'SYS.SLOW' ? new Promise(() => {}) : Promise.resolve({ ok: true, data: { files: [entry('motor.csv', aStage)], isCut: aStage === 'SYS.CUT' } }),
    );
    mockFind.mockResolvedValue({ ok: true, data: { files: [entry('many/f_610.csv', 'SYS.CUT')], isCut: false } });
    mockEntry.mockImplementation(async (aStage: string, aPath: string) => ({ ok: true, data: entry(aPath, aStage) }));
    show();
    await screen.findByTestId('stages-file-SYS.PLC/motor.csv');
    fireEvent.change(screen.getByTestId('stages-search'), { target: { value: 'f_610' } });
    expect(screen.queryByText('No matching files')).toBeNull();
    expect(screen.getByRole('group', { name: 'Files of SYS.CUT' })).toHaveTextContent('Searching the files that are not listed…');
    expect(screen.getByRole('group', { name: 'Files of SYS.SLOW' })).toHaveTextContent('Loading the files…');
    expect(screen.queryByTestId('stages-folder-SYS.PLC')).toBeNull();
    // asked of the server: found past the end of the list
    fireEvent.click(await screen.findByTestId('stages-file-SYS.CUT/many/f_610.csv'));
    expect(mockFind).toHaveBeenCalledTimes(1);
    expect(mockFind).toHaveBeenCalledWith('SYS.CUT', 'f_610');
    expect(await pane().findByRole('heading', { name: 'many/f_610.csv' })).toBeTruthy();
    expect((await screen.findByTitle(/Read as/)).textContent).toMatch(/2(\.0)? KB/);
    mockFind.mockResolvedValue({ ok: true, data: { files: [], isCut: false } });
    fireEvent.change(screen.getByTestId('stages-search'), { target: { value: 'nothing' } });
    await waitFor(() => expect(screen.queryByTestId('stages-folder-SYS.CUT')).toBeNull());
});

it('names its buttons under the pointer too: in a narrow window they are icons alone', async () => {
    show();
    await screen.findByTestId('grid');
    expect(['sql', 'studio', 'import'].map((aName) => screen.getByTestId(`stage-file-${aName}`).title)).toEqual([
        'Open in SQL',
        'Add to Analysis studio',
        'Load into a table',
    ]);
});

it('draws lines while the list, its files or a file is read', async () => {
    let list: (aValue: unknown) => void = () => {};
    let files: (aValue: unknown) => void = () => {};
    let rows: (aValue: unknown) => void = () => {};
    mockStages.mockReturnValue(new Promise((aDone) => (list = aDone)));
    mockEntries.mockReturnValue(new Promise((aDone) => (files = aDone)));
    mockRows.mockReturnValue(new Promise((aDone) => (rows = aDone)));
    show();
    const lines = () => within(screen.getByTestId('screen-stages')).queryByRole('status');
    await waitFor(() => expect(lines()).toHaveAccessibleName('Loading'));
    await act(async () => list({ ok: true, data: [{ stage: 'SYS.PLC', canRead: true, canWrite: false, isWritable: false }] }));
    expect(screen.getByRole('heading', { name: 'Stages' })).toBeTruthy();
    expect(lines()).toHaveAccessibleName('Loading');
    await act(async () => files({ ok: true, data: { files: FILES, isCut: false } }));
    expect(screen.getByRole('heading', { name: 'motor.csv' })).toBeTruthy();
    expect(lines()).toHaveAccessibleName('Reading the file…');
    expect(lines()!.children).toHaveLength(6);
    await act(async () => rows({ columns: ['v'], types: ['double'], rows: [[1]], ms: 1 }));
    expect(lines()).toBeNull();
});

it('draws lines for a file asked for before its stage is listed, and offers the list once it is not there', async () => {
    let files: (aValue: unknown) => void = () => {};
    mockEntries.mockReturnValue(new Promise((aDone) => (files = aDone)));
    render(
        <RecoilRoot initializeState={({ set }) => set(gStageTarget, { stage: 'SYS.PLC', path: 'gone.csv' })}>
            <StagesScreen />
        </RecoilRoot>,
    );
    await waitFor(() => expect(mockEntries).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'gone.csv' })).toBeTruthy();
    expect(screen.getByRole('status')).toHaveAccessibleName('Loading');
    await act(async () => files({ ok: true, data: { files: FILES, isCut: false } }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose another' }));
    expect(chooseFromList).toHaveBeenCalledWith('STAGES');
});

describe('dropping a stage', () => {
    const folderOf = (stage: string) => `/data/${stage.slice(4).toLowerCase()}`;
    /** What the server has: a drop takes one off. */
    const serve = (aFiles: Record<string, string[] | undefined>) => {
        const sLeft = { ...aFiles };
        mockStages.mockImplementation(async () => ({ ok: true, data: Object.keys(sLeft).map((stage) => ({ stage, folder: folderOf(stage), canRead: true, canWrite: true })) }));
        mockEntries.mockImplementation(async (aStage: string) => {
            const sFiles = sLeft[aStage];
            return sFiles ? { ok: true, data: { files: sFiles.map((aPath) => entry(aPath, aStage)), isCut: false } } : { ok: false, reason: 'cannot open' };
        });
        mockDrop.mockImplementation(async (aStage: string) => {
            delete sLeft[aStage];
            return { ok: true };
        });
    };
    const dialog = () => screen.queryByTestId('stage-drop-modal');
    const confirm = async () => {
        await act(async () => {
            fireEvent.click(screen.getByTestId('stage-drop-confirm'));
        });
    };

    it('asks first, says that the folder stays, and moves on to the first file that is left', async () => {
        serve({ 'SYS.LAB': ['a.csv'], 'SYS.PLC': ['motor.csv'], 'SYS.ROBOT': ['arm.csv'] });
        show();
        fireEvent.click(await screen.findByTestId('stages-file-SYS.PLC/motor.csv'));
        await screen.findByRole('heading', { name: 'motor.csv' });
        askToDrop('SYS.PLC');
        // the row does not fold under it
        expect(screen.getByTestId('stages-folder-SYS.PLC')).toHaveAttribute('aria-expanded', 'true');
        expect(dialog()).toHaveTextContent("This removes the PLC stage. The server's /data/plc folder and its files stay as they are.");
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
        expect(mockDrop).not.toHaveBeenCalled();

        await confirm();
        expect(mockDrop.mock.calls).toEqual([['SYS.PLC']]);
        expect(dialog()).toBeNull();
        expect(screen.queryByTestId('stages-folder-SYS.PLC')).toBeNull();
        expect(await screen.findByRole('heading', { name: 'a.csv' })).toBeTruthy();
        // on the row that took its place
        await waitFor(() => expect(screen.getByTestId('stages-folder-SYS.ROBOT')).toHaveFocus());
    });

    it('leaves the file on screen when it is of another stage, and the focus on the last row when the last one goes', async () => {
        serve({ 'SYS.LAB': ['a.csv'], 'SYS.PLC': ['motor.csv'] });
        show();
        await screen.findByRole('heading', { name: 'a.csv' });
        const pick = () => {
            fireEvent.contextMenu(screen.getByTestId('stages-folder-SYS.PLC'));
            fireEvent.click(screen.getByTestId('stages-menu-drop'));
        };
        pick();
        // not done after all: back to the row, as the item it came from is gone
        jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
        fireEvent.click(within(dialog()!).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.getByTestId('stages-folder-SYS.PLC')).toHaveFocus());
        pick();
        await confirm();
        expect(screen.getByRole('heading', { name: 'a.csv' })).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('stages-folder-SYS.LAB')).toHaveFocus());
        // a file has no such menu
        fireEvent.contextMenu(screen.getByTestId('stages-file-SYS.LAB/a.csv'));
        expect(screen.queryByTestId('stages-menu')).toBeNull();
    });

    it('stays open with the reason when the server refuses, and can be tried again', async () => {
        serve({ 'SYS.PLC': ['motor.csv'] });
        mockDrop
            .mockResolvedValueOnce({ ok: false, cause: 'in-use', reason: 'busy' })
            .mockResolvedValueOnce({ ok: false, cause: 'refused', reason: 'ACCESS_DENIED' })
            .mockResolvedValueOnce({ ok: false, cause: 'unsure', reason: 'Network Error' });
        show();
        await screen.findByTestId('stages-menu-SYS.PLC');
        askToDrop('SYS.PLC');
        await confirm();
        expect(within(dialog()!).getByRole('alert')).toHaveTextContent('Something is reading this stage, or a view is made of it.');
        expect(screen.getByTestId('stage-drop-confirm')).toHaveFocus();
        await confirm();
        expect(within(dialog()!).getByRole('alert')).toHaveTextContent('The stage was not removed.ACCESS_DENIED');
        await confirm();
        // no answer: it may be gone, and the browser's own words are not shown
        expect(within(dialog()!).getByRole('alert')).toHaveTextContent('Could not tell whether the stage was removed.The server did not answer.');
        expect(screen.getByTestId('stages-folder-SYS.PLC')).toBeTruthy();
        await confirm();
        expect(dialog()).toBeNull();
        // the last one: nothing in the list to take the focus
        expect(await pane().findByText('No stages yet')).toBeTruthy();
        await waitFor(() => expect(pane().getByRole('heading', { name: 'Stages' })).toHaveFocus());
    });

    it('gives the focus to the next of the stages found, not of all there are', async () => {
        serve({ 'SYS.A': ['x.csv'], 'SYS.B': ['motor.csv'], 'SYS.C': ['motor.csv'], 'SYS.D': ['motor.csv'] });
        show();
        await screen.findByTestId('stages-file-SYS.D/motor.csv');
        fireEvent.change(screen.getByPlaceholderText('Search files'), { target: { value: 'motor' } });
        expect(screen.queryByTestId('stages-folder-SYS.A')).toBeNull();
        askToDrop('SYS.B');
        await confirm();
        await waitFor(() => expect(screen.getByTestId('stages-folder-SYS.C')).toHaveFocus());
    });

    it('keeps asking about the stage it was opened for, whatever file comes under it', async () => {
        const sFiles: Record<string, string[] | undefined> = { 'SYS.A': undefined, 'SYS.C': ['c.csv'] };
        mockStages.mockImplementation(async () => ({ ok: true, data: Object.keys(sFiles).map((stage) => ({ stage, folder: folderOf(stage), canRead: true, canWrite: true })) }));
        mockEntries.mockImplementation(async (aStage: string) =>
            sFiles[aStage] ? { ok: true, data: { files: sFiles[aStage]!.map((aPath) => entry(aPath, aStage)), isCut: false } } : { ok: false, reason: 'cannot open' },
        );
        const FilePicker = () => {
            const setTarget = useSetRecoilState(gStageTarget);
            return <button onClick={() => setTarget({ stage: 'SYS.C', path: 'c.csv' })}>another file</button>;
        };
        render(
            <RecoilRoot initializeState={({ set }) => set(gStageTarget, { stage: 'SYS.A', path: 'a.csv' })}>
                <StagesScreen />
                <FilePicker />
            </RecoilRoot>,
        );
        fireEvent.click(await screen.findByTestId('stage-drop'));
        fireEvent.click(screen.getByRole('button', { name: 'another file' }));
        expect(await screen.findByRole('heading', { name: 'c.csv' })).toBeTruthy();
        expect(dialog()).toHaveTextContent('This removes the A stage.');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(dialog()).toBeNull();
    });

    it('is offered under the reason and in the screen when a stage cannot be read', async () => {
        serve({ 'SYS.GONE': undefined });
        show();
        expect(await pane().findByText('Could not read GONE')).toBeTruthy();
        expect(pane().getByRole('heading', { name: 'GONE' })).toBeTruthy();
        expect(pane().getByText('Stage · /data/gone')).toBeTruthy();
        expect(pane().getByRole('alert')).toHaveTextContent(/remove this stage and register the new location\.cannot open/);
        expect(screen.getByTestId('stages-error-SYS.GONE')).toHaveTextContent('/data/gone · cannot open');
        fireEvent.click(screen.getByTestId('stages-error-SYS.GONE-drop'));
        expect(dialog()).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.click(pane().getByTestId('stage-drop'));
        await confirm();
        expect(await pane().findByText('No stages yet')).toBeTruthy();
    });

    it('is offered beside Refresh when the only stage has no files', async () => {
        serve({ 'SYS.OUT': [] });
        show();
        expect(await pane().findByText('The folder has no files')).toBeTruthy();
        expect(pane().getByRole('heading', { name: 'OUT' })).toBeTruthy();
        fireEvent.click(pane().getByTestId('stage-drop'));
        expect(dialog()).toBeTruthy();
    });

    it('names none when several have no files', async () => {
        serve({ 'SYS.IN': [], 'SYS.OUT': [] });
        show();
        expect(await pane().findByText('No files in the stages')).toBeTruthy();
        expect(pane().queryByTestId('stage-drop')).toBeNull();
        expect(screen.getByTestId('stages-menu-SYS.IN')).toBeTruthy();
    });

    it('is for SYS and the owner of the stage alone', async () => {
        mockIsAdmin.mockReturnValue(false);
        serve({ 'KEV.GONE': undefined, 'SYS.MINE': undefined });
        show();
        expect(await pane().findByText('Could not read KEV.GONE')).toBeTruthy();
        expect(pane().getByRole('alert')).not.toHaveTextContent('remove this stage');
        expect(pane().queryByTestId('stage-drop')).toBeNull();
        fireEvent.contextMenu(screen.getByTestId('stages-folder-KEV.GONE'));
        expect(screen.queryByTestId('stages-menu')).toBeNull();
        expect(screen.queryByTestId('stages-menu-KEV.GONE')).toBeNull();
        // the owner: all but the mode, which is SYS's
        fireEvent.click(screen.getByTestId('stages-menu-SYS.MINE'));
        expect(within(screen.getByTestId('stages-menu')).getByText('Remove stage')).toBeTruthy();
        expect(screen.queryByTestId('stages-menu-mode')).toBeNull();
    });

    it('is offered for the stage of a file another screen asked for', async () => {
        serve({ 'SYS.LAB': ['a.csv'], 'SYS.GONE': undefined });
        render(
            <RecoilRoot initializeState={({ set }) => set(gStageTarget, { stage: 'SYS.GONE', path: 'x.csv' })}>
                <StagesScreen />
            </RecoilRoot>,
        );
        expect(await screen.findByRole('heading', { name: 'GONE' })).toBeTruthy();
        fireEvent.click(screen.getByTestId('stage-drop'));
        await confirm();
        expect(await screen.findByRole('heading', { name: 'a.csv' })).toBeTruthy();
        // the side panel is not there
        await waitFor(() => expect(screen.getByRole('heading', { name: 'a.csv' })).toHaveFocus());
    });
});

describe('a file that cannot be read', () => {
    const FILE = { ...FILES[1], size: 2048 };

    it('of 0 B is called empty, with nothing to try again and nothing asked of the server', async () => {
        mockEntries.mockResolvedValue({ ok: true, data: { files: [{ ...FILE, size: 0 }], isCut: false } });
        show();
        expect(await screen.findByText('This file is empty')).toBeTruthy();
        expect(pane().queryByRole('button', { name: 'Try again' })).toBeNull();
        expect(screen.getByTestId('stage-file-import')).toBeDisabled();
        expect(mockRows).not.toHaveBeenCalled();
    });

    it('is told what to check over what the server said, and that the server is silent when it is', async () => {
        mockEntries.mockResolvedValue({ ok: true, data: { files: [FILE], isCut: false } });
        mockRows.mockRejectedValueOnce(new StatementError('unknown or ambiguous format')).mockRejectedValueOnce(new StatementError());
        show();
        expect(await screen.findByText(/what is in it is CSV/)).toBeTruthy();
        expect(pane().getByText('unknown or ambiguous format').tagName).toBe('SMALL');
        fireEvent.click(pane().getByRole('button', { name: 'Try again' }));
        expect(await pane().findByText(/The server is not answering/)).toBeTruthy();
        expect(pane().queryByText(/what is in it/)).toBeNull();
    });
});

it('says in the language shown that the server did not answer for a stage, in the list and in the screen', async () => {
    mockEntries.mockResolvedValue({ ok: false, reason: 'The server did not answer.', unanswered: true });
    await act(() => i18n.changeLanguage('ko'));
    show();
    await waitFor(() => expect(screen.getByTestId('stages-error-SYS.PLC')).toHaveTextContent('서버가 응답하지 않습니다.'));
    expect(document.body).not.toHaveTextContent('The server did not answer');
    await act(() => i18n.changeLanguage('en'));
});

it('does not keep the files of a stage that may be read no longer', async () => {
    show();
    await screen.findByTestId('grid');
    mockStages.mockResolvedValue({ ok: true, data: [{ stage: 'SYS.PLC', canRead: false, canWrite: false }] });
    fireEvent.click(screen.getByTestId('stages-refresh'));
    await waitFor(() => expect(screen.queryByTestId('grid')).toBeNull());
    expect(screen.queryByTestId('stage-file-import')).toBeNull();
});

describe('what another window did to a stage meanwhile', () => {
    const refuse = () => mockRows.mockRejectedValue(new StatementError('IO_ERROR'));
    const openPress = async () => {
        show();
        await screen.findByTestId('grid');
        refuse();
    };
    const press = () => fireEvent.click(screen.getByTestId('stages-file-SYS.PLC/b/press.parquet'));

    it('says that it is gone, not that the file is of another format', async () => {
        await openPress();
        mockStages.mockResolvedValue({ ok: true, data: [] });
        press();
        expect(await screen.findByText('Stage not found')).toBeTruthy();
        expect(pane().queryByText(/IO_ERROR/)).toBeNull();
        expect(screen.queryByTestId('stages-folder-SYS.PLC')).toBeNull();
    });
    it('says that it may not be read any more', async () => {
        await openPress();
        mockStages.mockResolvedValue({ ok: true, data: [{ stage: 'SYS.PLC', canRead: false, canWrite: true, isWritable: true }] });
        press();
        expect(await screen.findByText('You do not have permission to read PLC')).toBeTruthy();
    });
    it('says that the file is gone, and takes it off the list', async () => {
        await openPress();
        mockEntry.mockResolvedValue({ ok: true, data: undefined });
        press();
        expect(await screen.findByText('This file is not here')).toBeTruthy();
        expect(screen.queryByTestId('stages-file-SYS.PLC/b/press.parquet')).toBeNull();
    });
    it('keeps what the server said when the stage and the file are as they were', async () => {
        await openPress();
        press();
        expect(await screen.findByText('IO_ERROR')).toBeTruthy();
    });
});
