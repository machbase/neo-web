import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { useToasterStore } from 'react-hot-toast';
import { Dialog, useBoardActive, useBoardRefresh, useBoardTime, usePanel, usePanelTime } from '@machbase/neo-web';
import { BoardActiveContext, BoardRefreshChannel, BoardRefreshContext } from './boardActivity';
import { BoardRangeContext, BoardTimeContext, TimeGroup } from './boardTime';
import { ExtensionPanelProvider } from './ExtensionPanelProvider';


test.each(['main', 'standalone', 'public', 'preview', 'Editor', 'Options'] as const)('body and footer inherit the %s panel and its board through the portal', mode => {
    const live = mode !== 'preview' && mode !== 'Editor' && mode !== 'Options';
    const surface = mode === 'Editor' || mode === 'Options' ? 'main' : mode;
    const group = new TimeGroup();
    group.setRange({ start: 2, end: 4 });
    const channel = new BoardRefreshChannel();
    const refresh = jest.fn();
    function Read({ name }: { name: string }) {
        useBoardRefresh(() => refresh(name));
        return <output>{[name, usePanel().panel.id, usePanel().surface, usePanelTime()?.range?.start ?? '-', useBoardTime()?.end, String(useBoardActive())].join('/')}</output>;
    }
    const view = render(<StrictMode><BoardRangeContext.Provider value={{ start: 3, end: 8 }}><BoardActiveContext.Provider value={false}>
        <BoardRefreshContext.Provider value={channel}><BoardTimeContext.Provider value={new Map([['p', { channel: group }]])}>
            <ExtensionPanelProvider panel={{ id: 'p' }} board={{}} surface={surface} timeEnabled={live}>
                <Dialog open onClose={jest.fn()} footer={<Read name="footer" />}><Read name="body" /></Dialog>
            </ExtensionPanelProvider>
        </BoardTimeContext.Provider></BoardRefreshContext.Provider>
    </BoardActiveContext.Provider></BoardRangeContext.Provider></StrictMode>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.parentNode?.parentNode).toBe(document.body);
    expect(view.container).not.toContainElement(dialog);
    for (const name of ['body', 'footer']) expect(within(dialog).getByText([name, 'p', surface, live ? 2 : '-', 8, 'false'].join('/'))).toBeVisible();
    act(() => channel.emit());
    expect(refresh.mock.calls.flat().sort()).toEqual(live ? ['body', 'footer'] : []);
    view.unmount();
    channel.emit();
    expect(refresh).toHaveBeenCalledTimes(live ? 2 : 0);
});

test('unmounting overlapping panels out of order restores scroll and removes document listeners', () => {
    const add = jest.spyOn(document, 'addEventListener');
    const remove = jest.spyOn(document, 'removeEventListener');
    const close = jest.fn();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'auto';
    try {
        const first = render(<Dialog open onClose={close} title="First" />);
        const second = render(<Dialog open onClose={close} title="Second" />);
        expect(document.body.style.overflow).toBe('hidden');
        expect(screen.getAllByRole('dialog')[1]).toContainElement(document.activeElement as HTMLElement);
        first.unmount();
        expect(document.body.style.overflow).toBe('hidden');
        second.unmount();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.body.style.overflow).toBe('auto');
        for (const [type, listener, options] of add.mock.calls.filter(([type]) => ['keydown', 'mousedown', 'pointerdown'].includes(type))) {
            expect(remove.mock.calls.some(call => call[0] === type && call[1] === listener && call[2] === options)).toBe(true);
        }
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(close).not.toHaveBeenCalled();
    } finally {
        add.mockRestore();
        remove.mockRestore();
        document.body.style.overflow = previous;
    }
});

test('a render failure stays in the dialog and its Close button works', () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    function Broken(): never { throw Error('dialog failed'); }
    function Panel() {
        const [open, setOpen] = useState(true);
        return <><span>Panel still here</span><Dialog open={open} onClose={() => setOpen(false)}><Broken /></Dialog></>;
    }
    try {
        render(<Panel />);
        expect(within(screen.getByRole('dialog')).getByText('dialog failed')).toBeVisible();
        fireEvent.click(screen.getByTestId('close-dialog'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByText('Panel still here')).toBeVisible();
    } finally { log.mockRestore(); }
});

