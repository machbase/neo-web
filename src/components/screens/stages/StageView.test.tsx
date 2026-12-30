import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import * as stages from '@/api/repository/stages';
import { StagesSide } from '@/components/side/Stages';
import { gStageTarget } from '@/recoil/stages';
import { StagesScreen } from '../StagesScreen';

const mockUser = jest.fn(() => 'sys');
jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: jest.fn() }), useActiveTabKind: () => 'stages' }));
jest.mock('../shared/useOpenInTool', () => ({ useOpenEditor: () => jest.fn() }));
jest.mock('../catalog/DataGrid', () => ({ DataGrid: () => <pre data-testid="grid" /> }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => mockUser(), isCurUserEqualAdmin: () => mockUser() === 'sys' }));
jest.mock('@/api/repository/importJobs', () => ({ ...jest.requireActual('@/api/repository/importJobs'), listImportJobs: async () => ({ status: 'ok', jobs: [] }) }));
jest.mock('@/api/repository/catalog', () => ({ ...jest.requireActual('@/api/repository/catalog'), readFileHead: async () => ({ columns: ['v'], types: ['double'], rows: [[1]], ms: 1 }) }));
jest.mock('@/api/repository/stages', () => ({
    ...jest.requireActual('@/api/repository/stages'),
    ...Object.fromEntries(
        ['listStages', 'listStageEntries', 'listStageLevel', 'listStageGrants', 'listAccounts', 'hasStage', 'renameStage', 'setStageMode', 'giveStage', 'revokeStage'].map((aName) => [
            aName,
            jest.fn(),
        ]),
    ),
}));
const mocked = stages as jest.Mocked<typeof stages>;

const AT = Date.UTC(2026, 11, 22);
const stageOf = (stage: string, aMore: Partial<stages.Stage> = {}): stages.Stage => {
    const [owner, name] = stage.split('.');
    return { stage, owner, name, canRead: true, canWrite: true, isWritable: true, comment: 'Line one', folder: '/data/plc', createdAt: AT, ...aMore };
};
const entry = (path: string) => ({ stage: 'SYS.PLC', path, size: 2048, modified: AT, format: stages.formatOfFile(path) });
const LEVELS: Record<string, stages.StageLevel> = {
    '': { folders: ['2026/'], files: [entry('motor.csv'), entry('notes.log')], isCut: false },
    '2026/': { folders: ['2026/12/'], files: [], isCut: false },
    '2026/12/': { folders: [], files: [], isCut: false },
};
const grant = (grantee: string, permission: stages.StagePermission, grantor = 'SYS') => ({ grantor, grantee, permission, at: AT });
const ok = <T,>(data: T) => ({ ok: true as const, data });

const pane = () => within(screen.getByTestId('screen-stages'));
const show = (aPath = '', aStage = 'SYS.PLC') =>
    render(
        <RecoilRoot initializeState={({ set }) => set(gStageTarget, { stage: aStage, path: aPath })}>
            <StagesSide />
            <StagesScreen />
        </RecoilRoot>,
    );
const press = (aTestId: string) => act(async () => void fireEvent.click(screen.getByTestId(aTestId)));

beforeEach(() => {
    jest.clearAllMocks();
    mockUser.mockReturnValue('sys');
    mocked.listStages.mockResolvedValue(ok([stageOf('SYS.PLC')]));
    mocked.listStageEntries.mockResolvedValue(ok({ files: [entry('motor.csv')], isCut: false }));
    mocked.listStageLevel.mockImplementation(async (_, aFolder) => ok(LEVELS[aFolder] ?? { folders: [], files: [], isCut: false, isMissing: true }));
    mocked.listStageGrants.mockResolvedValue(ok([grant('BOB', 'READ'), grant('BOB', 'WRITE'), grant('KIM', 'READ')]));
    mocked.listAccounts.mockResolvedValue(ok(['AMY', 'BOB', 'SYS']));
    mocked.hasStage.mockResolvedValue(ok(false));
    for (const aName of ['renameStage', 'setStageMode', 'giveStage', 'revokeStage'] as const) mocked[aName].mockResolvedValue({ ok: true });
});

