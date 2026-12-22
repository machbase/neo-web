import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { detailFields } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { genApiToken, getApiTokens } from '@/api/repository/token';
import { CreateToken } from './createToken';

jest.mock('@/api/repository/token', () => ({ genApiToken: jest.fn(), getApiTokens: jest.fn() }));

const draft = { id: 'draft', type: 'token', path: '', panels: [], range_bgn: '', range_end: '', ...detailFields('TOKEN') };

function renderForm(initialName?: string) {
    render(
        <TabsTestRoot initialBoards={[draft]}>
            <CreateToken ownerTabId={draft.id} pInitialName={initialName} />
        </TabsTestRoot>
    );
}

test('keeps the token name and server error while the form is Korean', async () => {
    (genApiToken as jest.Mock).mockResolvedValue({ success: false, reason: 'MACHCLI-ERR-2025' });
    renderForm();
    fireEvent.change(screen.getByTestId('token-name'), { target: { value: '공장 API A' } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('새 토큰')).toBeInTheDocument();
    expect(screen.getByTestId('token-name')).toHaveValue('공장 API A');
    await act(async () => { fireEvent.click(screen.getByTestId('token-create-submit')); });
    expect(genApiToken).toHaveBeenCalledWith('공장 API A', 0);
    expect(screen.getByText('MACHCLI-ERR-2025')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});

test('keeps the issued test token exactly as returned after switching language', async () => {
    const fakeToken = 'FAKE.token_123';
    (genApiToken as jest.Mock).mockResolvedValue({ success: true, data: { id: 7, name: 'test', user: 'sys', token: fakeToken, hint: 'FAKE', createdAt: 1700000000, notAfter: 2000000000 } });
    (getApiTokens as jest.Mock).mockResolvedValue({ success: true, data: [] });
    renderForm('test');
    await act(async () => { fireEvent.click(screen.getByTestId('token-create-submit')); });
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText(fakeToken)).toBeInTheDocument();
    expect(screen.getByText('생성 일시')).toBeInTheDocument();
    expect(screen.getByText('마지막 사용')).toBeInTheDocument();
    expect(screen.getByText('FAKE')).toBeInTheDocument();
    expect(screen.getByText('test')).toBeInTheDocument();
    expect(screen.getByText('평문 토큰은 이 응답에서만 볼 수 있습니다. 목록에는 힌트만 남습니다.')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});

test('Korean expiration options keep their original selection values', async () => {
    renderForm('test');
    await act(async () => { await i18n.changeLanguage('ko'); });
    const mode = within(screen.getByTestId('token-expiration-mode'));
    fireEvent.click(mode.getByTestId('trigger'));
    fireEvent.click(mode.getByTestId('option-custom'));
    expect(screen.getByPlaceholderText('비워 두면 +10년')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(screen.getByPlaceholderText('empty = +10 years')).toBeInTheDocument();
});

test.each([true, false])('updates only a local token error on language change (local=%s)', async (local) => {
    (genApiToken as jest.Mock).mockClear().mockResolvedValue(local ? { success: false } : { success: false, reason: 'Failed to issue token' });
    renderForm('USER_TOKEN');
    await act(async () => { fireEvent.click(screen.getByTestId('token-create-submit')); });
    expect(screen.getByText('Failed to issue token')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(local ? '토큰을 발급하지 못했습니다' : 'Failed to issue token')).toBeInTheDocument();
        expect(screen.getByTestId('token-name')).toHaveValue('USER_TOKEN');
        expect(genApiToken).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
