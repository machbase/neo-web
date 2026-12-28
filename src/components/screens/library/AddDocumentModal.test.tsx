import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createWorkspaceDoc, listWorkspaceDocs } from '@/api/repository/workspaceDocs';
import type { SetupReport, SetupStep } from '@/api/repository/ownTableSetup';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { isCurUserEqualAdmin } from '@/utils';
import { AddDocumentModal } from './AddDocumentModal';

jest.mock('@/api/repository/workspaceDocs', () => ({
    ...jest.requireActual('@/api/repository/workspaceDocs'),
    createWorkspaceDoc: jest.fn(),
    listWorkspaceDocs: jest.fn(),
}));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));
jest.mock('@/components/side/FileExplorer/SaveModal', () => ({
    SaveModal: ({ owner, pIsSave, setIsOpen }: any) => (
        <button data-testid="file-save-dialog" onClick={() => setIsOpen(false)}>
            {`${pIsSave} ${owner.name} ${owner.code}`}
        </button>
    ),
}));

const mockCreate = createWorkspaceDoc as jest.Mock;
const mockList = listWorkspaceDocs as jest.Mock;
const TAB = { id: 't1', type: 'sql', name: 'daily', code: 'SELECT 9;', savedCode: false, path: '' };
const VIEW = { id: 'd1', name: 'daily.sql', kind: 'sql', version: 1, updated: 1, workspace: 'default', content: 'SELECT 9;', changes: [] };
const steps = (aStates: string): SetupStep[] => aStates.split(' ').map((state) => ({ state: state as SetupStep['state'], ms: 0 }));
const stopped = (aStates: string, aFailure: object) => ({
    ok: false,
    cause: 'failed',
    reason: 'disk is full',
    setup: { steps: steps(aStates), failure: { reason: 'disk is full', cause: 'refused', diffs: [], ...aFailure } },
});
const onClose = jest.fn();
const press = (aId: string) => act(async () => void fireEvent.click(screen.getByTestId(aId)));
const saveFirst = async (aResult: unknown) => {
    mockCreate.mockResolvedValueOnce(aResult);
    render(
        <TabsTestRoot initialBoards={[TAB] as any}>
            <AddDocumentModal onClose={onClose} />
        </TabsTestRoot>,
    );
    await press('library-add-confirm');
};

beforeEach(() => {
    jest.resetAllMocks();
    (isCurUserEqualAdmin as jest.Mock).mockReturnValue(true);
    mockList.mockResolvedValue({ ok: true, data: { docs: [], workspaces: [{ id: 'default' }] } });
});

it('says at which step the first save stopped, and saves once trying again gets through', async () => {
    await saveFirst(stopped('ok fail wait wait wait', { at: 1 }));
    const sModal = screen.getByTestId('library-setup-modal');
    expect(sModal).toHaveTextContent('The table needed for the first save could not be created. What you were editing is still here.');
    expect(sModal).toHaveTextContent('Create the table');
    expect(sModal).toHaveTextContent('disk is full');
    let finish!: (aResult: unknown) => void;
    mockCreate.mockImplementationOnce((_aName, _aKind, _aContent, _aWorkspace, aReport: SetupReport) => {
        aReport(steps('ok run wait wait wait'));
        return new Promise((aResolve) => (finish = aResolve));
    });
    await press('library-setup-retry');
    expect(sModal).toHaveTextContent('Saving');
    expect(
        within(sModal)
            .getAllByRole('listitem')
            .map((aItem) => aItem.dataset.state),
    ).toEqual(['ok', 'run', 'wait', 'wait', 'wait']);
    ['library-setup-retry', 'library-setup-file'].forEach((aId) => expect(screen.getByTestId(aId)).toBeDisabled());
    await act(async () => finish({ ok: true, data: VIEW }));
    expect(mockCreate).toHaveBeenLastCalledWith('daily.sql', 'sql', 'SELECT 9;', 'default', expect.any(Function));
    expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([
    ['shape', 3, 'its structure is different. This table is not changed or deleted.'],
    ['unanswered', 1, 'It is not known whether the table was created.'],
])('tells a table that is %s apart', async (cause, at, aText) => {
    await saveFirst(stopped('ok pass pass fail wait', { at, cause, diffs: [{ name: 'CONTENT', expected: 'TEXT', found: '' }] }));
    expect(screen.getByTestId('library-setup-modal')).toHaveTextContent(aText);
    expect(screen.queryByTestId('setup-diffs') !== null).toBe(cause === 'shape');
});

it('hands the open tab over to the file dialog', async () => {
    await saveFirst(stopped('ok fail wait wait wait', { at: 1 }));
    await press('library-setup-file');
    expect(screen.getByTestId('file-save-dialog')).toHaveTextContent('true daily SELECT 9;');
    expect(screen.queryByTestId('library-setup-modal')).toBeNull();
    await press('file-save-dialog');
    expect(onClose).toHaveBeenCalledTimes(1);
});

it('goes back to the form when the table is there and the save itself fails', async () => {
    await saveFirst(stopped('ok fail wait wait wait', { at: 1 }));
    mockCreate.mockResolvedValueOnce({ ok: false, cause: 'failed', reason: 'no privilege' });
    await press('library-setup-retry');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('no privilege');
});

it('adds only what is in sight: a search that hides the picked row picks the first one left', async () => {
    const sTabs = [
        { ...TAB, code: '-- line A\nSELECT 1;' },
        { ...TAB, id: 't2', name: 'other', code: '-- line B\nSELECT 2;' },
    ];
    await act(async () => {
        render(
            <TabsTestRoot initialBoards={sTabs as any} initialSelectedTab="t1">
                <AddDocumentModal onClose={onClose} />
            </TabsTestRoot>,
        );
    });
    const sName = screen.getByTestId('library-add-name');
    const search = (value: string) => fireEvent.change(screen.getByTestId('library-add-search'), { target: { value } });
    fireEvent.change(sName, { target: { value: 'mine.sql' } });
    search('line');
    expect(sName).toHaveValue('mine.sql');
    search('line B');
    expect(screen.getByRole('radio')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('library-add-name')).not.toHaveValue('mine.sql');
    search('no such');
    expect(screen.getByTestId('library-add-confirm')).toBeDisabled();
    search('');
    expect(screen.getByTestId('library-add-confirm')).toBeEnabled();
});

it('says of a tab on a file that the file stays as it is, and only of one', async () => {
    const sTabs = [{ ...TAB, name: 'daily.sql', path: '/work/' }, { ...TAB, id: 't2', name: 'other' }];
    await act(async () => {
        render(
            <TabsTestRoot initialBoards={sTabs as any} initialSelectedTab="t1">
                <AddDocumentModal onClose={onClose} />
            </TabsTestRoot>,
        );
    });
    const sModal = screen.getByTestId('library-add-modal');
    expect(sModal).toHaveTextContent('The file stays as it is. What is in the tab now is saved as a document.');
    await press('library-add-row-t2');
    expect(sModal).not.toHaveTextContent('The file stays as it is.');
    expect(sModal).toHaveTextContent('A version is kept each time you save.');
});
