import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { usePanelMenu, type ExtensionPanelMenuItem } from '@machbase/neo-web';
import { ExtensionPanelProvider } from './ExtensionPanelProvider';
import { PanelMenuContext, PanelMenuStore, usePanelMenuEntries } from './panelMenu';

test('an open menu receives zero redraws for callback-only changes, even when its component also registers an inline slot', () => {
    const store = new PanelMenuStore('main');
    const headerRender = jest.fn();
    const select = jest.fn();
    function Header() {
        const entries = usePanelMenuEntries();
        headerRender();
        // A consumer registering its own inline slot exposes a feedback loop immediately.
        usePanelMenu([{ id: 'header', label: 'Header action', onSelect: () => {} }]);
        return <>{entries.map(item => <button key={item.id} onClick={item.select}>{item.label}</button>)}</>;
    }
    function View() {
        const [count, setCount] = useState(0);
        const [altIcon, setAltIcon] = useState(false);
        usePanelMenu([{
            id: 'value',
            label: 'Read value',
            icon: <svg width={14}><path d={altIcon ? 'M2 2' : 'M1 1'} /></svg>,
            onSelect: () => select(count),
            placement: { after: 'duplicate' },
            surfaces: ['public', 'main'],
            disabled: false,
            checked: false,
        }]);
        return <><button onClick={() => setCount(count + 1)}>Update callback</button><button onClick={() => setAltIcon(true)}>Swap icon</button></>;
    }
    render(<StrictMode><PanelMenuContext.Provider value={store}><ExtensionPanelProvider surface="main" panel={{ id: 'p' }} board={{}} timeEnabled>
        <Header /><View />
    </ExtensionPanelProvider></PanelMenuContext.Provider></StrictMode>);
    const before = store.snapshot();
    headerRender.mockClear();
    const button = screen.getByText('Read value');
    for (let i = 0; i < 10; i++) fireEvent.click(screen.getByText('Update callback'));
    expect(store.snapshot()).toBe(before);
    expect(headerRender).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(select).toHaveBeenCalledWith(10);
    fireEvent.click(screen.getByText('Swap icon'));
    expect(store.snapshot()).not.toBe(before);
    expect(headerRender).toHaveBeenCalled();
});

test('malformed inputs, duplicate IDs within/across hooks, and unmounts preserve order and clear stale callbacks', () => {
    const store = new PanelMenuStore('main');
    const select = jest.fn();
    const item = (id: string, label: string) => ({ id, label, onSelect: () => select(label) });
    function Register({ items }: { items: unknown }) { usePanelMenu(items as ExtensionPanelMenuItem[]); return null; }
    const garbage = [null, 3, Object.create(null), item('  ', 'blank ID'), item('empty', '   '), { id: 'no-fn', label: 'Name' },
        { ...item('bad-surface', 'Hidden'), surfaces: 'public' }, item(' one ', ' One '), item('one', 'Duplicate')];
    const tree = (first: unknown) => <StrictMode><PanelMenuContext.Provider value={store}>
        <ExtensionPanelProvider panel={{ id: 'p' }} board={{}} surface="main" timeEnabled>
            <Register items={first} /><Register items={[item('one', 'Other slot'), item('two', 'Two')]} />
        </ExtensionPanelProvider>
    </PanelMenuContext.Provider></StrictMode>;
    const view = render(tree(null));
    expect(store.snapshot().map(i => i.label)).toEqual(['Other slot', 'Two']);
    view.rerender(tree({ broken: true }));
    expect(store.snapshot().map(i => i.label)).toEqual(['Other slot', 'Two']);
    view.rerender(tree(garbage));
    expect(store.snapshot().map(i => i.label)).toEqual(['One', 'Two']);
    const saved = store.snapshot()[0];
    saved.select();
    expect(select).toHaveBeenCalledWith(' One ');
    view.rerender(tree([]));
    expect(store.snapshot().map(i => i.label)).toEqual(['Other slot', 'Two']);
    saved.select();
    expect(select).toHaveBeenCalledTimes(1);
    const last = store.snapshot()[0];
    view.unmount();
    last.select();
    expect(select).toHaveBeenCalledTimes(1);
    expect(store.snapshot()).toEqual([]);
});

test('preview, Editor, Options and calls outside a panel cannot register into an enclosing live panel', () => {
    const store = new PanelMenuStore('main');
    function Register({ id }: { id: string }) {
        usePanelMenu([{ id, label: id, onSelect: jest.fn() }]);
        return null;
    }
    render(<PanelMenuContext.Provider value={store}>
        <Register id="outside" />
        <ExtensionPanelProvider surface="preview" panel={{ id: 'p' }} board={{}}><Register id="preview" /></ExtensionPanelProvider>
        <ExtensionPanelProvider surface="main" panel={{ id: 'p' }} board={{}}><Register id="Editor" /><Register id="Options" /></ExtensionPanelProvider>
    </PanelMenuContext.Provider>);
    expect(store.snapshot()).toEqual([]);
});

test('changing a hidden duplicate in a second hook does not notify subscribers, and unmounting the first hook activates the second', () => {
    const store = new PanelMenuStore('main');
    const listener = jest.fn();
    store.subscribe(listener);
    const firstSelect = jest.fn();
    const secondSelect = jest.fn();
    function First() {
        usePanelMenu([{ id: 'same', label: 'Primary', onSelect: firstSelect }]);
        return null;
    }
    function Second({ hiddenLabel }: { hiddenLabel: string }) {
        usePanelMenu([
            { id: 'same', label: hiddenLabel, onSelect: secondSelect },
            { id: 'visible', label: 'Visible', onSelect: jest.fn() },
        ]);
        return null;
    }
    const tree = (showFirst: boolean, hiddenLabel: string) => (
        <PanelMenuContext.Provider value={store}>
            <ExtensionPanelProvider surface="main" panel={{ id: 'p' }} board={{}} timeEnabled>
                {showFirst && <First />}
                <Second hiddenLabel={hiddenLabel} />
            </ExtensionPanelProvider>
        </PanelMenuContext.Provider>
    );
    const view = render(tree(true, 'Hidden A'));
    expect(store.snapshot().map(entry => entry.label)).toEqual(['Primary', 'Visible']);
    listener.mockClear();

    view.rerender(tree(true, 'Hidden B'));
    expect(listener).not.toHaveBeenCalled();

    view.rerender(tree(false, 'Hidden B'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.snapshot().map(entry => entry.label)).toEqual(['Hidden B', 'Visible']);
    store.snapshot()[0].select();
    expect(secondSelect).toHaveBeenCalledTimes(1);
    expect(firstSelect).not.toHaveBeenCalled();
});
