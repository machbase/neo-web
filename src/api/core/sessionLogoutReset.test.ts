import { AxiosError } from 'axios';
import request, { setSessionExpiredHandler, setUserInitiatedLogout } from './index';
import { startAuthenticatedSession } from '@/api/repository/login';

const originalAdapter = request.defaults.adapter;
const expired = jest.fn();
const logout = jest.fn();

beforeEach(() => {
    jest.useFakeTimers();
    setSessionExpiredHandler(expired);
    window.addEventListener('logoutEvent', logout);
});

afterEach(() => {
    window.removeEventListener('logoutEvent', logout);
    setSessionExpiredHandler();
    setUserInitiatedLogout(false);
    request.defaults.adapter = originalAdapter;
    localStorage.clear();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.clearAllMocks();
});

it('handles expiry immediately after signing in again and ignores a late 401 from the old login', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const refresh = jest.fn();
    request.defaults.adapter = async config => {
        if (config.url === '/api/relogin') {
            refresh(JSON.parse(config.data).refreshToken);
            return { config, data: { success: false }, headers: {}, status: 200, statusText: 'OK' };
        }
        if (config.url === '/old') await gate;
        throw new AxiosError('Unauthorized', AxiosError.ERR_BAD_REQUEST, config, undefined, {
            config, status: 401, statusText: 'Unauthorized', headers: {}, data: { reason: 'expired' },
        });
    };

    const old = request.get('/old');
    setUserInitiatedLogout(true);
    startAuthenticatedSession({ accessToken: 'new', refreshToken: 'new-refresh' });
    release();
    await old;
    expect(refresh).not.toHaveBeenCalled();
    expect(expired).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();

    await request.get('/current');
    expect(refresh.mock.calls).toEqual([['new-refresh']]);
    expect(expired).toHaveBeenCalledWith('session-expired');
    expect(logout).toHaveBeenCalledTimes(1);
});
