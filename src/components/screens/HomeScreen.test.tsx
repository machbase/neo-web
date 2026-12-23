import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Toaster } from 'react-hot-toast';
import { useRecoilState, useRecoilValue, type SetterOrUpdater } from 'recoil';
import { getWorkspaceDoc, MISSING } from '@/api/repository/workspaceDocs';
import { getSharedDoc } from '@/api/repository/workspaceShares';
import type { GBoardListType } from '@/features/tabs/runtime';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gImportFiles } from '@/recoil/importFiles';
import { gLibrary, type LibraryState } from '@/recoil/library';
import { HomeScreen } from './HomeScreen';

jest.mock('./home/ServerActivity', () => ({ ServerActivity: () => <div data-testid="home-activity" /> }));
jest.mock('./home/useMetricsAccess', () => ({ useMetricsAccess: () => ({ access: 'no', askAgain: jest.fn() }) }));
const mockIsAdmin = jest.fn(() => true);
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys', isCurUserEqualAdmin: () => mockIsAdmin() }));
jest.mock('@/api/repository/workspaceDocs', () => ({ ...jest.requireActual('@/api/repository/workspaceDocs'), getWorkspaceDoc: jest.fn() }));
jest.mock('@/api/repository/workspaceShares', () => ({ ...jest.requireActual('@/api/repository/workspaceShares'), getSharedDoc: jest.fn() }));

let sLatest: { boards: GBoardListType[]; selectedTabId: string };
let sImportFiles: readonly File[];
let sLibrary: [LibraryState, SetterOrUpdater<LibraryState>];
const Observer = () => {
    sImportFiles = useRecoilValue(gImportFiles);
    sLibrary = useRecoilState(gLibrary);
    return <TabsStateObserver onChange={(aState) => (sLatest = aState)} />;
};
const setup = () =>
    render(
        <TabsTestRoot>
            <Observer />
            <HomeScreen />
            <Toaster />
        </TabsTestRoot>,
    );
const rows = (aList: string) => screen.queryAllByTestId(new RegExp(`^home-${aList}-`)).map((aRow) => aRow.querySelector('b')?.textContent);
const active = () => sLatest.boards.find(({ id }) => id === sLatest.selectedTabId);
const drop = (...aFiles: File[]) => fireEvent.drop(screen.getByTestId('screen-home'), { dataTransfer: { types: ['Files'], files: aFiles } });
const file = (aName: string, aText: string) => Object.assign(new File([aText], aName), { text: async () => aText });

beforeEach(() => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: true }) as never; // the toaster asks
    localStorage.clear();
    localStorage.setItem('recentFiles:SYS', JSON.stringify([2, 1].map((openedAt) => ({ name: `f${openedAt}.sql`, path: '/', openedAt }))));
});

it('stars a recent file, and takes the star away from Favorites', () => {
    setup();
    const sStar = () => screen.getByRole('button', { name: 'Favorite: f1.sql' });
    fireEvent.click(sStar());
    expect(sStar()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Favorites' }));
    expect(rows('favorite')).toEqual(['f1.sql']);
    fireEvent.click(sStar());
    expect(rows('favorite')).toEqual([]);
    expect(screen.getByRole('tab', { name: 'Favorites' })).toHaveFocus();
});

it('says where a file is and when it was opened, and only where once it is not a recent one', () => {
    setup();
    expect(screen.getByTestId(/^home-recent-.*f2/).querySelector('em')?.textContent).toMatch(/^\/ · \S/);
    fireEvent.click(screen.getByRole('button', { name: 'Favorite: f1.sql' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove f1.sql from recent files' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Favorites' }));
    expect(screen.getByTestId(/^home-favorite-.*f1/).querySelector('em')?.textContent).toBe('/');
});

it('takes a file off the recent files, and puts it back', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Remove f2.sql from recent files' }));
    expect(rows('recent')).toEqual(['f1.sql']);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rows('recent')).toEqual(['f2.sql', 'f1.sql']);
});

