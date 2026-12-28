import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { Profiler, StrictMode, useState } from 'react';
import { RecoilRoot } from 'recoil';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useToasterStore } from 'react-hot-toast';
import { Dialog, usePanel, usePanelMenu, type ExtensionPanelMenuItem, type ExtensionPanelMenuPlacement } from '@machbase/neo-web';
import { usePanelModule } from '@/dashboardRuntime/usePanelModule';
import Panel from './Panel';
import { PanelMenuContext, PanelMenuStore } from '@/extensions/host/panelMenu';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';
import { ReadOnlyPanelMenu } from './PanelMenuItems';
import PublicPanel from '@/public-dashboard/components/panels/Panel';

jest.mock('@/dashboardRuntime/usePanelModule', () => ({ ...jest.requireActual('@/dashboardRuntime/usePanelModule'), usePanelModule: jest.fn() }));
jest.mock('@/components/dashboard/panelTypes/chartPipeline/PanelQueryController', () => () => null);
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));
const panels = ['A', 'B'].map(id => ({ id, type: 'Extension', childBoard: '', extension: { installName: 'note', typeId: 'note', settings: { value: 1 } } }));
const board = { ...createNewBoardTab('board'), type: 'dashboard', dashboard: { panels } };
const placements: ExtensionPanelMenuPlacement[] = ['top', { before: 'setting' }, { after: 'setting' }, { before: 'child-board' }, { after: 'child-board' },
    { before: 'duplicate' }, { after: 'duplicate' }, { before: 'delete' }, { after: 'delete' }, 'bottom'];
const all = ['main', 'standalone', 'public'] as const;
const modeItems: ExtensionPanelMenuItem[] = all.map(surface => ({ id: surface, label: surface, surfaces: [surface], onSelect: jest.fn() }));
function install(View: () => JSX.Element | null) {
    jest.mocked(usePanelModule).mockReturnValue({ state: { status: 'loaded', definition: { View }, url: '/test.mjs' }, ownerKey: 'test' } as ReturnType<typeof usePanelModule>);
}

test.each(all)('%s renders a menu icon with the live context of its own panel', surface => {
    function Icon() {
        const context = usePanel();
        return <span data-testid="panel-icon">{context.surface}/{context.panel.id}/{context.panel.title}</span>;
    }
    install(function View() {
        usePanelMenu([{ id: 'inspect', label: 'Inspect', icon: <Icon />, onSelect: jest.fn(), surfaces: all }]);
        return <span>Still visible</span>;
    });
    const tree = (title: string) => {
        const props = { pPanelInfo: { ...panels[1], title }, pBoardInfo: board };
        return surface === 'main' ? <TabsTestRoot initialBoards={[board]}><Panel {...props} /></TabsTestRoot>
            : <RecoilRoot>{surface === 'public' ? <PublicPanel {...props} /> : <Panel {...props} pIsView />}</RecoilRoot>;
    };
    const view = render(tree('Before'));
    fireEvent.click(screen.getByTestId('menu-trigger'));
    expect(screen.getByTestId('panel-icon')).toHaveTextContent(surface + '/B/Before');
    view.rerender(tree('After'));
    expect(screen.getByTestId('panel-icon')).toHaveTextContent(surface + '/B/After');
    expect(screen.getByText('Still visible')).toBeVisible();
});

