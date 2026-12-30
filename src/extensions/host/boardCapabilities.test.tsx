import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import toast, { useToasterStore } from 'react-hot-toast';
import { openBoard, useBoardActive, useBoardRefresh } from '@machbase/neo-web';
import { BoardActiveContext, BoardRefreshContext, BoardRefreshChannel } from './boardActivity';
import { ExtensionPanelProvider } from './ExtensionPanelProvider';
import { readSyncGroups } from '@/utils/dashboardSyncGroups';
import { readBoardFilePath } from '@/utils/filePath';


test('board activity defaults to true and only subscribed children redraw', () => {
    const passive = jest.fn();
    function Passive() { passive(); return null; }
    function Active() { return <output>{String(useBoardActive())}</output>; }
    const children = <><Active /><Passive /></>;
    const tree = (active: boolean) => <BoardActiveContext.Provider value={active}>{children}</BoardActiveContext.Provider>;
    const view = render(<Active />);
    expect(screen.getByText('true')).toBeVisible();
    view.rerender(tree(true));
    const before = passive.mock.calls.length;
    view.rerender(tree(false));
    expect(screen.getByText('false')).toBeVisible();
    expect(passive).toHaveBeenCalledTimes(before);

    // Browser tab visibility changes also toggle useBoardActive() without re-rendering passive siblings.
    view.rerender(tree(true));
    expect(screen.getByText('true')).toBeVisible();
    const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    try {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        fireEvent(document, new Event('visibilitychange'));
        expect(screen.getByText('false')).toBeVisible();
        expect(passive).toHaveBeenCalledTimes(before);

        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
        fireEvent(document, new Event('visibilitychange'));
        expect(screen.getByText('true')).toBeVisible();
        expect(passive).toHaveBeenCalledTimes(before);
    } finally {
        if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor);
        else delete (document as any).visibilityState;
    }
});

test('useBoardRefresh ignores non-function listeners safely', () => {
    const channel = new BoardRefreshChannel();
    function BadListener() {
        useBoardRefresh(null as unknown as () => void);
        return null;
    }
    render(<BoardRefreshContext.Provider value={channel}><BadListener /></BoardRefreshContext.Provider>);
    expect(() => channel.emit()).not.toThrow();
});

test('refresh isolates boards, skips editor and preview, and keeps the latest committed callback through StrictMode', () => {
    const first = new BoardRefreshChannel();
    const other = new BoardRefreshChannel();
    const subscribe = jest.spyOn(first, 'subscribe');
    const received = jest.fn();
    const rendered = jest.fn();
    function Listener({ name }: { name: string }) {
        const [count, setCount] = useState(0);
        rendered();
        useBoardRefresh(() => received(name, count));
        return <button onClick={() => setCount(count + 1)}>{name}</button>;
    }
    function Failing() { useBoardRefresh(() => { throw Error('Listener failed'); }); return null; }
    const view = render(<StrictMode>
        <Listener name="outside" />
        <BoardRefreshContext.Provider value={first}>
            <ExtensionPanelProvider board={{}} panel={{ id: 'live' }} surface="main" timeEnabled>
                <Failing /><Listener name="first" />
            </ExtensionPanelProvider>
            <ExtensionPanelProvider board={{}} panel={{ id: 'p' }} surface="preview"><Listener name="preview" /></ExtensionPanelProvider>
            <ExtensionPanelProvider board={{}} panel={{ id: 'p' }} surface="main"><Listener name="editor" /></ExtensionPanelProvider>
        </BoardRefreshContext.Provider>
        <BoardRefreshContext.Provider value={other}><Listener name="other" /></BoardRefreshContext.Provider>
    </StrictMode>);
    const subscriptions = subscribe.mock.calls.length;
    fireEvent.click(screen.getByText('first'));
    expect(subscribe).toHaveBeenCalledTimes(subscriptions);
    const renders = rendered.mock.calls.length;
    first.emit();
    first.emit();
    other.emit();
    expect(received.mock.calls).toEqual([['first', 1], ['first', 1], ['other', 0]]);
    expect(renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message)).toEqual(['Error: Listener failed', 'Error: Listener failed']);
    expect(rendered).toHaveBeenCalledTimes(renders);
    view.unmount();
    first.emit();
    other.emit();
    expect(received).toHaveBeenCalledTimes(3);
});

test('group colors normalize without changing membership, dropping legacy fields, or mutating input', () => {
    const colors = [' #abc ', 'rebeccapurple', 'rgb(1, 2, 3)', undefined, '', 42, '#12345', 'bogus', 'url(x)', 'var(--x)', 'red;display:none', 'rgb(from currentcolor r g b)'];
    const groups = colors.map((color, i) => ({ id: String(i), name: 'G', panelIds: [String(i)], color }));
    const original = JSON.stringify(groups);
    expect(readSyncGroups(groups)).toEqual(groups.map(({color, ...group}, i) =>
        i < 3 ? { ...group, color: String(color).trim() } : group));
    expect(JSON.stringify(groups)).toBe(original);
});

describe('openBoard', () => {
    const originalPath = window.location.pathname;
    afterEach(() => { history.replaceState(null, '', originalPath); jest.restoreAllMocks(); });
    test.each([
        ['/web/ui/', ' 팀/Report #1?.DSH ', '/web/ui/view/%ED%8C%80/Report%20%231%3F.DSH'],
        ['/web/ui/board/current.dsh', '/nested/02.v2', '/web/ui/board/nested/02.v2.dsh'],
        ['/web/ui/boardwalk/', 'a.DSH/004.dsh', '/web/ui/view/a.DSH/004.dsh'],
    ])('opens from %s with encoded file segments', (location, path, expected) => {
        history.replaceState(null, '', location);
        const open = jest.spyOn(window, 'open').mockReturnValue(null);
        openBoard(path);
        expect(open).toHaveBeenCalledWith(window.location.origin + expected, '_blank', 'noopener,noreferrer');
    });
    test.each([null, 7, '', '   ', '/', 'folder/', '../other', 'a/../b.dsh', '%2e%2e/b', '/a/%252e%252e/b', '//host/x', 'https://a', 'http:x', 'javascript:x', 'data:x', 'a\\b', 'a\u0000b', 'a\u0085b', 'a%C2%85b', 'a\n', '\ud800'])('rejects invalid path %p with a toast', path => {
        const open = jest.spyOn(window, 'open').mockReturnValue(null);
        toast.remove();
        openBoard(path as string);
        expect(open).not.toHaveBeenCalled();
        expect(renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message)).toEqual(['Invalid dashboard file path.']);
    });
    test('readBoardFilePath preserves leading/trailing spaces when trim is false', () => {
        expect(readBoardFilePath(' 002.DSH', { trim: false })).toBe(' 002.DSH');
        expect(readBoardFilePath('   ', { trim: false })).toBeUndefined();
    });
});

test('an asynchronous refresh failure is reported and other listeners still run', async () => {
    toast.remove();
    const channel = new BoardRefreshChannel();
    const next = jest.fn();
    const failure = Promise.reject(Error('Async refresh failed'));
    void failure.catch(() => {});
    function Failing() { useBoardRefresh(() => failure); return null; }
    render(<BoardRefreshContext.Provider value={channel}><Failing /></BoardRefreshContext.Provider>);
    channel.subscribe(next);
    await act(async () => { channel.emit(); });
    expect(next).toHaveBeenCalledTimes(1);
    expect(renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message)).toEqual(['Error: Async refresh failed']);
});
