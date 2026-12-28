import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom'; //toBeInTheDocument() 를 사용하기 위해서 필요합니다!
import Login from './Login';
import i18n from '@/i18n';
import { postLogin, startAuthenticatedSession } from '@/api/repository/login';
import { getRequestSession } from '@/api/core/requestSession';

jest.mock('@/api/repository/login', () => ({ ...jest.requireActual('@/api/repository/login'), postLogin: jest.fn() }));
import { usePictureStore } from '@/design-system/theme';
const mockedUsedNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
    ...(jest.requireActual('react-router-dom') as any),
    useNavigate: () => mockedUsedNavigate,
}));

describe('Login Page', () => {
    beforeEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        jest.mocked(postLogin).mockReset();
        mockedUsedNavigate.mockClear();
        await act(async () => { await i18n.changeLanguage('en'); });
    });
    const success = { success: true, accessToken: 'new', refreshToken: 'refresh' } as const;
    const pendingLogin = () => {
        let finish!: () => void;
        const pending = new Promise<typeof success>(resolve => { finish = () => resolve(success); });
        jest.mocked(postLogin).mockReturnValue(pending);
        return finish;
    };
    it('shares one pending submission between click and Enter and opens the workspace once', async () => {
        const finish = pendingLogin();
        render(<Login />);
        const button = screen.getByTestId('login-submit');
        const before = getRequestSession();
        fireEvent.click(button);
        fireEvent.click(button);
        fireEvent.keyDown(screen.getByTestId('login-password-input'), { key: 'Enter' });
        await act(async () => finish());
        expect(postLogin).toHaveBeenCalledTimes(1);
        expect(mockedUsedNavigate.mock.calls).toEqual([['/']]);
        expect(getRequestSession()).toBe(before + 1);
        expect(localStorage.getItem('accessToken')).toBe('new');
    });
    it('opens home after sign-in when the browser blocks session storage', async () => {
        jest.mocked(postLogin).mockResolvedValue(success);
        const storage = jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
            throw new DOMException('Storage blocked', 'SecurityError');
        });
        try {
            render(<Login />);
            await act(async () => { fireEvent.click(screen.getByTestId('login-submit')); });
            expect(localStorage.getItem('accessToken')).toBe(success.accessToken);
            expect(localStorage.getItem('refreshToken')).toBe(success.refreshToken);
            expect(mockedUsedNavigate.mock.calls).toEqual([['/']]);
            expect(screen.queryByText(i18n.t('login.connection.error'))).toBeNull();
        } finally { storage.mockRestore(); }
    });
    it.each([{ isComposing: true }, { keyCode: 229 }])('lets the IME finish before submitting the final value (%p)', async composition => {
        const finish = pendingLogin();
        render(<Login />);
        const field = screen.getByTestId('login-username-input');
        fireEvent.input(field, { target: { value: 'A' } });
        fireEvent.compositionStart(field);
        const allowed = fireEvent.keyDown(field, { key: 'Enter', ...composition });
        fireEvent.compositionEnd(field);
        fireEvent.input(field, { target: { value: 'AB' } });
        fireEvent.click(screen.getByTestId('login-submit'));
        await act(async () => finish());
        expect(allowed).toBe(true);
        expect(jest.mocked(postLogin).mock.calls).toEqual([[{ loginName: 'AB', password: '' }]]);
        expect(mockedUsedNavigate).toHaveBeenCalledTimes(1);
    });
    it.each([null, 'prior'])('restores both tokens if the second write fails (previous login %p)', old => {
        if (old) {
            localStorage.setItem('accessToken', old);
            localStorage.setItem('refreshToken', 'old-refresh');
        }
        const session = getRequestSession();
        const set = Storage.prototype.setItem;
        const store = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
            if (key === 'refreshToken') throw new DOMException('full', 'QuotaExceededError');
            set.call(this, key, value);
        });
        try {
            expect(() => startAuthenticatedSession(success)).toThrow('full');
            expect(localStorage.getItem('accessToken')).toBe(old);
            expect(localStorage.getItem('refreshToken')).toBe(old && 'old-refresh');
            expect(getRequestSession()).toBe(session);
        } finally { store.mockRestore(); }
    });
    it('re-enables login after storage fills up and after navigation throws', async () => {
        jest.mocked(postLogin).mockResolvedValue(success);
        render(<Login />);
        const submit = () => act(async () => { fireEvent.click(screen.getByTestId('login-submit')); });
        const store = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
        try {
            await submit();
            expect(screen.getByText(i18n.t('login.connection.error'))).toBeInTheDocument();
            expect(localStorage.getItem('accessToken')).toBeNull();
            expect(mockedUsedNavigate).not.toHaveBeenCalled();
            mockedUsedNavigate.mockImplementationOnce(() => { throw new Error('navigation failed'); });
            await submit();
            await submit();
            await submit();
            expect(postLogin).toHaveBeenCalledTimes(3);
            expect(mockedUsedNavigate.mock.calls).toEqual([['/'], ['/']]);
            expect(localStorage.getItem('refreshToken')).toBe('refresh');
        } finally { store.mockRestore(); }
    });
    it('ignores a successful response after the login form has gone away', async () => {
        const finish = pendingLogin();
        const view = render(<Login />);
        fireEvent.keyDown(screen.getByTestId('login-username-input'), { key: 'Enter' });
        expect(postLogin).toHaveBeenCalledTimes(1);
        view.unmount();
        const before = getRequestSession();
        localStorage.setItem('accessToken', 'other');
        localStorage.setItem('rememberId', 'other');
        sessionStorage.setItem('view', '{"path":"/view/other.dsh"}');
        await act(async () => finish());
        expect(mockedUsedNavigate).not.toHaveBeenCalled();
        expect(getRequestSession()).toBe(before);
        expect(localStorage.getItem('accessToken')).toBe('other');
        expect(localStorage.getItem('rememberId')).toBe('other');
        expect(sessionStorage.getItem('view')).toBe('{"path":"/view/other.dsh"}');
    });
    it('accepts a retry after both a server refusal and a rejected request', async () => {
        jest.mocked(postLogin).mockResolvedValueOnce({ status: 404, data: { reason: 'wrong password' } })
            .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(success);
        render(<Login />);
        const submit = () => act(async () => { fireEvent.click(screen.getByTestId('login-submit')); });
        await submit();
        expect(screen.getByText('wrong password')).toBeInTheDocument();
        await submit();
        expect(screen.getByText(i18n.t('login.connection.error'))).toBeInTheDocument();
        await submit();
        expect(postLogin).toHaveBeenCalledTimes(3);
        expect(mockedUsedNavigate.mock.calls).toEqual([['/']]);
    });
    it('switches language without losing input and preserves the server error', async () => {
        (postLogin as jest.Mock).mockResolvedValue({ data: { reason: 'MACHCLI-ERR-2025' } });
        render(<Login />);
        fireEvent.input(screen.getByTestId('login-username-input'), { target: { value: 'user1' } });
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByPlaceholderText('사용자')).toHaveValue('user1');
        expect(screen.getByText('로그인')).toBeInTheDocument();
        expect(document.documentElement.lang).toBe('ko');
        expect(localStorage.getItem('neo-web.language')).toBe('ko');
        await act(async () => { fireEvent.click(screen.getByTestId('login-submit')); });
        expect(screen.getByText('MACHCLI-ERR-2025')).toBeInTheDocument();
    });

    it('render Login Page', () => {
        render(<Login />);
    });

    it('Remember User ID', () => {
        render(<Login />);
        expect(screen.getByText('Remember User ID')).toBeInTheDocument();
    });
});

