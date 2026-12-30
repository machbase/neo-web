import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import toast from 'react-hot-toast';
import type { ExtensionPanelTime } from '@/extensions/types';
import { BoardTimeGroups } from './BoardTimeGroups';
import { usePanelTime } from './usePanelTime';
import { readSyncGroups } from '@/utils/dashboardSyncGroups';

jest.mock('react-hot-toast', () => ({ __esModule: true, default: jest.fn() }));

const groups = [
    { id: 'A', name: 'First', panelIds: ['a', 'b'] },
    { id: 'B', name: 'Second', panelIds: ['c', 'd'] },
];
function Probe({ id, receive, preview = false }: { id: string; receive(time: ExtensionPanelTime | null): void; preview?: boolean }) {
    const time = usePanelTime(id, preview);
    useEffect(() => { receive(time); }, [time, receive]);
    return null;
}

test('range belongs to the group, seek commands reach only siblings, and remapping revokes the old handle', () => {
    const endpoints = new Map<string, ExtensionPanelTime | null>();
    const view = (membership = groups) => <BoardTimeGroups groups={membership}>
        {['a', 'b', 'c', 'd', 'unassigned'].map(id => <Probe key={id} id={id} receive={time => endpoints.set(id, time)} />)}
        <Probe id="a" preview receive={time => endpoints.set('preview', time)} />
    </BoardTimeGroups>;
    const { rerender, unmount } = render(view());
    const time = (id: string) => endpoints.get(id)!;
    const original = time('a');
    expect(endpoints.get('unassigned')).toBeNull();
    expect(endpoints.get('preview')).toBeNull();
    expect(original.range).toBeNull();
    original.seek(5);
    for (const range of [undefined, { start: NaN, end: 8 }, { start: 7, end: Infinity }, { start: 6, end: 6 }, { start: 4, end: 3 }]) original.setRange(range as any);
    expect(original.range).toBeNull();
    expect(toast).toHaveBeenCalledTimes(6);
    act(() => { original.setRange({ start: 0, end: 20 }); time('c').setRange({ start: 50, end: 60 }); });
    expect(time('b').range).toEqual({ start: 0, end: 20 });
    expect(time('d').range).toEqual({ start: 50, end: 60 });

    const listeners = ['a', 'b', 'c', 'd'].map(() => jest.fn());
    const cleanups = ['a', 'b', 'c', 'd'].map((id, index) => time(id).onSeek(listeners[index]));
    for (const ms of [undefined, NaN, Infinity, '123', {}, -1, 21]) original.seek(ms as number);
    expect(toast).toHaveBeenCalledTimes(13);
    [0, 20, 20].forEach(ms => original.seek(ms));
    expect(listeners.map(listener => listener.mock.calls.flat())).toEqual([[], [0, 20, 20], [], []]);
    cleanups[1]();
    original.seek(10);
    time('d').seek(55);
    expect(listeners.map(listener => listener.mock.calls.flat())).toEqual([[], [0, 20, 20], [55], []]);

    rerender(view([{ ...groups[0], panelIds: ['b'] }, { ...groups[1], panelIds: ['c', 'd', 'a'] }]));
    expect(time('a').range).toEqual({ start: 50, end: 60 });
    original.seek(10);
    original.setRange({ start: 1, end: 2 });
    expect(time('b').range).toEqual({ start: 0, end: 20 });
    time('b').seek(10);
    expect(listeners[0]).not.toHaveBeenCalled();
    const last = time('d');
    unmount();
    last.setRange({ start: 1, end: 2 });
    last.seek(50);
    last.seek(null);
    expect(toast).toHaveBeenCalledTimes(18);
});

test('seek options are validated once and delivered without altering a one-argument call', () => {
    let first!: ExtensionPanelTime;
    let second!: ExtensionPanelTime;
    render(<BoardTimeGroups groups={groups}>
        <Probe id="a" receive={time => { first = time!; }} /><Probe id="b" receive={time => { second = time!; }} />
    </BoardTimeGroups>);
    const received = jest.fn();
    second.onSeek(received);
    const options = { color: ' #abcd ' };
    first.seek(null, options);
    first.seek(null, { color: undefined });
    first.seek(null);
    const invalid = [null, 12, 'red', [], { color: false }, { color: 'url(x)' }, { color: '' }, { get color() { throw Error(); } }];
    const before = jest.mocked(toast).mock.calls.length;
    for (const value of invalid) first.seek(null, value as any);
    expect(jest.mocked(toast).mock.calls.length - before).toBe(invalid.length);
    expect(received.mock.calls).toEqual([[null, { color: '#abcd' }], [null], [null]]);
    expect(Object.isFrozen(received.mock.calls[0][1])).toBe(true);
    expect(options.color).toBe(' #abcd ');
});

test('file schema retains only membership and gives each panel one group', () => {
    const input = [null, { ...groups[0], range: { start: 0, end: 10 }, seek: 5 }, { ...groups[1], panelIds: ['a', 'c', 'd', 'd'] }];
    expect(readSyncGroups(input)).toEqual(groups);
});

test('two simultaneously open boards with the same IDs have independent ranges and listeners', () => {
    const endpoints: Record<string, ExtensionPanelTime> = {};
    function Board({ view }: { view: string }) {
        return <BoardTimeGroups groups={[null, ...groups, { ...groups[1], panelIds: ['a'] }] as any}>
            {['a', 'b'].map(id => <Probe key={id} id={id} receive={time => { endpoints[view + id] = time!; }} />)}
        </BoardTimeGroups>;
    }
    render(<><Board view="standalone" /><Board view="public" /></>);
    const standalone = jest.fn();
    const shared = jest.fn();
    endpoints.standaloneb.onSeek(standalone);
    endpoints.publicb.onSeek(shared);
    act(() => endpoints.standalonea.setRange({ start: 5, end: 10 }));
    endpoints.standalonea.seek(7);
    expect(standalone).toHaveBeenCalledWith(7);
    expect(endpoints.publicb.range).toBeNull();
    expect(shared).not.toHaveBeenCalled();
});

test('four identical range updates keep the snapshot and do not rerun effects', () => {
    const receive = jest.fn();
    render(<BoardTimeGroups groups={groups}><Probe id="a" receive={receive} /></BoardTimeGroups>);
    const current = () => receive.mock.calls[receive.mock.calls.length - 1][0] as ExtensionPanelTime;
    const range = { start: 1234.5, end: 2345.5 };
    act(() => current().setRange(range));
    const snapshot = current().range;
    for (let i = 0; i < 4; i++) act(() => current().setRange({ ...range }));
    expect(receive).toHaveBeenCalledTimes(2);
    expect(current().range).toBe(snapshot);
});

test('a seek listener throwing a null-prototype object does not block sibling listeners', () => {
    const endpoints: Record<string, ExtensionPanelTime> = {};
    render(<BoardTimeGroups groups={[{ id: 'g', name: 'G', panelIds: ['a', 'b', 'c'] }]}>
        {['a', 'b', 'c'].map(id => <Probe key={id} id={id} receive={time => { endpoints[id] = time!; }} />)}
    </BoardTimeGroups>);
    const sibling = jest.fn();
    endpoints.b.onSeek(() => { throw Object.create(null); });
    endpoints.c.onSeek(sibling);
    endpoints.a.seek(null);
    expect(sibling).toHaveBeenCalledWith(null);
});