it('opens a stage from its name in the list, goes through its folders, and opens a file', async () => {
    show('motor.csv');
    await screen.findByTestId('grid');
    await press('stages-folder-SYS.PLC');
    expect(pane().getByRole('heading', { name: 'PLC' })).toBeTruthy();
    // pressing the name does not fold it
    expect(screen.getByTestId('stages-folder-SYS.PLC')).toHaveAttribute('aria-current');
    expect(screen.getByTestId('stages-file-SYS.PLC/motor.csv')).toBeTruthy();
    const sRows = within(await screen.findByTestId('stage-level')).getAllByRole('row');
    expect(sRows.map((aRow) => aRow.querySelector('td')?.textContent)).toEqual([undefined, '2026', 'motor.csv', 'notes.log']);
    expect(sRows[3]).toHaveTextContent('LOG');
    expect(pane().getByText('1 folder, 2 files')).toBeTruthy();

    await press('stage-level-2026/');
    await press('stage-level-2026/12/');
    expect(await screen.findByText('The folder has no files')).toBeTruthy();
    const sCrumbs = within(pane().getByRole('navigation', { name: 'Folder location' }));
    expect(sCrumbs.getAllByRole('button').map((aOne) => aOne.textContent)).toEqual(['PLC', '2026']);
    await waitFor(() => expect(pane().getByRole('heading', { name: 'PLC' })).toHaveFocus());
    await act(async () => void fireEvent.click(sCrumbs.getByRole('button', { name: 'PLC' })));
    await press('stage-level-motor.csv');
    expect(await screen.findByTestId('grid')).toBeTruthy();
});

it('says that a folder is gone, that there is more than is listed, and why a folder could not be read', async () => {
    const { unmount } = show('old/');
    expect(await screen.findByText('Folder not found')).toBeTruthy();
    mocked.listStageLevel.mockResolvedValue(ok({ ...LEVELS[''], isCut: true }));
    await act(async () => void fireEvent.click(pane().getByRole('button', { name: 'Back to the stage' })));
    // the next part goes after what is there; one that could not be read leaves it as it is
    mocked.listStageLevel.mockResolvedValueOnce({ ok: false, reason: 'IO_ERROR' });
    fireEvent.click(await screen.findByTestId('stage-level-more'));
    expect(await screen.findByText('Could not list more. IO_ERROR')).toBeTruthy();
    mocked.listStageLevel.mockResolvedValueOnce(ok({ folders: [], files: [entry('notes.log'), entry('z.csv')], isCut: false }));
    await press('stage-level-more');
    expect(mocked.listStageLevel).toHaveBeenLastCalledWith('SYS.PLC', '', 3);
    expect(await pane().findByText('1 folder, 3 files')).toBeTruthy();
    expect(screen.queryByTestId('stage-level-more')).toBeNull();
    unmount();
    mocked.listStageLevel.mockResolvedValue({ ok: false, reason: 'IO_ERROR' });
    show();
    expect(await screen.findByText('The files could not be listed')).toBeTruthy();
    expect(pane().getByText('IO_ERROR')).toBeTruthy();
});

it('tells an account that was given a stage by whom, and nothing of the others', async () => {
    mockUser.mockReturnValue('bob');
    mocked.listStages.mockResolvedValue(ok([stageOf('AMY.LINE', { folder: '', isWritable: false, canWrite: false, comment: '' })]));
    mocked.listStageGrants.mockResolvedValue(ok([grant('BOB', 'READ', 'AMY'), grant('BOB', 'WRITE')]));
    show('', 'AMY.LINE');
    const sInfo = await screen.findByTestId('stage-info');
    await waitFor(() => expect(sInfo).toHaveTextContent(/Given by AMY/));
    expect(sInfo).toHaveTextContent(/Given by SYS .* Cannot write now/);
    expect(sInfo).toHaveTextContent('No description');
    expect(sInfo).not.toHaveTextContent('Server folder');
    for (const aTestId of ['stage-rename', 'stage-mode', 'stage-drop']) expect(screen.queryByTestId(aTestId)).toBeNull();
    expect(pane().queryByRole('tablist')).toBeNull();
    expect(screen.queryByTestId('stages-menu-AMY.LINE')).toBeNull();
});

it('does not ask for the files of a stage that is only written', async () => {
    mockUser.mockReturnValue('bob');
    mocked.listStages.mockResolvedValue(ok([stageOf('AMY.BOX', { canRead: false })]));
    mocked.listStageGrants.mockResolvedValue(ok([grant('BOB', 'WRITE', 'AMY')]));
    show('', 'AMY.BOX');
    expect(await screen.findByText(/ask AMY \(the owner\) or SYS/)).toBeTruthy();
    expect(mocked.listStageLevel).not.toHaveBeenCalled();
});

it('says that a stage is not there', async () => {
    show('', 'SYS.NONE');
    expect(await screen.findByText('Stage not found')).toBeTruthy();
});