describe('the sign-in picture follows the theme in use (the Theme Builder\'s state)', () => {
    const state = (aPicture?: string) =>
        JSON.stringify({
            v: 1,
            owner: 'neo-pkg-theme-builder',
            scheme: 'dark',
            theme: { pkg: '@local', stylesheet: 'night.css', label: 'Night' },
            set: { 'bg-primary': '#101010' },
            resolved: {},
            tokens: 'x',
            at: 1,
            ...(aPicture ? { loginImage: { picture: aPicture } } : {}),
        });
    let sKept: Map<string, unknown>;
    const sCreate = jest.fn((aBlob: Blob) => `blob:test/${aBlob.size}`);
    const sRevoke = jest.fn();
    beforeEach(() => {
        localStorage.setItem('experimentMode', 'true');
        sKept = new Map();
        usePictureStore({ get: async (k) => sKept.get(k), put: async (k, b) => void sKept.set(k, b), delete: async (k) => void sKept.delete(k) });
        Object.assign(URL, { createObjectURL: sCreate, revokeObjectURL: sRevoke });
    });
    afterEach(() => {
        usePictureStore(null);
        localStorage.clear();
    });

    it('shows no picture while it is read (the built-in one does not flash first), then the theme\'s, filling the page', async () => {
        localStorage.setItem('neo.theme.state', state('night'));
        sKept.set('night', new Blob([new Uint8Array(7)], { type: 'image/webp' }));
        const { unmount } = render(<Login />);
        const sImage = screen.getByTestId('login-bg-img');
        expect(sImage).not.toHaveAttribute('src');
        await waitFor(() => expect(sImage).toHaveAttribute('src', 'blob:test/7'));
        // a picture of any size fills the page without being stretched; the built-in one keeps its look
        expect(sImage).toHaveClass('login-bg-img--theme');
        unmount();
        expect(sRevoke).toHaveBeenCalledWith('blob:test/7');
    });

    it('shows the built-in picture when the theme\'s is gone', async () => {
        localStorage.setItem('neo.theme.state', state('night'));
        render(<Login />);
        const sImage = screen.getByTestId('login-bg-img');
        await waitFor(() => expect(sImage).toHaveAttribute('src'));
        expect(sImage.getAttribute('src')).not.toMatch(/^blob:/);
        expect(sImage).not.toHaveClass('login-bg-img--theme');
    });

    it('shows the built-in picture with experiment mode off, whatever the theme in use', () => {
        localStorage.removeItem('experimentMode');
        localStorage.setItem('neo.theme.state', state('night'));
        sKept.set('night', new Blob([new Uint8Array(7)], { type: 'image/webp' }));
        render(<Login />);
        expect(screen.getByTestId('login-bg-img').getAttribute('src') ?? '').not.toMatch(/^blob:/);
    });

    it('shows the built-in picture with no theme, or a theme without a picture', () => {
        render(<Login />);
        const sBuiltIn = screen.getByTestId('login-bg-img').getAttribute('src');
        expect(sBuiltIn).toBeTruthy();
        localStorage.setItem('neo.theme.state', state());
        render(<Login />);
        expect(screen.getAllByTestId('login-bg-img')[1].getAttribute('src')).toBe(sBuiltIn);
        expect(screen.getAllByTestId('login-bg-img')[1]).not.toHaveClass('login-bg-img--theme');
    });
});
