import toast, { useToasterStore } from 'react-hot-toast';
import { act, render, renderHook, screen } from '@testing-library/react';
import { StrictMode, Suspense, useEffect, useLayoutEffect } from 'react';
import { useBoardTime, usePanel, usePanelTime } from '@machbase/neo-web';
import { BoardTimeGroups } from '@/components/dashboard/extensions/BoardTimeGroups';
import { ErrorBoundary } from '@/design-system/components/ErrorBoundary';
import type { ExtensionPanelTime } from '../types';
import { ExtensionPanelProvider } from './ExtensionPanelProvider';

test('seek skips the entire sending panel and each child retains its own subscription lifetime', () => {
    const groups = [{ id: 'g', name: 'Group', panelIds: ['A', 'B'] }];
    const endpoints = new Map<string, ExtensionPanelTime>();
    const received = { first: jest.fn(), second: jest.fn(), other: jest.fn() };
    function Child({ name }: { name: keyof typeof received }) {
        const time = usePanelTime()!;
        const subscribe = time.onSeek;
        useEffect(() => { endpoints.set(name, time); }, [name, time]);
        // The host must clean up even when an extension forgets to unsubscribe.
        useEffect(() => { subscribe(received[name]); }, [name, subscribe]);
        return null;
    }
    const tree = (first: boolean) => <StrictMode><BoardTimeGroups groups={groups}>
        <ExtensionPanelProvider surface="public" board={{ id: 'board' }} panel={{ id: 'A' }} timeEnabled>
            {first && <Child name="first" />}<Child name="second" />
        </ExtensionPanelProvider>
        <ExtensionPanelProvider surface="public" board={{ id: 'board' }} panel={{ id: 'B' }} timeEnabled>
            <Child name="other" />
        </ExtensionPanelProvider>
    </BoardTimeGroups></StrictMode>;
    const view = render(tree(true));
    const first = endpoints.get('first')!;
    const other = endpoints.get('other')!;
    first.seek(null);
    first.seek(null);
    act(() => first.setRange({ start: 0, end: 10 }));
    first.seek(1);
    expect(received.first).not.toHaveBeenCalled();
    expect(received.second).not.toHaveBeenCalled();
    expect(received.other.mock.calls).toEqual([[null], [null], [1]]);
    other.seek(null);
    other.seek(2);
    view.rerender(tree(false));
    other.seek(3);
    expect(received.first.mock.calls).toEqual([[null], [2]]);
    expect(received.second.mock.calls).toEqual([[null], [2], [3]]);
});

test('usePanel outside its provider reports the missing panel inside the nearest error boundary', () => {
    function Detached() { usePanel(); return null; }
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        render(<><ErrorBoundary name="detached" variant="unit"><Detached /></ErrorBoundary><div>Other panel</div></>);
        expect(screen.getByText('usePanel() must be called inside an extension panel.')).toBeVisible();
        expect(screen.getByText('Other panel')).toBeVisible();
    } finally { log.mockRestore(); }
});

test('a child layout effect can subscribe with its parent handle during Strict Mode effect replay', () => {
    const received = jest.fn();
    function Listener({ onSeek }: Pick<ExtensionPanelTime, 'onSeek'>) {
        useLayoutEffect(() => onSeek(received), [onSeek]);
        return null;
    }
    function Parent() {
        return <Listener onSeek={usePanelTime()!.onSeek} />;
    }
    let sender!: ExtensionPanelTime;
    function Sender() {
        sender = usePanelTime()!;
        return null;
    }
    render(<StrictMode><BoardTimeGroups groups={[{ id: 'g', name: 'G', panelIds: ['A', 'B'] }]}>
        <ExtensionPanelProvider surface="main" board={{}} panel={{ id: 'A' }} timeEnabled><Parent /></ExtensionPanelProvider>
        <ExtensionPanelProvider surface="main" board={{}} panel={{ id: 'B' }} timeEnabled><Sender /></ExtensionPanelProvider>
    </BoardTimeGroups></StrictMode>);
    act(() => sender.setRange({ start: 0, end: 10 }));
    sender.seek(5);
    expect(received.mock.calls).toEqual([[5]]);
});

