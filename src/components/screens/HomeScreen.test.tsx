import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Toaster } from 'react-hot-toast';
import { useRecoilValue } from 'recoil';
import type { GBoardListType } from '@/features/tabs/runtime';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gImportFiles } from '@/recoil/importFiles';
import { HomeScreen } from './HomeScreen';

jest.mock('./home/ServerActivity', () => ({ ServerActivity: () => <div data-testid="home-activity" /> }));
jest.mock('@/components/newBoard/widgetAccess', () => ({ useStatzAccess: () => 'no' }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));

let sLatest: { boards: GBoardListType[]; selectedTabId: string };
let sImportFiles: readonly File[];
const Observer = () => {
    sImportFiles = useRecoilValue(gImportFiles);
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
