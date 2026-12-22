import i18n from '@/i18n';
// issue #1610 — the shell whose tab is open is marked, and a failed read is not an empty list
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { getLogin } from '@/api/repository/login';
import { ShellSide } from './index';

jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn() }));

const shell = (aId: string) => ({ id: aId, label: aId, type: 'term', icon: 'console', command: 'sh', attributes: [{ editable: true }] });
const mount = () => act(async () => void render(<TabsTestRoot><ShellSide /></TabsTestRoot>));

test('the empty shell list changes language after the first read', async () => {
    (getLogin as jest.Mock).mockResolvedValueOnce({ success: true, shells: [] });
    await mount();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('사용자 지정 셸이 없습니다')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('the open shell is the marked row', async () => {
    (getLogin as jest.Mock).mockResolvedValue({ success: true, shells: [shell('a'), shell('b')] });
    await mount();
    expect(screen.getByTestId('shell-item-b')).not.toHaveAttribute('aria-current');
    await act(async () => void fireEvent.click(screen.getByTestId('shell-item-b')));
    expect(screen.getByTestId('shell-item-b')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByTestId('shell-item-a')).not.toHaveAttribute('aria-current');
});

test.each([
    ['network failure', Object.assign(new Error('Network Error'), { isAxiosError: true }), 'Network Error'],
    ['HTTP 500', { status: 500, statusText: 'Internal Server Error', headers: {}, data: { success: false, reason: 'boom' } }, 'boom'],
])('%s says why', async (_label, aRes, aReason) => {
    (getLogin as jest.Mock).mockResolvedValue(aRes);
    await mount();
    expect(screen.getByTestId('shell-load-error')).toHaveTextContent(`Couldn't load · ${aReason}`);
    expect(screen.queryByText('No custom shells')).not.toBeInTheDocument();
});
