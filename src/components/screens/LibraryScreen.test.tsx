import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { LibrarySide } from '@/components/side/Library';
import { deleteWorkspaceDoc, getWorkspaceDoc, getWorkspaceDocContent, listWorkspaceDocs, restoreWorkspaceDoc, saveWorkspaceDoc, createWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { isCurUserEqualAdmin } from '@/utils';
import { LibraryScreen } from './LibraryScreen';

jest.mock('@/api/repository/workspaceDocs');
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));
jest.mock('@/components/monaco/CodeView', () => ({
    CodeView: ({ text }: any) => <pre data-testid="code">{Array.isArray(text) ? text.map((aLine: any) => `${aLine.mark ?? ' '}${aLine.text}`).join('|') : text}</pre>,
}));

const mock = <T extends (...aArgs: any[]) => any>(aFunction: T) => aFunction as unknown as jest.Mock;
const doc = (aVersion: number) => ({ id: 'd1', name: 'daily.sql', kind: 'sql', version: aVersion, updated: 1766370000000 });
const view = (aVersion: number, aContent = `SELECT ${aVersion};`) => ({
    ...doc(aVersion),
    content: aContent,
    changes: Array.from({ length: aVersion }, (_, i) => ({ revision: aVersion - i, action: 'save', author: 'SYS', at: 1766370000000 })),
});
const good = <T,>(data: T) => ({ ok: true, data });
const bad = (cause: string, reason = 'disk is full') => ({ ok: false, cause, reason });

const SQL_TAB = { id: 't1', type: 'sql', name: 'daily', code: 'SELECT 9;', savedCode: false, path: '' };
const show = async (aBoards: any[] = []) => {
    render(
        <TabsTestRoot initialBoards={aBoards}>
            <LibrarySide />
            <LibraryScreen />
        </TabsTestRoot>,
    );
    await act(async () => {});
};
const click = async (aId: string) => {
    await act(async () => {
        fireEvent.click(screen.getByTestId(aId));
    });
};
const code = () => screen.getByTestId('code').textContent;

beforeEach(() => {
    jest.resetAllMocks();
    mock(isCurUserEqualAdmin).mockReturnValue(true);
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2)]));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(2)));
    mock(getWorkspaceDocContent).mockResolvedValue(good('SELECT 1;'));
});

it('shows the latest version, and an older one beside what changed since', async () => {
    await show();
    expect(code()).toBe('SELECT 2;');
    expect(screen.queryByTestId('library-restore')).toBeNull();
    await click('library-version-1');
    expect(code()).toBe('SELECT 1;');
    await click('library-compare');
    expect(code()).toBe('-SELECT 1;|+SELECT 2;');
});

it('restores an older version as a new one', async () => {
    mock(restoreWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 1;')));
    await show();
    await click('library-version-1');
    await click('library-restore');
    expect(restoreWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 1);
    expect(await screen.findByTestId('library-version-3')).toHaveAttribute('aria-current', 'true');
    expect(getWorkspaceDoc).toHaveBeenCalledTimes(1);
});

it('reads a document again when it is picked back before the other one came', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => (aId === 'd2' ? new Promise(() => {}) : Promise.resolve(good(view(2)))));
    await show();
    await click('library-item-d2');
    expect(screen.queryByTestId('code')).toBeNull();
    await click('library-item-d1');
    expect(code()).toBe('SELECT 2;');
});

it('says a newer version was saved, and leaves the version on screen until asked', async () => {
    mock(restoreWorkspaceDoc).mockResolvedValue(bad('conflict'));
    await show();
    await click('library-version-1');
    mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
    await click('library-restore');
    expect(screen.getByText(/v3 was saved while you had this document open/)).toBeInTheDocument();
    expect(screen.getByTestId('library-version-1')).toHaveAttribute('aria-current', 'true');
    await click('library-conflict-show');
    expect(screen.getByTestId('library-version-3')).toHaveAttribute('aria-current', 'true');
});

it('keeps the delete dialog open with the reason when it fails, and drops the document when it works', async () => {
    mock(deleteWorkspaceDoc).mockResolvedValueOnce(bad('failed')).mockResolvedValue(good(undefined));
    await show();
    await click('library-delete');
    await click('library-delete-confirm');
    expect(screen.getByTestId('library-delete-modal')).toHaveTextContent('disk is full');
    await click('library-delete-confirm');
    await waitFor(() => expect(screen.queryByTestId('library-delete-modal')).toBeNull());
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
});

it('locks the restore of a version it could not read, and reads it again', async () => {
    mock(getWorkspaceDocContent).mockResolvedValueOnce(bad('failed'));
    await show();
    await click('library-version-1');
    expect(screen.getByText('Could not load v1')).toBeInTheDocument();
    expect(screen.getByTestId('library-restore')).toBeDisabled();
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(code()).toBe('SELECT 1;');
});

it('saves an open tab as the next version of the document with its name, or as a new one', async () => {
    mock(saveWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 9;')));
    mock(createWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd2', name: 'other.sql' }));
    await show([SQL_TAB]);
    await click('library-save-tab');
    expect(screen.getByTestId('library-save-confirm')).toHaveTextContent('Save as v3');
    await click('library-save-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');

    await click('library-save-tab');
    fireEvent.change(screen.getByTestId('library-save-name'), { target: { value: 'other' } });
    await click('library-save-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledWith('other.sql', 'sql', 'SELECT 9;');
});

const two = () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => Promise.resolve(good(aId === 'd2' ? { ...view(1, 'B'), id: 'd2', name: 'b.sql' } : view(3))));
};

it.each([
    ['a restore', good(view(3, 'SELECT 1;'))],
    ['a conflict', bad('conflict')],
])('%s answered after another document was picked leaves that one as it is', async (_name, aAnswer) => {
    two();
    let answer!: (aValue: unknown) => void;
    mock(restoreWorkspaceDoc).mockReturnValue(new Promise((aResolve) => (answer = aResolve)));
    await show();
    await click('library-version-1');
    await click('library-restore');
    await click('library-item-d2');
    await act(async () => answer(aAnswer));
    expect(code()).toBe('B');
    expect(screen.queryByTestId('library-conflict-modal')).toBeNull();
});

it('reads the list before it makes a new document: never a second one of a name', async () => {
    mock(createWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd9' }));
    mock(saveWorkspaceDoc).mockResolvedValue(good(view(3)));
    mock(listWorkspaceDocs).mockResolvedValue(bad('failed'));
    await show([SQL_TAB]);
    await click('library-save-tab');
    await click('library-save-confirm');
    expect(screen.getByTestId('library-save-modal')).toHaveTextContent('disk is full');
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2)]));
    await click('library-save-confirm');
    expect(screen.getByTestId('library-save-modal')).toHaveTextContent('daily.sql is already here at v2');
    expect(createWorkspaceDoc).not.toHaveBeenCalled();
    await click('library-save-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');
});

it('does not offer to save again what was saved and could not be read back', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([]));
    mock(createWorkspaceDoc).mockResolvedValue(bad('unread'));
    await show([SQL_TAB]);
    await click('library-save-tab');
    await click('library-save-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('library-save-modal')).toBeNull();
});

it("asks nothing of the server for an account that is not SYS's", async () => {
    mock(isCurUserEqualAdmin).mockReturnValue(false);
    await show();
    expect(screen.getByText('Only the SYS account can use My workspace for now')).toBeInTheDocument();
    expect(screen.queryByTestId('library-save-tab')).not.toBeInTheDocument();
    expect(screen.queryByTestId('library-search')).not.toBeInTheDocument();
    expect(listWorkspaceDocs).not.toHaveBeenCalled();
});
