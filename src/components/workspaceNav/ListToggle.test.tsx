import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Screen } from '@/design-system/components';
import { SidePanel } from '@/components/side';
import { useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { gLicense, gSelectedExtension } from '@/recoil/recoil';
import { WithList } from './ListToggle';
import type { PanelId } from './menu';
import { chooseFromList } from './useNavActions';
import WorkspaceNav from './WorkspaceNav';

jest.mock('@/context/WebSocketContext', () => ({ useWebSocket: () => ({ disconnectWebSocket: jest.fn() }) }));
jest.mock('@/api/repository/login', () => ({ logOut: jest.fn() }));
jest.mock('../modal/LicenseModal', () => ({ LicenseModal: () => null }));
jest.mock('../modal/StatzTableModal', () => ({ StatzTableModal: () => null }));
jest.mock('../password', () => ({ PasswordModal: () => null }));
for (const aSide of [
    'AppStore',
    'Bridge',
    'Catalog',
    'DBExplorer/DBExplorer',
    'FileExplorer',
    'Library',
    'Reference',
    'SecurityKey',
    'Stages',
    'Timer',
    'Shell',
])
    jest.doMock(
        `../side/${aSide}`,
        () => new Proxy({ __esModule: true }, { get: (aTarget, aName) => (aName in aTarget ? true : () => null), has: () => true }),
    );

const SCREENS: [string, PanelId][] = [
    ['library', 'LIBRARY'],
    ['catalog', 'CATALOG'],
];
let sTabs: { boards: { id: string; type: string }[]; selectedTabId: string };
let sCommands: ReturnType<typeof useTabRuntimeCommands>;
let setLicense: (aLicense: any) => void;

/** Home, as far as a list is concerned: the menu, the side bar and the current screen's title. */
const Home = () => {
    const [sIsOpen, setIsOpen] = useState(false);
    const [sKind, setKind] = useState('');
    const sPanel = useRecoilValue(gSelectedExtension);
    sCommands = useTabRuntimeCommands();
    setLicense = useSetRecoilState(gLicense);
    const hide = () => {
        sCommands.selectSidePanel('');
        setIsOpen(false);
    };
    return (
        <>
            <WorkspaceNav
                pLoginChecked
                pMini={false}
                pSetMini={() => {}}
                pOpenSideBar={() => setIsOpen(true)}
                pCloseSideBar={() => setIsOpen(false)}
                pIsSidebar={sIsOpen}
                pSetEula={() => {}}
                pTabList={[]}
            />
            {sPanel === 'CATALOG' ? <input data-list-search="" aria-label="Search" /> : null}
            <SidePanel pGetInfo={undefined} pSavedPath={undefined} pSelectedExtension={sPanel} pOnClose={hide} />
            {SCREENS.map(([aKind, aPanel]) =>
                aKind === sKind ? (
                    <WithList key={aKind} panel={aPanel}>
                        <Screen.Header title={aKind} />
                    </WithList>
                ) : null,
            )}
            <TabsStateObserver
                onChange={(aState) => {
                    sTabs = aState as typeof sTabs;
                    const sNow = aState.boards.find(({ id }) => id === aState.selectedTabId)?.type ?? '';
                    if (sNow !== sKind) setTimeout(() => act(() => setKind(sNow)));
                }}
            />
        </>
    );
};

const show = async () => {
    render(
        <MemoryRouter>
            <TabsTestRoot>
                <Home />
            </TabsTestRoot>
        </MemoryRouter>,
    );
    await settle();
};
const settle = () => act(async () => void (await new Promise((aDone) => setTimeout(aDone, 5))));
const click = async (aElement: HTMLElement) => {
    fireEvent.click(aElement);
    await settle();
};
const menu = (aName: string) => within(screen.getByTestId('workspace-nav')).getByRole('button', { name: aName });
const pickTab = async (aType: string) => {
    act(() => sCommands.selectTab(sTabs.boards.find(({ type }) => type === aType)!.id));
    await settle();
};
const shown = () => (screen.queryByTestId('hide-list') ? 'shown' : screen.queryByTestId('show-list') ? 'hidden' : '');

afterEach(() => localStorage.clear());

it("hides a screen's list and shows it again, the focus going to the button that undoes it", async () => {
    await show();
    await click(menu('My workspace'));
    // one of the two, and no Close beside it
    expect(shown()).toBe('shown');
    expect(screen.queryByTestId('show-list')).toBeNull();
    expect(screen.queryByTestId('side-panel-close')).toBeNull();
    await click(screen.getByRole('button', { name: 'Hide list' }));
    expect(shown()).toBe('hidden');
    expect(screen.getByRole('button', { name: 'Show list' })).toHaveFocus();
    await click(screen.getByRole('button', { name: 'Show list' }));
    expect(shown()).toBe('shown');
    expect(screen.getByRole('button', { name: 'Hide list' })).toHaveFocus();
});

it('keeps each list as it was left on its screen, until the menu opens it', async () => {
    await show();
    await click(menu('Data explorer'));
    await click(menu('My workspace'));
    await click(screen.getByTestId('hide-list'));
    await pickTab('catalog');
    expect(shown()).toBe('shown');
    await pickTab('library');
    expect(shown()).toBe('hidden');
    // the menu's item always opens it, and that is kept too
    await pickTab('catalog');
    await click(menu('My workspace'));
    expect(shown()).toBe('shown');
    await pickTab('catalog');
    await pickTab('library');
    expect(shown()).toBe('shown');
});

it('offers the list while another panel stands in its place', async () => {
    await show();
    await click(menu('My workspace'));
    await click(screen.getByTestId('gnb-item-TIMER'));
    expect(screen.getByTestId('side-panel-close')).toBeInTheDocument();
    await click(screen.getByTestId('show-list'));
    expect(shown()).toBe('shown');
});

it('puts the focus in the search field of the list to choose from, open already or not', async () => {
    await show();
    await click(menu('Data explorer'));
    const choose = async () => {
        act(() => chooseFromList('CATALOG'));
        await act(async () => void (await new Promise(requestAnimationFrame)));
    };
    await choose();
    expect(screen.getByLabelText('Search')).toHaveFocus();
    await click(screen.getByTestId('hide-list'));
    expect(screen.queryByLabelText('Search')).toBeNull();
    await choose();
    expect(shown()).toBe('shown');
    expect(screen.getByLabelText('Search')).toHaveFocus();
    // the license is asked first: the focus is its dialog's
    screen.getByTestId('hide-list').focus();
    act(() => setLicense({ eulaRequired: true }));
    await choose();
    expect(screen.getByLabelText('Search')).not.toHaveFocus();
});
