// F-46 / F-47: the public board's request layer refreshed the token once per 401 (four panels → four relogins), and a
// relogin that failed on the network left `undefined`, so reading `.success` threw and no "Session expired" showed.
jest.mock('@/api/repository/login', () => ({ reLogin: jest.fn() }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), success: jest.fn() } }));

import i18n from '@/i18n';
import { setSessionExpiredHandler } from '@/api/core';
import { registerSessionExpiredNotice } from '@/components/sessionExpiredNotice';
import { executeQuery } from '../repository/publicQuery';
import { AxiosError } from 'axios';
import { reLogin } from '@/api/repository/login';
import { Toast } from '@/design-system/components/Toast';
import request from './index';

const unauthorized = (aConfig: any) => {
    const sResponse = { status: 401, statusText: 'Unauthorized', headers: {}, config: aConfig, data: { success: false } };
    return Promise.reject(new AxiosError('401', 'ERR_BAD_REQUEST', aConfig, null, sResponse as any));
};

describe('public board request layer — expired token', () => {
    const sAdapter = (request as any).defaults.adapter;
    beforeEach(() => {
        registerSessionExpiredNotice();
    });
    afterEach(async () => {
        setSessionExpiredHandler(undefined);
        jest.useRealTimers();
        await i18n.changeLanguage('en');
        (request as any).defaults.adapter = sAdapter;
        jest.clearAllMocks();
        localStorage.clear();
    });

    it('panels that hit 401 together share one relogin and retry with its token', async () => {
        localStorage.setItem('accessToken', 'old');
        (reLogin as jest.Mock).mockImplementation(
            () => new Promise((aResolve) => setTimeout(() => aResolve({ success: true, accessToken: 'new', refreshToken: 'r2' }), 20))
        );
        const sSent: string[] = [];
        (request as any).defaults.adapter = async (aConfig: any) => {
            sSent.push(aConfig.headers.Authorization);
            if (aConfig.headers.Authorization === 'Bearer old') return unauthorized(aConfig);
            return { status: 200, statusText: 'OK', headers: {}, config: aConfig, data: { ok: aConfig.url } };
        };

        const sResults = await Promise.all([1, 2, 3, 4].map((aN) => request({ method: 'POST', url: '/api/rpc', data: { n: aN } })));

        expect(reLogin).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('accessToken')).toBe('new');
        expect(sSent.filter((aAuth) => aAuth === 'Bearer new')).toHaveLength(4);
        expect(sResults).toEqual([1, 2, 3, 4].map(() => ({ ok: '/api/rpc' })));
    });

    it('keeps anonymous queries on the public endpoint and preserves raw diagnostics in Korean mode', async () => {
        const originalFetch = global.fetch;
        const reason = 'MACHCLI-ERR-2056, Column name (MIN_TIME) not found.';
        global.fetch = jest.fn()
            .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ success: false, reason }) })
            .mockResolvedValueOnce({ ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({}) })
            .mockRejectedValueOnce(new Error('offline'));
        try {
            await i18n.changeLanguage('ko');
            expect(await executeQuery('select 1')).toEqual({ success: false, status: 500, data: { reason } });
            expect(global.fetch).toHaveBeenCalledWith('/db/query?q=select%201', { method: 'GET', headers: { Accept: 'application/json' } });
            expect(await executeQuery('select 2')).toMatchObject({ status: 401, data: { reason: 'Query failed: Unauthorized' } });
            expect(await executeQuery('select 3')).toMatchObject({ status: 500, data: { reason: 'Network error: Error: offline' } });
            expect(reLogin).not.toHaveBeenCalled();
            expect(Toast.error).not.toHaveBeenCalled();
        } finally {
            global.fetch = originalFetch;
            await i18n.changeLanguage('en');
        }
    });

    it.each(['en', 'ko'])('a failed relogin produces one session notice in %s', async (language) => {
        jest.useFakeTimers();
        await i18n.changeLanguage(language);
        localStorage.setItem('accessToken', 'old');
        // The editor's request layer resolves a network failure as the AxiosError itself.
        (reLogin as jest.Mock).mockResolvedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
        (request as any).defaults.adapter = async (aConfig: any) => unauthorized(aConfig);

        const sResults = await Promise.allSettled([1, 2, 3, 4].map((aN) => request({ method: 'POST', url: '/api/rpc', data: { n: aN } })));

        jest.runOnlyPendingTimers();
        expect(sResults.every((aResult) => aResult.status === 'fulfilled')).toBe(true);
        expect(Toast.error).toHaveBeenCalledTimes(1);
        expect(Toast.error).toHaveBeenCalledWith(language === 'ko' ? '세션이 만료되었습니다. 다시 로그인해 주세요.' : 'Session expired. Please log in again.', { content: expect.anything() });
    });
});
