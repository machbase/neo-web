import i18n from '@/i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import * as catalog from '@/api/repository/catalog';
import * as stages from '@/api/repository/stages';
import { gCatalogTarget, type CatalogTarget } from '@/recoil/catalog';
import { CatalogSide } from './index';

jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: jest.fn() }), useActiveTabKind: () => 'catalog' }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn(), listStageEntries: jest.fn() }));
jest.mock('@/api/repository/catalog', () => ({
    ...jest.requireActual('@/api/repository/catalog'),
    listCatalogTables: jest.fn(),
    readBaseAxes: jest.fn(),
    readExtent: jest.fn(),
    findCatalogColumns: jest.fn(),
}));

const table = (path: string, kind: catalog.CatalogTable['kind'], id: number): catalog.CatalogTable => {
    const [database, user, name] = path.split('.');
    return { database, databaseId: database === 'MACHBASEDB' ? '-1' : '3', user, name, id: String(id), kind, readable: true };
};
const TABLES = [
    table('MACHBASEDB.SYS.VIB', 'TAG', 1),
    table('MACHBASEDB.KEV.LAB', 'TRANSACTION', 2),
    table('MACHBASEDB.SYS.ORDERS', 'TRANSACTION', 3),
    table('FACTORY.SYS.PUMP', 'TAG', 4),
];

let ask: (aTarget: CatalogTarget) => void;
const Ask = () => {
    ask = useSetRecoilState(gCatalogTarget);
    return null;
};
const settle = () => act(async () => void (await new Promise((aDone) => setTimeout(aDone, 5))));
/** The panel, and a way to take it away and bring it back as another tab does. */
const show = async () => {
    const view = (aIsOpen: boolean) => (
        <RecoilRoot>
            <Ask />
            {aIsOpen ? <CatalogSide /> : null}
        </RecoilRoot>
    );
    const { rerender, unmount } = render(view(true));
    await settle();
    const reopen = async () => {
        rerender(view(false));
        rerender(view(true));
        await settle();
    };
    return { reopen, unmount };
};
/** Every group's name and the rows under it, in order. */
const groups = () =>
    screen
        .queryAllByRole('group')
        .map((aGroup) => [
            within(aGroup).getAllByRole('button')[0].textContent,
            ...Array.from(aGroup.querySelectorAll<HTMLElement>('[data-testid^="catalog-item-"], [data-testid^="catalog-file-"]')).map(({ dataset }) =>
                dataset.testid!.replace(/^catalog-(item|file)-/, ''),
            ),
        ]);
const head = (aName: string) => screen.getByRole('button', { name: aName });
const look = (aText: string) => fireEvent.change(screen.getByTestId('catalog-search'), { target: { value: aText } });
const openMenu = () => {
    fireEvent.click(screen.getByTestId('catalog-type-filter'));
    return within(screen.getByTestId('db-explorer-type-menu'));
};

const SYS = ['Tables · MACHBASEDB.SYS', 'VIB', 'ORDERS'];
const KEV = ['Tables · MACHBASEDB.KEV', 'LAB'];
const FACTORY = ['Tables · FACTORY.SYS', 'PUMP'];
const FILES = ['Stage files', 'SYS.PLC/2026/motor.csv'];

beforeEach(async () => {
    await i18n.changeLanguage('en');
    localStorage.clear();
    window.IntersectionObserver = class {
        observe() {}
        disconnect() {}
    } as unknown as typeof IntersectionObserver;
    (catalog.listCatalogTables as jest.Mock).mockResolvedValue(TABLES);
    (catalog.readBaseAxes as jest.Mock).mockResolvedValue(new Map());
    (catalog.findCatalogColumns as jest.Mock).mockResolvedValue(new Set());
    (stages.listStages as jest.Mock).mockResolvedValue({ ok: true, data: [{ stage: 'SYS.PLC', canRead: true, canWrite: true }] });
    (stages.listStageEntries as jest.Mock).mockResolvedValue({
        ok: true,
        data: { files: [{ stage: 'SYS.PLC', path: '2026/motor.csv', size: 2048, modified: Date.UTC(2026, 11, 22), format: 'CSV' }], isCut: false },
    });
});