it('gives a permission and takes one back, and reads them again', async () => {
    show();
    await screen.findByText('Accounts with permission 2').then((aTab) => act(async () => void fireEvent.click(aTab)));
    const sRows = within(screen.getByTestId('stage-grants')).getAllByRole('row');
    expect(sRows).toHaveLength(4);
    await press('stage-revoke-BOB-WRITE');
    expect(screen.getByTestId('stage-revoke-modal')).toHaveTextContent('The read permission stays.');
    mocked.revokeStage.mockResolvedValueOnce({ ok: false, cause: 'in-use', reason: 'ERR-2031' });
    await press('stage-revoke-modal-confirm');
    expect(screen.getByRole('alert')).toHaveTextContent('The permission was not revoked.The server is busy');
    mocked.listStageGrants.mockResolvedValue(ok([]));
    await press('stage-revoke-modal-confirm');
    expect(mocked.revokeStage).toHaveBeenLastCalledWith('SYS.PLC', 'BOB', 'WRITE');
    expect(await screen.findByText('No account has permission')).toBeTruthy();

    await press('stage-give');
    expect(screen.getByTestId('stage-give-modal-confirm')).toBeDisabled();
    await press('stage-give-account');
    expect(screen.queryByRole('option', { name: 'SYS' })).toBeNull();
    await act(async () => void fireEvent.click(screen.getByRole('option', { name: 'AMY' })));
    await press('stage-give-read');
    await press('stage-give-modal-confirm');
    expect(mocked.giveStage).toHaveBeenCalledWith('SYS.PLC', 'AMY', ['READ']);
});

it('renames the stage that is shown, and still shows it', async () => {
    show('2026/');
    await screen.findByTestId('stage-level');
    await press('stage-rename');
    expect(screen.getByTestId('stage-rename-modal-confirm')).toBeDisabled();
    const type = (value: string) => fireEvent.change(screen.getByTestId('stage-rename-name'), { target: { value } });
    type('1line');
    await press('stage-rename-modal-confirm');
    expect(mocked.hasStage).not.toHaveBeenCalled();
    type('line');
    mocked.hasStage.mockResolvedValueOnce(ok(true));
    await press('stage-rename-modal-confirm');
    expect(screen.getByText('There is a stage with this name.')).toBeTruthy();
    expect(mocked.renameStage).not.toHaveBeenCalled();
    mocked.listStages.mockResolvedValue(ok([stageOf('SYS.LINE')]));
    await press('stage-rename-modal-confirm');
    expect(mocked.renameStage).toHaveBeenCalledWith('SYS.PLC', 'LINE');
    expect(await screen.findByRole('heading', { name: 'LINE' })).toBeTruthy();
    expect(mocked.listStageLevel).toHaveBeenLastCalledWith('SYS.LINE', '2026/');
});

it('changes the mode from the menu, and says what becomes of the permissions given', async () => {
    show();
    await screen.findByTestId('stage-level');
    await press('stages-menu-SYS.PLC');
    await press('stages-menu-mode');
    await press('stage-mode-read');
    expect(screen.getByTestId('stage-mode-modal')).toHaveTextContent('given to 1 account is kept');
    mocked.listStages.mockResolvedValue(ok([stageOf('SYS.PLC', { isWritable: false, canWrite: false })]));
    await press('stage-mode-modal-confirm');
    expect(mocked.setStageMode).toHaveBeenCalledWith('SYS.PLC', false);
    await waitFor(() => expect(screen.getByTestId('stage-info')).toHaveTextContent('Read only'));
});

it('says that the stage was dropped or renamed elsewhere, and shows so once the dialog is closed', async () => {
    show();
    await screen.findByTestId('stage-rename');
    await press('stage-rename');
    fireEvent.change(screen.getByTestId('stage-rename-name'), { target: { value: 'line' } });
    mocked.renameStage.mockResolvedValue({ ok: false, cause: 'refused', reason: 'ERR-1' });
    await press('stage-rename-modal-confirm');
    expect(await screen.findByText('ERR-1')).toBeTruthy();
    mocked.listStages.mockResolvedValue(ok([stageOf('SYS.LAB')]));
    await press('stage-rename-modal-confirm');
    expect(await screen.findByText('The PLC stage is no longer there. It was removed or renamed.')).toBeTruthy();
    expect(screen.getByTestId('stage-rename-modal-confirm')).toBeDisabled();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(await screen.findByText('Stage not found')).toBeTruthy();
    // and the name it goes by now is in the list
    expect(await screen.findByTestId('stages-folder-SYS.LAB')).toBeTruthy();
});