test.each(all)('%s preserves all anchor positions including missing ones, renders icons, filters per item and leaves settings intact', surface => {
    const original = JSON.stringify(panels);
    const entries: ExtensionPanelMenuItem[] = placements.map((placement, i) => ({
        id: String(i), label: String(i), icon: i === 0 ? <svg data-testid="ext-icon-0" /> : undefined,
        onSelect: jest.fn(), surfaces: all, placement, disabled: i === 2, checked: i === 3,
    }));
    install(function View() {
        usePanelMenu([...entries].reverse());
        usePanelMenu([...modeItems, { id: 'default', label: 'Default item', onSelect: jest.fn() }]);
        return null;
    });
    const tree = (childBoard: string) => {
        const props = { pPanelInfo: { ...panels[0], childBoard }, pBoardInfo: board };
        return surface === 'main' ? <TabsTestRoot initialBoards={[board]}><Panel {...props} /></TabsTestRoot>
            : <RecoilRoot>{surface === 'public' ? <PublicPanel {...props} /> : <Panel {...props} pIsView />}</RecoilRoot>;
    };
    const view = render(tree(''));
    const verify = (linked: boolean) => {
        fireEvent.click(screen.getByTestId('menu-trigger'));
        const menu = screen.getByTestId('dashboard-panel-menu');
        const order = ['0', '1', ...(surface === 'main' ? ['Setting'] : []), '2', '3', ...(linked ? ['Open linked board'] : []), '4', '5',
            ...(surface === 'main' ? ['Duplicate'] : []), '6', '7', surface, ...(surface === 'main' ? ['Default item', 'Delete'] : []), '8', '9'];
        const buttons = within(menu).getAllByRole('button');
        expect(buttons.map(button => button.textContent)).toEqual(order);
        expect(within(menu).getByTestId('ext-icon-0')).toBeInTheDocument();
        fireEvent.click(within(menu).getByText('2'));
        expect(entries[2].onSelect).not.toHaveBeenCalled();
        expect(within(menu).getByRole('button', { name: '3' })).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(within(menu).getByText('3'));
        expect(screen.queryByTestId('dashboard-panel-menu')).toBeNull();
    };
    verify(false);
    view.rerender(tree('linked.dsh'));
    verify(true);
    expect(JSON.stringify(panels)).toBe(original);
});

test.each(['standalone', 'public'] as const)('%s opens the exact saved filename including its first space', surface => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    try {
        const menu = (path: string) => <ReadOnlyPanelMenu surface={surface} childBoard={path} />;
        const view = render(menu(' 002.DSH'));
        fireEvent.click(screen.getByTestId('child-board'));
        expect(open.mock.calls[0][0]).toEqual(expect.stringMatching(/\/%20002\.DSH$/));
        view.rerender(menu('002.DSH'));
        fireEvent.click(screen.getByTestId('child-board'));
        expect(open.mock.calls[1][0]).toEqual(expect.stringMatching(/\/002\.DSH$/));
    } finally { open.mockRestore(); }
});

test.each(['standalone', 'public'] as const)('%s restores the old link-only or empty toolbar when the last matching slot leaves', surface => {
    function Slot() { usePanelMenu([{ id: 'x', label: 'X', onSelect: jest.fn(), surfaces: [surface] }]); return null; }
    install(function View() {
        const [show, setShow] = useState(true);
        usePanelMenu([{ id: 'private', label: 'Private', onSelect: jest.fn() }]);
        return <>{show && <Slot />}<button onClick={() => setShow(!show)}>Toggle</button></>;
    });
    const tree = (childBoard: string) => <RecoilRoot>{surface === 'public'
        ? <PublicPanel pPanelInfo={{ ...panels[0], childBoard }} pBoardInfo={board} />
        : <Panel pPanelInfo={{ ...panels[0], childBoard }} pBoardInfo={board} pIsView />}</RecoilRoot>;
    const view = render(tree('target.dsh'));
    expect(screen.getByTestId('menu-trigger')).toBeVisible();
    fireEvent.click(screen.getByText('Toggle'));
    expect(screen.queryByTestId('menu-trigger')).toBeNull();
    expect(screen.getByTestId('child-board')).toBeVisible();
    view.rerender(tree(''));
    expect(screen.queryByTestId('child-board')).toBeNull();
    expect(screen.queryByTestId('menu-trigger')).toBeNull();
});

