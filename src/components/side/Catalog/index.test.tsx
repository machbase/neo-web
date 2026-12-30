import i18n from '@/i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import * as catalog from '@/api/repository/catalog';
import * as stages from '@/api/repository/stages';
import { gCatalogTarget, type CatalogTarget } from '@/recoil/catalog';
import { CatalogSide } from './index';

jest.mock('@/features/tabs/runtime', () => ({ useManagementTabs: () => ({ open: jest.fn() }), useActiveTabKind: () => 'catalog' }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys', isCurUserEqualAdmin: () => true }));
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
/** The rows on screen in order: a section by its name, the others under their depth (a folded one ends in +). */
const rows = () =>
    Array.from(screen.getByTestId('catalog-side').querySelectorAll<HTMLElement>('[data-side-row]')).map((aRow) => {
        const sName = aRow.querySelector('[data-side-name]')?.textContent ?? aRow.textContent;
        return `${'  '.repeat(Number(aRow.dataset.depth ?? 0))}${sName}${aRow.getAttribute('aria-expanded') === 'false' ? ' +' : ''}`;
    });
const row = (aId: string) => screen.getByTestId(`catalog-${aId}`);
const press = (aId: string) => fireEvent.click(row(aId));
const count = (aId: string) => row(aId).lastElementChild!.previousElementSibling!.textContent;
const look = (aText: string) => fireEvent.change(screen.getByTestId('catalog-search'), { target: { value: aText } });
const openMenu = () => {
    fireEvent.click(screen.getByTestId('catalog-type-filter'));
    return within(screen.getByTestId('db-explorer-type-menu'));
};

const START = ['Databases', 'MACHBASEDB', '  SYS', '    VIB', '    ORDERS', '  KEV +', 'FACTORY', '  SYS', '    PUMP', 'Stages', 'PLC', '  2026/motor.csv'];
/** START with a folded row, which takes the rows under it away. */
const folded = (aAt: number, aUnder: number) => [...START.slice(0, aAt), `${START[aAt]} +`, ...START.slice(aAt + aUnder + 1)];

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
        data: { files: [{ stage: 'SYS.PLC', path: '2026/motor.csv', size: 2048, modified: Date.UTC(2026, 10, 3), format: 'CSV' }], isCut: false },
    });
});

it('is a tree of databases and stages, with other accounts folded, and keeps its folds when the list comes back', async () => {
    const { reopen, unmount } = await show();
    expect(rows()).toEqual(START);
    expect(count('db-MACHBASEDB')).toBe('3');
    expect(count('stage-SYS.PLC')).toBe('1 file');
    press('user-MACHBASEDB.KEV');
    expect(rows()).toContain('    LAB');
    press('user-MACHBASEDB.KEV');
    press('user-MACHBASEDB.SYS');
    expect(rows()).toEqual(folded(2, 2));
    await reopen();
    expect(rows()).toEqual(folded(2, 2));
    // the page loaded again
    unmount();
    await show();
    expect(rows()).toEqual(folded(2, 2));
    press('user-MACHBASEDB.SYS');
    press('stage-SYS.PLC');
    expect(rows()).toEqual(folded(10, 1));
    press('stage-SYS.PLC');
    press('db-MACHBASEDB');
    expect(rows()).toEqual(folded(1, 4));
    press('db-MACHBASEDB');
    fireEvent.click(screen.getByRole('button', { name: 'Databases' }));
    expect(rows()).toEqual(folded(0, 8));
});

it('opens only the branches with a match for a search or a filter, whose folds are its own, and counts them', async () => {
    await show();
    press('user-MACHBASEDB.SYS');
    look('lab');
    const LAB = ['Databases', 'MACHBASEDB', '  KEV', '    LAB'];
    expect(rows()).toEqual(LAB);
    expect(count('db-MACHBASEDB')).toBe('1/3');
    press('user-MACHBASEDB.KEV');
    expect(rows()).toEqual([...LAB.slice(0, 2), '  KEV +']);
    look('motor');
    expect(rows()).toEqual(['Stages', 'PLC', '  2026/motor.csv']);
    expect(count('stage-SYS.PLC')).toBe('1/1');
    // back at the first search, its fold is forgotten: a match would hide in it
    look('lab');
    expect(rows()).toEqual(LAB);
    look('');
    expect(rows()).toEqual(folded(2, 2));
    fireEvent.click(openMenu().getByTestId('type-tag'));
    expect(rows()).toEqual(['Databases', 'MACHBASEDB', '  SYS', '    ORDERS', '  KEV', '    LAB', 'Stages', 'PLC', '  2026/motor.csv']);
    expect(count('db-MACHBASEDB')).toBe('2/3');
});

it('finds tables by their database and account too', async () => {
    await show();
    look('factory');
    expect(rows()).toEqual(['Databases', 'FACTORY', '  SYS', '    PUMP']);
    look('kev');
    expect(rows()).toEqual(['Databases', 'MACHBASEDB', '  KEV', '    LAB']);
});

it('opens the branches over a table another screen asked for, once', async () => {
    const { reopen } = await show();
    press('db-MACHBASEDB');
    act(() => ask({ database: 'MACHBASEDB', user: 'KEV', table: 'LAB' }));
    expect(rows()).toContain('    LAB');
    // folded over the one that is open, it stays so
    press('user-MACHBASEDB.KEV');
    await reopen();
    expect(rows()).toEqual(START);
});

