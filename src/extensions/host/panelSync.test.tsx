import { act, render, renderHook } from '@testing-library/react';
import toast, { useToasterStore } from 'react-hot-toast';
import { Dialog, usePanelSync, usePanelTime, type ExtensionPanelSync, type ExtensionPanelTime } from '@machbase/neo-web';
import { BoardProviders } from '@/components/dashboard/extensions/BoardProviders';
import { BoardRefreshChannel, BoardSyncContext, BoardTimeContext } from '@/dashboardRuntime/boardContext';
import { ExtensionPanelProvider } from './ExtensionPanelProvider';
import { readSyncPeerPanels } from '@/utils/dashboardSyncGroups';

const panels = [
    { id: 'A', title: 'Video A', type: 'Extension', extension: { syncController: true } },
    { id: 'C', title: 'Chart 1', type: 'Line' },
    { id: 'D', title: 'Other', type: 'Bar' },
];
const groups = [{ id: 'first', name: 'Legacy', panelIds: ['A', 'C', 'dup', 'duplicate-0'], color: 'blue' }];
const messages = () => renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message);
const readOnly = 'Sync groups can only be edited in the panel editor.';
afterEach(() => { act(() => toast.remove()); });

test('outside a panel usePanelSync returns null', () => {
    expect(renderHook(usePanelSync).result.current).toBeNull();
});

test.each(['main', 'standalone', 'public', 'preview'] as const)('%s View exposes a frozen read-only snapshot', surface => {
    const rows = [...panels, { id: 'dup' }, { id: 'dup' }, { id: {} }, null];
    const refresh = new BoardRefreshChannel();
    const { result, rerender } = renderHook(usePanelSync, {
        wrapper: ({ children }) => <BoardProviders panels={rows} groups={groups} refresh={refresh}>
            <ExtensionPanelProvider surface={surface} board={{}} panel={panels[0]} timeEnabled={surface !== 'preview'}>
                {children}
            </ExtensionPanelProvider>
        </BoardProviders>,
    });
    const sync = result.current!;
    expect(sync).toMatchObject({
        canEdit: false, color: 'blue', linkedPanelIds: ['C'],
        panels: [{ ...panels[1], linked: true }, { ...panels[2], linked: false }],
    });
    for (const item of [sync, sync.linkedPanelIds, sync.panels, ...sync.panels]) expect(Object.isFrozen(item)).toBe(true);
    rerender();
    expect(result.current).toBe(sync);
    act(() => { sync.link('D'); sync.unlink('C'); sync.leave(); sync.setColor(); });
    expect(messages()).toEqual(Array(4).fill(readOnly));
    expect(groups[0].panelIds).toEqual(['A', 'C', 'dup', 'duplicate-0']);
    expect(Object.isFrozen(panels[1])).toBe(false);
});

test('changing only the stored controller role updates links and time channels together', () => {
    const refresh = new BoardRefreshChannel();
    let sync!: ExtensionPanelSync;
    let time: ExtensionPanelTime | null = null;
    function Probe() { sync = usePanelSync()!; time = usePanelTime(); return null; }
    const tree = (enabled: boolean) => <BoardProviders refresh={refresh} groups={groups}
        panels={[{ ...panels[0], extension: { syncController: enabled } }, ...panels.slice(1)]}>
        <ExtensionPanelProvider surface="main" board={{}} panel={panels[0]} timeEnabled><Probe /></ExtensionPanelProvider>
    </BoardProviders>;
    const view = render(tree(false));
    expect(sync.linkedPanelIds).toEqual([]);
    expect(time).toBeNull();
    view.rerender(tree(true));
    expect(sync.linkedPanelIds).toEqual(['C']);
    expect(time).not.toBeNull();
    view.rerender(tree(false));
    expect(sync.linkedPanelIds).toEqual([]);
    expect(time).toBeNull();
});

test.each(['Editor', 'Options'])('%s and its dialog share edit rights and validate peer IDs and colors', () => {
    let suspended = false;
    const accepted = jest.fn();
    let live = panels;
    const binding = { canEdit: true as const, panels, groups: [], pendingColor: 'red',
        link(id: string) {
            if (!readSyncPeerPanels(live, panels[0].id).some(peer => peer.id === id)) return 'invalidPeer' as const;
            accepted(id);
        },
        unlink: jest.fn(), leave: jest.fn(), setColor: jest.fn() };
    let slot!: ExtensionPanelSync, dialog!: ExtensionPanelSync;
    function Body() { dialog = usePanelSync()!; return null; }
    function Slot() {
        slot = usePanelSync()!;
        return <Dialog open onClose={jest.fn()}><Body /></Dialog>;
    }
    render(<BoardSyncContext.Provider value={binding}>
        <ExtensionPanelProvider surface="main" board={{}} panel={panels[0]} isSuspended={() => suspended}>
            <Slot />
        </ExtensionPanelProvider>
    </BoardSyncContext.Provider>);
    for (const api of [slot, dialog]) expect(api).toMatchObject({ canEdit: true, color: 'red', linkedPanelIds: [] });
    act(() => {
        slot.link('A'); slot.link('missing'); slot.link(''); slot.link(null as never);
        dialog.unlink('A'); dialog.unlink('  '); dialog.unlink(42 as never);
        dialog.setColor('var(--bad)');
    });
    expect(messages()).toHaveLength(8);
    expect(messages()).toContain('Choose a valid cursor color.');
    act(() => {
        slot.link('C'); dialog.unlink('C'); slot.leave();
        dialog.setColor(' blue '); slot.setColor(''); slot.setColor();
        suspended = true;
        dialog.link('D'); dialog.unlink('D'); dialog.leave(); slot.setColor('red');
    });
    expect(accepted.mock.calls).toEqual([['C']]);
    expect(binding.unlink.mock.calls).toEqual([['C']]);
    expect(binding.leave).toHaveBeenCalledTimes(1);
    expect(binding.setColor.mock.calls).toEqual([['blue'], [undefined], [undefined]]);
    expect(messages().slice(0, 4)).toEqual(Array(4).fill(readOnly));
    suspended = false;
    live = [panels[0], { ...panels[1], id: 'Z' }];
    act(() => { toast.remove(); slot.link('C'); dialog.link('Z'); });
    expect(messages()).toEqual(['Choose a valid panel to link.']);
    expect(accepted.mock.calls).toEqual([['C'], ['Z']]);
});