test('board snapshots are scoped to their mounted board and only change with valid numeric bounds', () => {
    const first = jest.fn();
    const second = jest.fn();
    const outside = jest.fn();
    function Read({ record }: { record: jest.Mock }) {
        record(useBoardTime());
        return null;
    }
    const a = <Read record={first} />;
    const b = <Read record={second} />;
    const tree = (boardRange?: { min: unknown; max: unknown; refresh?: boolean; autoRefresh?: boolean }) => <StrictMode>
        <Read record={outside} />
        <BoardTimeGroups boardRange={boardRange}>{a}</BoardTimeGroups>
        <BoardTimeGroups boardRange={{ min: 10, max: 20 }}>{b}</BoardTimeGroups>
    </StrictMode>;
    const view = render(tree());
    expect(outside).toHaveBeenLastCalledWith(null);
    expect(first).toHaveBeenLastCalledWith(null);
    const otherCalls = second.mock.calls.length;
    view.rerender(tree({ min: 0, max: 2.5 }));
    const snapshot = first.mock.lastCall![0];
    expect(snapshot).toEqual({ start: 0, end: 2.5 });
    expect(Object.isFrozen(snapshot)).toBe(true);
    const calls = first.mock.calls.length;
    view.rerender(tree({ min: 0, max: 2.5, refresh: true }));
    view.rerender(tree({ min: 0, max: 2.5, autoRefresh: true }));
    expect(first).toHaveBeenCalledTimes(calls);
    expect(first.mock.lastCall![0]).toBe(snapshot);
    for (const invalid of [undefined, NaN, Infinity, '1', new Date(1), 3, 4]) {
        view.rerender(tree({ min: invalid, max: 3 }));
        expect(first).toHaveBeenLastCalledWith(null);
    }
    expect(second).toHaveBeenCalledTimes(otherCalls);
});

test('a rejected seek listener reports its error and leaves subsequent listeners active', async () => {
    toast.remove();
    const failure = Promise.reject(Error('Seek failed'));
    void failure.catch(() => {});
    const next = jest.fn();
    let sender!: ExtensionPanelTime;
    function Sender() {
        sender = usePanelTime()!;
        return null;
    }
    function Receiver() {
        const { onSeek } = usePanelTime()!;
        useEffect(() => onSeek(() => failure), [onSeek]);
        useEffect(() => onSeek(next), [onSeek]);
        return null;
    }
    render(<BoardTimeGroups groups={[{ id: 'g', name: 'Group', panelIds: ['A', 'B'] }]}>
        <ExtensionPanelProvider surface="main" board={{}} panel={{ id: 'A' }} timeEnabled><Sender /></ExtensionPanelProvider>
        <ExtensionPanelProvider surface="main" board={{}} panel={{ id: 'B' }} timeEnabled><Receiver /></ExtensionPanelProvider>
    </BoardTimeGroups>);
    await act(async () => { sender.seek(null); });
    expect(next.mock.calls).toEqual([[null]]);
    expect(renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message)).toEqual(['Error: Seek failed']);
});

test('seek subscriptions survive a Suspense fallback and detach on actual unmount', () => {
    const received = jest.fn();
    const loading = new Promise<void>(() => {});
    let sender!: ExtensionPanelTime;
    function Sender() {
        sender = usePanelTime()!;
        return null;
    }
    function Receiver({ pending }: { pending: boolean }) {
        const { onSeek } = usePanelTime()!;
        useEffect(() => onSeek(received), [onSeek]);
        if (pending) throw loading;
        return <p>Ready</p>;
    }
    const groups = [{ id: 'g', name: 'G', panelIds: ['A', 'B'] }];
    const tree = (pending: boolean, show = true) => <StrictMode><BoardTimeGroups groups={groups}>
        <ExtensionPanelProvider surface="main" board={{}} panel={{ id: 'A' }} timeEnabled><Sender /></ExtensionPanelProvider>
        <ExtensionPanelProvider surface="main" board={{}} panel={{ id: 'B' }} timeEnabled>
            {show && <Suspense fallback={<p>Loading</p>}><Receiver pending={pending} /></Suspense>}
        </ExtensionPanelProvider>
    </BoardTimeGroups></StrictMode>;
    const view = render(tree(false));
    act(() => sender.setRange({ start: 0, end: 10 }));
    sender.seek(1);
    view.rerender(tree(true));
    expect(screen.getByText('Loading')).toBeVisible();
    view.rerender(tree(false));
    expect(screen.getByText('Ready')).toBeVisible();
    sender.seek(2);
    view.rerender(tree(false, false));
    sender.seek(3);
    expect(received.mock.calls).toEqual([[1], [2]]);
});