test('inline arrays retain latest callbacks without waking headers, sibling panels or looping under StrictMode', () => {
    const selects = jest.fn();
    const renders = jest.fn();
    const updates = jest.fn();
    function Extra() {
        usePanelMenu([{ id: 'extra', label: 'Extra', onSelect: () => { throw Object.create(null); } }]);
        return null;
    }
    install(function View() {
        const id = usePanel().panel.id;
        const [count, setCount] = useState(0);
        const [checked, setChecked] = useState(false);
        renders(id);
        usePanelMenu([{ id: 'live', label: 'Live ' + id, onSelect: () => selects(id, count), checked, surfaces: ['main'], placement: { before: 'delete' } }]);
        usePanelMenu([{ id: 'next', label: 'Next', onSelect: () => {} }, { id: 'live', label: 'Duplicate ID', onSelect: () => {} }]);
        return <><button onClick={() => setCount(count + 1)}>Count {id}</button><button onClick={() => setChecked(!checked)}>Check {id}</button>{checked && <Extra />}</>;
    });
    const original = JSON.stringify(panels);
    const tree = render(<StrictMode><TabsTestRoot initialBoards={[board]}>{panels.map(panel => <Profiler key={panel.id} id={panel.id} onRender={updates}>
        <Panel pBoardInfo={board} pPanelInfo={panel} />
    </Profiler>)}</TabsTestRoot></StrictMode>);
    const [a, b] = screen.getAllByTestId('menu-trigger');
    const headerId = () => screen.getAllByTestId('custom-range-dot').map(el => el.id);
    const beforeHeaders = headerId();
    renders.mockClear();
    updates.mockClear();
    for (let i = 0; i < 8; i++) fireEvent.click(screen.getByText('Count A'));
    expect(headerId()).toEqual(beforeHeaders);
    fireEvent.click(a);
    expect(within(screen.getByTestId('dashboard-panel-menu')).getAllByRole('button').map(el => el.textContent)).toEqual(['Setting', 'Duplicate', 'Live A', 'Next', 'Delete']);
    fireEvent.click(screen.getByText('Live A'));
    expect(selects.mock.calls).toEqual([['A', 8]]);
    fireEvent.click(screen.getByText('Check A'));
    fireEvent.click(a);
    expect(screen.getByRole('button', { name: 'Live A' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByText('Extra'));
    expect(renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message)).toEqual(['The panel menu action failed.']);
    expect(screen.queryByTestId('dashboard-panel-menu')).toBeNull();
    expect(renders.mock.calls.flat()).not.toContain('B');
    expect(updates.mock.calls.map(([id]) => id)).not.toContain('B');
    fireEvent.click(b);
    expect(screen.queryByText('Extra')).toBeNull();
    expect(screen.getByRole('button', { name: 'Live B' })).toHaveAttribute('aria-pressed', 'false');
    tree.unmount();
    expect(JSON.stringify(panels)).toBe(original);
});

test.each(all)('%s returns focus to its persistent trigger after a menu action opens a dialog', async surface => {
    const opener = jest.fn();
    install(function View() {
        const [open, setOpen] = useState(false);
        usePanelMenu([{ id: 'inspect', label: 'Inspect', surfaces: all, onSelect: () => { opener(document.activeElement); setOpen(true); } }]);
        return <Dialog open={open} onClose={() => setOpen(false)} title="Details" />;
    });
    const props = { pPanelInfo: panels[0], pBoardInfo: board };
    render(surface === 'main' ? <TabsTestRoot initialBoards={[board]}><Panel {...props} /></TabsTestRoot>
            : <RecoilRoot>{surface === 'public' ? <PublicPanel {...props} /> : <Panel {...props} pIsView />}</RecoilRoot>);
    const trigger = screen.getByTestId('menu-trigger');
    // jsdom has no layout. A connected trigger is visible on this dashboard.
    jest.spyOn(trigger, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    fireEvent.click(trigger);
    const item = screen.getByRole('button', { name: 'Inspect' });
    item.focus();
    fireEvent.click(item);
    expect(item.isConnected).toBe(false);
    expect(opener).toHaveBeenCalledWith(trigger);
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
});

test.each(['standalone', 'public'] as const)('%s reads full snapshots only while the popup is open', surface => {
    const store = new PanelMenuStore(surface);
    const snapshot = jest.spyOn(store, 'snapshot');
    const renders = jest.fn(), select = jest.fn();
    function Register({ label, version }: { label: string; version: number }) {
        usePanelMenu([{ id: 'action', label, surfaces: [surface], onSelect: () => select(version) }]);
        return null;
    }
    const toolbar = <Profiler id="readonly-menu" onRender={renders}><ReadOnlyPanelMenu surface={surface} childBoard="" /></Profiler>;
    const tree = (label: string, version: number) => <PanelMenuContext.Provider value={store}>
        {toolbar}
        <ExtensionPanelProvider panel={{ id: 'p' }} board={{}} surface={surface} timeEnabled><Register label={label} version={version} /></ExtensionPanelProvider>
    </PanelMenuContext.Provider>;
    const view = render(tree('First', 1));
    const trigger = screen.getByTestId('menu-trigger');
    renders.mockClear();
    snapshot.mockClear();
    view.rerender(tree('Second', 2));
    view.rerender(tree('Third', 3));
    expect(renders).not.toHaveBeenCalled();
    expect(snapshot).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: 'Third' })).toBeVisible();
    view.rerender(tree('Fourth', 4));
    expect(screen.getByRole('button', { name: 'Fourth' })).toBeVisible();
    renders.mockClear();
    view.rerender(tree('Fourth', 5));
    expect(renders).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Fourth' }));
    expect(select).toHaveBeenCalledWith(5);
    snapshot.mockClear();
    view.rerender(tree('Fifth', 6));
    expect(snapshot).not.toHaveBeenCalled();
});