it('opens the branches over a row picked in a search, also of the one that is open already', async () => {
    await show();
    press('user-MACHBASEDB.SYS');
    press('stage-SYS.PLC');
    look('vib');
    press('item-VIB');
    look('motor');
    press('file-SYS.PLC/2026/motor.csv');
    look('');
    expect(rows()).toEqual(START);
});

it('keeps the tree in its order when types are left out, and Reset brings all of it back', async () => {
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
    expect(rows()).toEqual([]);
    fireEvent.click(sMenu.getByTestId('type-transaction'));
    expect(rows()).toEqual(['Databases', 'MACHBASEDB', '  SYS', '    ORDERS', '  KEV', '    LAB']);
    fireEvent.click(sMenu.getByText('Reset'));
    expect(rows()).toEqual(START);
    expect(screen.getByTestId('catalog-type-filter')).not.toHaveClass('on');
});

it('has the order of the Database tree: SYS first, then by type, then by name, in the filter too', async () => {
    (catalog.listCatalogTables as jest.Mock).mockResolvedValue([
        table('MACHBASEDB.KEV.AA', 'TAG', 1),
        table('MACHBASEDB.SYS.A_VIEW', 'VIEW', 2),
        table('MACHBASEDB.SYS.A_LOOKUP', 'LOOKUP', 3),
        table('MACHBASEDB.SYS.B_KV', 'KV', 4),
        table('MACHBASEDB.SYS.C_TX', 'TRANSACTION', 5),
        table('MACHBASEDB.SYS.D_LOG', 'LOG', 6),
        table('MACHBASEDB.SYS.Z_TAG', 'TAG', 7),
        table('MACHBASEDB.SYS.ZA_TAG', 'TAG', 8),
        table('MACHBASEDB.SYS.E_VOLATILE', 'VOLATILE', 9),
    ]);
    await show();
    // the server sorts names by their bytes: _ after the letters
    expect(rows().slice(2, 12)).toEqual(['  SYS', ...['ZA_TAG', 'Z_TAG', 'D_LOG', 'C_TX', 'E_VOLATILE', 'A_LOOKUP', 'B_KV', 'A_VIEW'].map((aName) => `    ${aName}`), '  KEV +']);
    expect(openMenu().getAllByTestId(/^type-/).map(({ dataset }) => dataset.testid)).toEqual(
        ['tag', 'log', 'transaction', 'volatile', 'lookup', 'keyValue', 'view', 'stage file'].map((aType) => `type-${aType}`),
    );
});

it('has a table on one line with its rows, its type and last value in the tooltip, and nothing to unfold', async () => {
    (catalog.readBaseAxes as jest.Mock).mockResolvedValue(new Map([['-1:1', { kind: 'distance', column: 'POS' }]]));
    (catalog.readExtent as jest.Mock).mockResolvedValue({ rows: 12345, range: [0, 40] });
    window.IntersectionObserver = class {
        constructor(private readonly see: (aEntries: { isIntersecting: boolean }[]) => void) {}
        observe() {
            this.see([{ isIntersecting: true }]);
        }
        disconnect() {}
    } as unknown as typeof IntersectionObserver;
    await show();
    const sTable = row('item-VIB');
    expect(sTable).toHaveTextContent(/^VIB12\.3K$/);
    expect(sTable).not.toHaveAttribute('aria-expanded');
    expect(sTable.dataset.tooltipContent).toMatch(/^MACHBASEDB\.SYS\.VIB\nTAG table · 12,345 rows · .*40/);
    expect(row('file-SYS.PLC/2026/motor.csv')).toHaveTextContent(/^2026\/motor\.csv2\.0 KB · Nov 3/);
});

it('says under a stage why its files are not all there', async () => {
    (stages.listStages as jest.Mock).mockResolvedValue({ ok: true, data: ['SYS.PLC', 'SYS.GONE', 'SYS.NONE', 'SYS.DOCS'].map((stage) => ({ stage, canRead: true, canWrite: true })) });
    const sRead = { files: [{ stage: 'SYS.PLC', path: 'a.csv', size: 1, modified: 0, format: 'CSV' }], isCut: true };
    const sDocs = [{ stage: 'SYS.DOCS', path: 'notes.xlsx', size: 1, modified: 0 }];
    (stages.listStageEntries as jest.Mock).mockImplementation(async (aStage: string) =>
        aStage === 'SYS.GONE' ? { ok: false, cause: 'failed', reason: 'no such folder' } : { ok: true, data: aStage === 'SYS.PLC' ? sRead : { files: aStage === 'SYS.DOCS' ? sDocs : [], isCut: false } },
    );
    await show();
    expect(count('stage-SYS.PLC')).toMatch(/^1\+ file/);
    expect(row('file-SYS.PLC/a.csv').nextElementSibling).toHaveTextContent('Only the first 500 files are listed.');
    expect(row('stage-SYS.GONE').nextElementSibling).toHaveTextContent('Could not list the files of GONE.');
    expect(row('stage-SYS.GONE').nextElementSibling).toHaveAttribute('title', expect.stringContaining('no such folder'));
    expect(row('stage-SYS.NONE').nextElementSibling).toHaveTextContent(/No files/i);
    // files there are, but none for this screen
    expect(count('stage-SYS.DOCS')).toBe('0 files');
    expect(row('stage-SYS.DOCS').nextElementSibling).toHaveTextContent('No files that can be opened here');
    look('notes');
    expect(screen.queryByTestId('catalog-stage-SYS.DOCS')).toBeNull();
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
