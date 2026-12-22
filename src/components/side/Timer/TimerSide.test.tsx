// issue #1610 — the timer panel says when its list is being read, empty or not read; its switch has a name
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getTimer } from '@/api/repository/timer';
import { TimerSide } from './index';

jest.mock('@/api/repository/timer', () => ({ getTimer: jest.fn(), getTimerItem: jest.fn(), sendTimerCommand: jest.fn() }));

const list = (...aNames: string[]) => ({ success: true, data: aNames.map((name, id) => ({ id, name, state: id ? 'STOP' : 'RUNNING' })) });
const mount = async (aShown = true) => {
    const view = (aOpen: boolean) => <TabsTestRoot>{aOpen && <TimerSide />}</TabsTestRoot>;
    const { rerender } = render(view(aShown));
    await act(async () => {});
    return (aOpen: boolean) => act(async () => rerender(view(aOpen)));
};
const refresh = () => act(async () => void fireEvent.click(screen.getByTestId('timer-refresh')));

beforeEach(() => (getTimer as jest.Mock).mockReset());

test('a first read that fails is not an empty list; Retry reads again', async () => {
    (getTimer as jest.Mock).mockResolvedValueOnce({ success: false, reason: 'boom', data: [] }).mockResolvedValueOnce(list());
    await mount();
    expect(screen.getByTestId('timer-load-error')).toHaveTextContent("Couldn't load · boom");
    expect(screen.queryByText('No timers')).not.toBeInTheDocument();

    await act(async () => void fireEvent.click(screen.getByTestId('timer-load-error-retry')));
    expect(screen.queryByTestId('timer-load-error')).not.toBeInTheDocument();
    expect(screen.getByText('No timers')).toBeInTheDocument();
});

test('a failed refresh keeps the rows, also in a panel opened again', async () => {
    (getTimer as jest.Mock).mockResolvedValueOnce(list('daily')).mockResolvedValue({ success: false, reason: 'boom', data: [] });
    const show = await mount();
    await refresh();
    expect(screen.getByTestId('timer-item-daily')).toBeInTheDocument();
    expect(screen.getByTestId('timer-load-error')).toHaveTextContent('Not refreshed · boom · as of');

    await show(false);
    await show(true);
    expect(screen.getByTestId('timer-item-daily')).toBeInTheDocument();
    expect(screen.getByTestId('timer-load-error')).toHaveTextContent('Not refreshed · boom · as of');
});

test('an earlier answer that comes late does not replace the later one', async () => {
    let release!: (aRes: unknown) => void;
    (getTimer as jest.Mock).mockReturnValueOnce(new Promise((aResolve) => (release = aResolve))).mockResolvedValueOnce(list('new'));
    await mount();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    await refresh();
    await act(async () => release(list('old')));
    expect(screen.getByTestId('timer-item-new')).toBeInTheDocument();
    expect(screen.queryByTestId('timer-item-old')).not.toBeInTheDocument();
});

test("the switch carries its timer's name and says what a click does", async () => {
    (getTimer as jest.Mock).mockResolvedValue(list('daily', 'weekly'));
    await mount();
    const tip = (aName: string) => screen.getByRole('checkbox', { name: aName }).closest('[data-tooltip-content]')?.getAttribute('data-tooltip-content');
    expect(screen.getByRole('checkbox', { name: 'Run daily' })).toBeChecked();
    expect(tip('Run daily')).toBe('Running. Click to stop');
    expect(tip('Run weekly')).toBe('Stopped. Click to start');
});
