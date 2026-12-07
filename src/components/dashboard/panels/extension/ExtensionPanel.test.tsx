import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import * as registryStore from '@/extensions/registryStore';
import ExtensionPanel from './ExtensionPanel';
import { requestRegistry } from '@/extensions/registryQuery';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { loadExtensionModule } from '@/extensions/moduleLoader';
import { notifyRegistryChange } from '@/extensions/registryChanges';
import { notify, usePanel, usePanelTime } from '@machbase/neo-web';
import type { ExtensionPanelProps } from '@/extensions/types';

jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn() }));
jest.mock('@/extensions/moduleLoader', () => ({ loadExtensionModule: jest.fn() }));

const board = { id: 'b', name: 'notes.dsh', path: '/work' };
const panel = { id: 'p', title: 'Note', extension: { installName: 'notes', typeId: 'note', settings: { text: 'saved' } } };
const url = `/public/.neo-extensions-assets/notes/note.${'a'.repeat(64)}.mjs`;
const record = { apiVersion: 1, published: true, assets: { './note.mjs': url }, previousAssets: [], features: {
    dashboard: { panels: [{ panelType: 'note', label: 'Note', module: './note.mjs' }] },
} };
const registry = (visible: boolean) => ({ success: true, data: { rows: [JSON.stringify({
    marker: REGISTRY_COMPLETION, ok: true, entries: visible ? [{ installName: 'notes', record }] : [], diagnostics: [],
})] } });
const read = jest.mocked(requestRegistry);
const load = jest.mocked(loadExtensionModule);
beforeEach(() => { read.mockReset(); load.mockReset(); });

test.each(['main', 'standalone', 'public', 'preview'] as const)('passes copied settings and %s metadata and unmounts a withdrawn panel', async surface => {
    const cleanup = jest.fn();
    const React = jest.requireActual<typeof import('react')>('react');
    const View = ({ settings }: ExtensionPanelProps) => {
        const context = usePanel();
        const time = usePanelTime();
        React.useEffect(() => cleanup, []);
        expect(time).toBeNull();
        expect(typeof notify).toBe('function');
        expect(settings).not.toBe(panel.extension.settings);
        expect(context).toEqual({ board, panel: { id: 'p', title: 'Note' }, surface });
        return <div>{settings.text as string}</div>;
    };
    read.mockResolvedValueOnce(registry(true)).mockResolvedValueOnce(registry(false));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View } });
    render(<ExtensionPanel panel={panel} board={board} surface={surface} />);
    expect(await screen.findByText('saved')).toBeVisible();
    expect(read).toHaveBeenCalledWith(surface === 'public' ? 'public' : 'authenticated');
    await act(async () => { notifyRegistryChange('unpublish'); });
    expect(await screen.findByText('This extension panel is not published.')).toBeVisible();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(panel.extension.settings).toEqual({ text: 'saved' });
});

test('a throwing View is confined to its own panel and does not modify saved settings', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    read.mockResolvedValue(registry(true));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View() { throw Error('View failed'); } } });
    try {
        render(<><ExtensionPanel panel={panel} board={board} surface="main" /><div>Sibling panel</div></>);
        expect(await screen.findByText('View failed')).toBeVisible();
        expect(screen.getByText('Sibling panel')).toBeVisible();
        expect(panel.extension.settings.text).toBe('saved');
    } finally { log.mockRestore(); }
});

import { BoardTimeGroups } from '../../extensions/BoardTimeGroups';
import { usePanelTime as useBoardPanelTime } from '../../extensions/usePanelTime';

test('a range change from a grouped panel does not rerender a View that only reads settings even on dashboard redraw', async () => {
    const CountedView = jest.fn(() => <span>Passive View</span>);
    function Dashboard() {
        const time = useBoardPanelTime('sender');
        return <>
            <button onClick={() => time!.setRange({ start: 10, end: 20 })}>{time?.range?.start ?? 'Set range'}</button>
            <ExtensionPanel panel={panel} board={board} surface="main" />
        </>;
    }
    read.mockResolvedValue(registry(true));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View: CountedView } });
    render(<BoardTimeGroups groups={[{ id: 'g', name: 'G', panelIds: ['sender', panel.id] }]}>
        <Dashboard />
    </BoardTimeGroups>);
    await screen.findByText('Passive View');
    const baseline = CountedView.mock.calls.length;
    fireEvent.click(screen.getByText('Set range'));
    expect(screen.getByText('10')).toBeVisible();
    expect(CountedView.mock.calls.length - baseline).toBe(0);
});