it('folds a group by its name, and keeps it folded when the list comes back', async () => {
    const { reopen, unmount } = await show();
    expect(groups()).toEqual([SYS, KEV, FACTORY, FILES]);
    fireEvent.click(head(SYS[0]));
    fireEvent.click(head(FILES[0]));
    expect(head(SYS[0])).toHaveAttribute('aria-expanded', 'false');
    const sFolded = [[SYS[0]], KEV, FACTORY, [FILES[0]]];
    expect(groups()).toEqual(sFolded);
    await reopen();
    expect(groups()).toEqual(sFolded);
    // the page loaded again
    unmount();
    await show();
    expect(groups()).toEqual(sFolded);
    fireEvent.click(head(SYS[0]));
    expect(groups()).toEqual([SYS, KEV, FACTORY, [FILES[0]]]);
});

it('opens every group for a search or a filter, whose folds are its own', async () => {
    await show();
    fireEvent.click(head(SYS[0]));
    look('vib');
    expect(groups()).toEqual([[SYS[0], 'VIB']]);
    fireEvent.click(head(SYS[0]));
    expect(groups()).toEqual([[SYS[0]]]);
    look('orders');
    expect(groups()).toEqual([[SYS[0], 'ORDERS']]);
    // back at the first search, its fold is forgotten: a match would hide in it
    look('vib');
    expect(groups()).toEqual([[SYS[0], 'VIB']]);
    look('');
    expect(groups()).toEqual([[SYS[0]], KEV, FACTORY, FILES]);
    fireEvent.click(openMenu().getByTestId('type-tag'));
    expect(groups()).toEqual([[SYS[0], 'ORDERS'], KEV, FILES]);
});

it('opens the group of a table another screen asked for, once', async () => {
    const { reopen } = await show();
    fireEvent.click(head(FACTORY[0]));
    act(() => ask({ database: 'FACTORY', user: 'SYS', table: 'PUMP' }));
    expect(groups()).toContainEqual(FACTORY);
    // folded over the one that is open, it stays so
    fireEvent.click(head(FACTORY[0]));
    await reopen();
    expect(groups()).toContainEqual([FACTORY[0]]);
});

it('opens the group of a row picked in a search, also of the one that is open already', async () => {
    await show();
    fireEvent.click(head(SYS[0]));
    look('vib');
    fireEvent.click(screen.getByTestId('catalog-item-VIB'));
    look('');
    expect(groups()).toContainEqual(SYS);
});

it('keeps the groups in their order when types are left out, and Reset brings all of them back', async () => {
    await show();
    const sMenu = openMenu();
    expect(sMenu.getByText('Reset')).toBeDisabled();
    // the files are not a table type: their name is a word of the screen's, their icon not a table's
    const sFiles = sMenu.getByTestId('type-stage file');
    expect(sFiles).toHaveTextContent('Stage files1');
    expect(sFiles.querySelector('.db-explorer-type-icon')!.innerHTML).not.toBe(
        sMenu.getByTestId('type-transaction').querySelector('.db-explorer-type-icon')!.innerHTML,
    );
    fireEvent.click(sMenu.getByText('None'));
    expect(groups()).toEqual([]);
    fireEvent.click(sMenu.getByTestId('type-transaction'));
    expect(groups()).toEqual([[SYS[0], 'ORDERS'], KEV]);
    fireEvent.click(sMenu.getByText('Reset'));
    expect(groups()).toEqual([SYS, KEV, FACTORY, FILES]);
    expect(screen.getByTestId('catalog-type-filter')).not.toHaveClass('on');
});

it('marks a name apart from what shares its line, and tells the whole of what is under a file', async () => {
    await show();
    expect(screen.getByTestId('catalog-item-VIB').querySelector('[data-side-label]')).toHaveTextContent(/^VIB$/);
    const sFile = screen.getByTestId('catalog-file-SYS.PLC/2026/motor.csv');
    expect(sFile.querySelector('[data-side-label]')).toHaveTextContent(/^2026\/motor\.csv$/);
    expect(within(sFile).getByText(/^PLC · 2\.0 KB · /)).toHaveAttribute('title', expect.stringMatching(/^PLC · 2\.0 KB · Dec 22/));
});

it('clears the search by its button, the focus staying in the field', async () => {
    await show();
    expect(screen.queryByTestId('catalog-search-clear')).toBeNull();
    look('vib');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByTestId('catalog-search')).toHaveValue('');
    expect(screen.getByTestId('catalog-search')).toHaveFocus();
    expect(screen.queryByTestId('catalog-search-clear')).toBeNull();
});