test.each([
    ['link', 'invalidPeer', 'Choose a valid panel to link.'],
    ['unlink', 'invalidPeer', 'Choose a valid panel to unlink.'],
    ['leave', 'readOnly', readOnly],
    ['setColor', 'unsupportedFormat', 'Existing sync groups use an unsupported format.'],
] as const)('a rejected %s reports exactly one message and exposes no result', (operation, result, message) => {
    const reject = () => result;
    const binding = { panels, groups: [], canEdit: true as const, link: reject, unlink: reject, leave: reject, setColor: reject };
    const { result: hook } = renderHook(usePanelSync, {
        wrapper: ({ children }) => <BoardSyncContext.Provider value={binding}>
            <ExtensionPanelProvider surface="main" board={{}} panel={panels[0]}>{children}</ExtensionPanelProvider>
        </BoardSyncContext.Provider>,
    });
    act(() => {
        const api = hook.current!;
        const returned = operation === 'leave' ? api.leave() : operation === 'setColor' ? api.setColor('red') : api[operation]('C');
        expect(returned).toBeUndefined();
    });
    expect(messages()).toEqual([message]);
});

test('title and peer changes leave time subscribers alone, and clock, range and seek leave sync subscribers alone', () => {
    const syncRenders = jest.fn(), timeRenders = jest.fn();
    const refresh = new BoardRefreshChannel();
    let time!: ExtensionPanelTime;
    function Sync() { syncRenders(usePanelSync()); return null; }
    function Time() { time = usePanelTime()!; timeRenders(time); return null; }
    const children = <>
        <Sync /><Time />
        <BoardTimeContext.Consumer>{bindings => {
            expect([...bindings.keys()]).toEqual(['A', 'C']);
            return null;
        }}</BoardTimeContext.Consumer>
    </>;
    const tree = (rows: typeof panels, min = 1) => <BoardProviders refresh={refresh} panels={rows} groups={groups} boardRange={{ min, max: 20 }}>
        <ExtensionPanelProvider surface="main" board={{}} panel={rows[0]} timeEnabled>{children}</ExtensionPanelProvider>
    </BoardProviders>;
    const view = render(tree(panels));
    const renamed = [panels[0], { ...panels[1], title: 'Renamed' }];
    view.rerender(tree(renamed));
    expect(syncRenders.mock.lastCall![0].panels).toEqual([{ ...renamed[1], linked: true }]);
    expect(timeRenders).toHaveBeenCalledTimes(1);
    const retitled = [{ ...renamed[0], title: 'New video title' }, renamed[1]];
    view.rerender(tree(retitled));
    expect(timeRenders).toHaveBeenCalledTimes(1);
    const before = syncRenders.mock.calls.length;
    view.rerender(tree(retitled, 3));
    act(() => time.setRange({ start: 1, end: 10 }));
    act(() => { time.seek(4); time.seek(null); });
    expect(time.range).toEqual({ start: 1, end: 10 });
    expect(syncRenders).toHaveBeenCalledTimes(before);
});

test('unmounted dialog hooks and unsupported syncGroups formats cannot edit the draft', () => {
    const binding = {
        panels, groups: [], canEdit: true as const,
        link: jest.fn(), unlink: jest.fn(), leave: jest.fn(), setColor: jest.fn(),
    };
    let closedApi!: ExtensionPanelSync;
    let unsupportedApi!: ExtensionPanelSync;
    function DialogBody() { closedApi = usePanelSync()!; return null; }
    function Host({ open }: { open: boolean }) {
        return <BoardSyncContext.Provider value={binding}>
            <ExtensionPanelProvider surface="main" board={{}} panel={panels[0]}>
                <Dialog open={open} onClose={() => {}} title="Sync"><DialogBody /></Dialog>
            </ExtensionPanelProvider>
        </BoardSyncContext.Provider>;
    }
    const view = render(<Host open />);
    view.rerender(<Host open={false} />);
    act(() => { closedApi.link('C'); closedApi.setColor('red'); });
    expect(binding.link).not.toHaveBeenCalled();
    expect(binding.setColor).not.toHaveBeenCalled();
    expect(messages()).toEqual([readOnly, readOnly]);

    function Unsupported() { unsupportedApi = usePanelSync()!; return null; }
    render(<BoardSyncContext.Provider value={{ panels, groups: [], canEdit: false, unsupportedFormat: true }}>
        <ExtensionPanelProvider surface="main" board={{}} panel={panels[0]}><Unsupported /></ExtensionPanelProvider>
    </BoardSyncContext.Provider>);
    expect(unsupportedApi.canEdit).toBe(false);
    act(() => { unsupportedApi.link('C'); unsupportedApi.setColor('red'); });
    expect(messages().slice(0, 2)).toEqual([
        'Existing sync groups use an unsupported format.',
        'Existing sync groups use an unsupported format.',
    ]);
});