test('a mounted View sees renamed panels and edited settings while preserving saved board data', async () => {
    function View({ settings }: ExtensionPanelProps) {
        const { board: currentBoard, panel: currentPanel } = usePanel();
        return <div>{currentBoard.name}/{currentPanel.title}/{String(settings.text)}</div>;
    }
    read.mockResolvedValue(registry(true));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View } });
    const { rerender } = render(<ExtensionPanel panel={panel} board={board} surface="main" />);
    await screen.findByText('notes.dsh/Note/saved');
    const renamed = { ...panel, title: 'Revised' };
    rerender(<ExtensionPanel panel={renamed} board={{ ...board, name: 'other.dsh' }} surface="main" />);
    expect(screen.getByText('other.dsh/Revised/saved')).toBeVisible();
    const edited = { ...renamed, extension: { ...renamed.extension, settings: { text: 'edited' } } };
    rerender(<ExtensionPanel panel={edited} board={board} surface="main" />);
    expect(screen.getByText('notes.dsh/Revised/edited')).toBeVisible();
    expect(panel.extension.settings.text).toBe('saved');
});

test.each(['main', 'standalone', 'public'] as const)('%s disposes time and transient settings on withdrawal and reopening', async surface => {
    const { default: toast } = jest.requireActual<typeof import('react-hot-toast')>('react-hot-toast');
    const original = JSON.stringify(panel);
    let props!: ExtensionPanelProps & { time: ReturnType<typeof usePanelTime> };
    read.mockResolvedValue(registry(true));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View(value: ExtensionPanelProps) {
        props = { ...value, time: usePanelTime() };
        return <div>{props.time?.range?.start ?? 'No range'}</div>;
    } } });
    const groups = [{ id: 'group', name: 'group', panelIds: ['p'] }];
    const content = <BoardTimeGroups groups={groups}><ExtensionPanel panel={panel} board={board} surface={surface} /></BoardTimeGroups>;
    const first = render(content);
    await screen.findByText('No range');
    act(() => { props.time!.setRange({ start: 1, end: 2 }); });
    await screen.findByText('1');
    const savedTime = props.time!;
    (props.settings as any).text = 'temporary';
    read.mockResolvedValue(registry(false));
    await act(async () => { notifyRegistryChange('unpublish'); });
    await screen.findByText('This extension panel is not published.');
    savedTime.setRange({ start: 3, end: 4 });
    expect(savedTime.range).toEqual({ start: 1, end: 2 });
    first.unmount();
    read.mockResolvedValue(registry(true));
    render(content);
    await screen.findByText('No range');
    expect(props.settings.text).toBe('saved');
    expect(JSON.stringify(panel)).toBe(original);
    expect(groups[0]).toEqual({ id: 'group', name: 'group', panelIds: ['p'] });
    toast.remove();
});

test('Retry reads the registry again after the initial request fails', async () => {
    read.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(registry(true));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View: () => <div>Recovered view</div> } });
    render(<ExtensionPanel panel={panel} board={board} surface="main" />);
    expect(await screen.findByText('offline')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Recovered view')).toBeVisible();
    expect(read).toHaveBeenCalledTimes(2);
});

test('an exhausted module displays refresh guidance without offering another retry', async () => {
    read.mockResolvedValue(registry(true));
    load.mockResolvedValue({ status: 'exhausted', url, message: 'Extension retry limit reached. Save your changes and refresh the page to try again.' });
    render(<ExtensionPanel panel={panel} board={board} surface="main" />);
    expect(await screen.findByText(/refresh the page/i)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
});

test.each(['notification', 'rerender'])('a new owner with the same URL starts with an empty draft on %s', async trigger => {
    let owner = 'first';
    const store = registryStore.getRegistryStore('main');
    const keyedStore = Object.create(store);
    keyedStore.getOwnerKey = () => owner;
    const lookup = jest.spyOn(registryStore, 'getRegistryStore').mockReturnValue(keyedStore);
    const cleanup = jest.fn();
    function View() {
        useEffect(() => cleanup, []);
        return <input aria-label="Draft" />;
    }
    read.mockResolvedValue(registry(true));
    load.mockResolvedValue({ status: 'loaded', url, definition: { View } });
    try {
        const view = render(<ExtensionPanel panel={panel} board={board} surface="main" />);
        const draft = await screen.findByRole('textbox', { name: 'Draft' });
        fireEvent.change(draft, { target: { value: 'private first draft' } });
        // Subscribers can see ready directly if the owner switch and successful read are batched.
        owner = 'second';
        if (trigger === 'notification') {
            await act(async () => { await store.reload(); });
        } else {
            localStorage.setItem('accessToken', 'second-test-account');
            view.rerender(<ExtensionPanel panel={panel} board={{ ...board }} surface="main" />);
            expect(screen.queryByRole('textbox')).toBeNull();
        }
        expect(await screen.findByRole('textbox', { name: 'Draft' })).toHaveValue('');
        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(panel.extension.settings.text).toBe('saved');
    } finally { lookup.mockRestore(); localStorage.removeItem('accessToken'); }
});

test('a View throwing an empty string stays confined to its own panel without affecting siblings', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        read.mockResolvedValue(registry(true));
        load.mockResolvedValue({ status: 'loaded', url, definition: { View() { throw ''; } } });
        render(<>
            <ExtensionPanel panel={panel} board={board} surface="main" />
            <div>Sibling panel stays visible</div>
        </>);
        expect(await screen.findByText('Unexpected render error.')).toBeVisible();
        expect(screen.getByText('Sibling panel stays visible')).toBeVisible();
    } finally { log.mockRestore(); }
});