test('switches, custom labels, action failures and reopening', () => {
    const fail = jest.fn(() => { throw Object.create(null); });
    const props = { title: 'Review', subtitle: 'Details', size: 'lg' as const, confirmLabel: 'Apply', cancelLabel: 'Back', onConfirm: fail, onClose: fail };
    const view = render(<Dialog {...props} open closeOnEsc={false} closeOnOverlayClick={false} showCloseButton={false} confirmDisabled />);
    expect(screen.getByRole('dialog')).toHaveClass('modal--lg');
    expect(screen.getByText('Details')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Close modal' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('modal-overlay'));
    expect(fail).not.toHaveBeenCalled();
    view.rerender(<Dialog {...props} open confirmLoading />);
    expect(screen.getByTestId('modal-footer').querySelector('button:disabled')).toBeInTheDocument();
    view.rerender(<Dialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    for (const action of ['Back', 'Close modal', 'Escape', 'overlay']) {
        if (action === 'Escape') fireEvent.keyDown(document, { key: action });
        else if (action === 'overlay') fireEvent.click(screen.getByTestId('modal-overlay'));
        else fireEvent.click(screen.getByRole('button', { name: action }));
        expect(screen.queryByRole('dialog')).toBeNull();
        view.rerender(<Dialog {...props} open={false} />);
        view.rerender(<Dialog {...props} open />);
    }
    expect(fail).toHaveBeenCalledTimes(5);
    expect(renderHook(() => useToasterStore()).result.current.toasts.map(item => item.message)).toEqual([
        ...Array(4).fill('Could not close the dialog.'), 'Could not confirm the dialog.',
    ]);
});

test('simultaneous nested dialogs expose accessible titles, stack child above parent, and Escape keeps focus in parent then restores trigger', async () => {
    function Nested() {
        const [parentOpen, setParentOpen] = useState(false);
        const [childOpen, setChildOpen] = useState(false);
        return (
            <>
                <button type="button" onClick={() => { setParentOpen(true); setChildOpen(true); }}>Open both</button>
                <Dialog open={parentOpen} onClose={() => setParentOpen(false)} title="SELECT TIME RANGE">
                    <input aria-label="Range input" defaultValue="10m" />
                    <Dialog open={childOpen} onClose={() => setChildOpen(false)} title="EVENT LIST">
                        <button type="button">Pick event</button>
                    </Dialog>
                </Dialog>
            </>
        );
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'auto';
    const getRects = jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    try {
        render(<Nested />);
        const opener = screen.getByRole('button', { name: 'Open both' });
        opener.focus();
        fireEvent.click(opener);
        const parentDialog = screen.getByRole('dialog', { name: 'SELECT TIME RANGE' });
        const childDialog = screen.getByRole('dialog', { name: 'EVENT LIST' });
        expect(childDialog).toContainElement(document.activeElement as HTMLElement);
        const overlays = screen.getAllByTestId('modal-overlay');
        expect(Number(overlays.find(o => o.contains(childDialog))!.style.zIndex)).toBeGreaterThan(100);
        expect(parentDialog).toBeVisible();

        // First Escape closes only the child dialog, keeping focus inside parent (never leaking to opener behind overlay).
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'EVENT LIST' })).toBeNull();
        expect(screen.getByRole('dialog', { name: 'SELECT TIME RANGE' })).toBeVisible();
        expect(screen.getByLabelText('Range input')).toHaveValue('10m');
        expect(document.body.style.overflow).toBe('hidden');
        await waitFor(() => expect(parentDialog).toContainElement(document.activeElement as HTMLElement));
        expect(opener).not.toHaveFocus();

        // Second Escape closes the parent, restores scroll, and returns focus to opener.
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.body.style.overflow).toBe('auto');
        await waitFor(() => expect(opener).toHaveFocus());
    } finally {
        getRects.mockRestore();
        document.body.style.overflow = previous;
    }
});