test.each(['standalone', 'public'] as const)('%s restores focus to a remounted readonly menu trigger after Escape', async surface => {
    install(function View() {
        const [open, setOpen] = useState(false);
        usePanelMenu(open ? [] : [{ id: 'inspect', label: 'Inspect', surfaces: [surface], onSelect: () => setOpen(true) }]);
        return <Dialog open={open} onClose={() => setOpen(false)} title="Details" />;
    });
    const props = { pPanelInfo: panels[0], pBoardInfo: board };
    render(<RecoilRoot>{surface === 'public' ? <PublicPanel {...props} /> : <Panel {...props} pIsView />}</RecoilRoot>);
    const getRects = jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    try {
        fireEvent.click(screen.getByTestId('menu-trigger'));
        fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
        expect(screen.getByRole('dialog', { name: 'Details' })).toBeVisible();
        expect(screen.queryByTestId('menu-trigger')).toBeNull();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
        const remountedTrigger = screen.getByTestId('menu-trigger');
        await waitFor(() => expect(remountedTrigger).toHaveFocus());
    } finally {
        getRects.mockRestore();
    }
});

jest.mock('mermaid', () => ({ initialize: jest.fn(), run: jest.fn() }));

test.each(all)('%s keeps the portal in the panel theme and excludes light charts', async surface => {
    install(function View() {
        usePanelMenu([{ id: 'inspect', label: 'Inspect', onSelect: jest.fn(), surfaces: all }]);
        return <span>Visible</span>;
    });
    for (const theme of ['dark', 'white']) {
        const props = { pPanelInfo: { ...panels[0], theme }, pBoardInfo: board };
        const view = render(surface === 'main' ? <TabsTestRoot initialBoards={[board]}><Panel {...props} /></TabsTestRoot>
            : <RecoilRoot>{surface === 'public' ? <PublicPanel {...props} /> : <Panel {...props} pIsView />}</RecoilRoot>);
        fireEvent.click(screen.getByTestId('menu-trigger'));
        const menu = await screen.findByTestId('dashboard-panel-menu');
        expect(menu.classList.contains('neo-dark-island')).toBe(theme === 'dark');
        view.unmount();
    }
});
