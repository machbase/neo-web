import { act, render, screen } from '@testing-library/react';
import { StrictMode, useEffect, useLayoutEffect } from 'react';
import { usePanel, usePanelTime } from '@machbase/neo-web';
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
    act(() => first.setRange({ start: 0, end: 10 }));
    first.seek(1);
    expect(received.first).not.toHaveBeenCalled();
    expect(received.second).not.toHaveBeenCalled();
    expect(received.other.mock.calls).toEqual([[1]]);
    other.seek(2);
    view.rerender(tree(false));
    other.seek(3);
    expect(received.first.mock.calls).toEqual([[2]]);
    expect(received.second.mock.calls).toEqual([[2], [3]]);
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