describe('a document of My workspace', () => {
    const view = { id: 'd1', name: 'weekly.sql', kind: 'sql', version: 3, updated: 9, content: 'SELECT 3', changes: [] };
    beforeEach(() => {
        mockIsAdmin.mockReturnValue(true);
        localStorage.setItem('recentDocuments:SYS', JSON.stringify([{ name: 'daily.sql', path: 'workspace:d1', openedAt: 3 }]));
        localStorage.setItem('favoriteFiles:SYS', JSON.stringify([{ name: 'daily.sql', path: 'workspace:d1' }]));
    });

    it('is among the recent files, and opens at its latest version in its editor, by the name it has now', async () => {
        jest.mocked(getWorkspaceDoc).mockResolvedValue({ ok: true, data: view });
        setup();
        expect(rows('recent')).toEqual(['daily.sql', 'f2.sql', 'f1.sql']);
        expect(screen.getByTestId(/^home-recent-.*d1/).querySelector('em')?.textContent).toMatch(/^My workspace · \S/);
        fireEvent.click(screen.getByTestId(/^home-recent-.*d1/));
        await waitFor(() => expect(active()).toMatchObject({ name: 'weekly.sql', code: 'SELECT 3', path: '', templateKey: 'workspace:d1@3' }));
        expect(rows('recent')).toEqual(['weekly.sql', 'f2.sql', 'f1.sql']);
        fireEvent.click(screen.getByRole('tab', { name: 'Favorites' }));
        expect(rows('favorite')).toEqual(['weekly.sql']);
    });

    it('goes from the recent files when it has been deleted, and stays when it could not be read', async () => {
        jest.mocked(getWorkspaceDoc).mockResolvedValueOnce({ ok: false, cause: 'failed', reason: 'busy' }).mockResolvedValueOnce(MISSING);
        setup();
        const open = () => fireEvent.click(screen.getByTestId(/^home-recent-.*d1/));
        open();
        expect(await screen.findByText('Could not open daily.sql: busy')).toBeInTheDocument();
        expect(rows('recent')).toContain('daily.sql');
        open();
        expect(await screen.findByText('daily.sql was removed from Recent files. It has been deleted.')).toBeInTheDocument();
        expect(rows('recent')).toEqual(['f2.sql', 'f1.sql']);
    });

    it('is put in a list read before it was made: that list would tell it was deleted', async () => {
        jest.mocked(getWorkspaceDoc).mockResolvedValue({ ok: true, data: view });
        setup();
        act(() => sLibrary[1]((aState) => ({ ...aState, docs: [{ id: 'd0', name: 'a.sql', kind: 'sql', version: 1, updated: 1 }], loadedAt: 1 })));
        fireEvent.click(screen.getByTestId(/^home-recent-.*d1/));
        await waitFor(() => expect(sLibrary[0].docs.map(({ id, name }) => [id, name])).toEqual([['d1', 'weekly.sql'], ['d0', 'a.sql']]));
    });

    it('opens behind what was opened after it, and gives the focus to the list when it is gone', async () => {
        let answer!: (aResult: unknown) => void;
        jest.mocked(getWorkspaceDoc).mockImplementationOnce(() => new Promise((aResolve) => (answer = aResolve as never))).mockResolvedValueOnce(MISSING);
        setup();
        const sRow = screen.getByTestId(/^home-recent-.*d1/);
        fireEvent.click(sRow);
        fireEvent.click(screen.getByRole('button', { name: 'New SQL' }));
        const sNow = active()!.id;
        await act(async () => answer({ ok: true, data: view }));
        expect(sLatest.boards.some(({ name }) => name === 'weekly.sql')).toBe(true);
        expect(active()!.id).toBe(sNow);

        const sPressed = screen.getByTestId(/^home-recent-.*d1/).querySelector('button') ?? screen.getByTestId(/^home-recent-.*d1/);
        sPressed.focus();
        fireEvent.click(sPressed);
        await waitFor(() => expect(rows('recent')).not.toContain('weekly.sql'));
        await waitFor(() => expect(screen.getByRole('tab', { name: 'Recent files' })).toHaveFocus());
    });

    it('opens in My workspace for an account it is shared with, as long as it is', async () => {
        mockIsAdmin.mockReturnValue(false);
        jest.mocked(getSharedDoc).mockResolvedValueOnce(MISSING).mockResolvedValueOnce({ ok: true, data: view });
        setup();
        fireEvent.click(screen.getByTestId(/^home-recent-.*d1/));
        expect(await screen.findByText('daily.sql was removed from Recent files. It has been deleted, or is no longer shared with you.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: 'Favorites' }));
        fireEvent.click(screen.getByTestId(/^home-favorite-.*d1/));
        await waitFor(() => expect(active()?.type).toBe('library'));
    });
});

it('shows what Home settings say, now and the next time', () => {
    const { unmount } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Home settings' }));
    fireEvent.click(screen.getByTestId('home-settings-examples'));
    fireEvent.click(screen.getByTestId('home-settings-activity'));
    expect(screen.getByTestId('home-activity')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('home-settings-save'));
    expect(screen.queryByTestId('home-activity')).toBeNull();
    unmount();
    setup();
    expect(screen.queryByTestId('home-activity')).toBeNull();
    expect(screen.getByTestId('home-tool-sql')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Examples' })).toHaveAttribute('aria-selected', 'true');
});

it('hands a dropped data file to Import data, and opens another in its editor', async () => {
    setup();
    fireEvent.dragEnter(screen.getByTestId('screen-home'), { dataTransfer: { types: ['text/plain'] } });
    expect(screen.queryByTestId('home-drop-overlay')).toBeNull();
    fireEvent.dragEnter(screen.getByTestId('screen-home'), { dataTransfer: { types: ['Files'] } });
    expect(screen.getByTestId('home-drop-overlay')).toBeInTheDocument();
    drop(file('motor.csv', 'a,b'));
    expect(screen.queryByTestId('home-drop-overlay')).toBeNull();
    expect(sImportFiles.map(({ name }) => name)).toEqual(['motor.csv']);
    expect(active()?.type).toBe('import');

    await act(async () => void drop(file('Trend.SQL', 'SELECT 1;')));
    await waitFor(() => expect(active()).toMatchObject({ type: 'sql', name: 'Trend.SQL', code: 'SELECT 1;' }));
    drop(file('setup.exe', ''));
    expect(screen.getByText(/^One file cannot be opened here/)).toBeInTheDocument();
});
