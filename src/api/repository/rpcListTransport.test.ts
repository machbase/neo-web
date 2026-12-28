import { act, renderHook } from '@testing-library/react';
import { AxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import { RecoilRoot } from 'recoil';
import request from '@/api/core';
import { useSideRead } from '@/hooks/useSideRead';
import i18n from '@/i18n';
import { getBridge, getSubr } from './bridge';
import { getKeyList } from './key';
import { getTimer } from './timer';
import { getApiTokens } from './token';

const adapter = request.defaults.adapter;

afterEach(async () => {
    request.defaults.adapter = adapter;
    await act(async () => { await i18n.changeLanguage('en'); });
});

describe.each([
    ['bridge.list', getBridge, 'service-side.load-bridge.error'],
    ['subscriber.list', getSubr, 'workspace.controls.load-subscribers.error'],
    ['timer.list', getTimer, 'service-side.load-timer.error'],
    ['key.list', getKeyList, 'security-side.load-certificates.error'],
    ['token.list', getApiTokens, 'security-side.load-tokens.error'],
] as const)('%s over HTTP', (method, read, fallback) => {
    function failWith(reason?: string) {
        request.defaults.adapter = async config => {
            expect(config.url).toBe('/api/rpc');
            expect(JSON.parse(config.data).method).toBe(method);
            if (reason === undefined) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
            throw new AxiosError('Request failed with status code 500', AxiosError.ERR_BAD_RESPONSE, config, undefined, {
                config, status: 500, statusText: '', headers: {}, data: { success: false, reason },
            });
        };
    }

    test.each([
        ['network', undefined, 'Network Error'],
        ['server reason', 'boom', 'boom'],
        ['server reason equal to the fallback', 'Request failed.', 'Request failed.'],
        ['no server reason', '', 'Request failed.'],
    ] as const)('%s keeps the reason without internal diagnostics', async (_, reason, expected) => {
        failWith(reason);
        const result = await read();
        expect(result).toMatchObject({ success: false, reason: expected, data: [] });
        expect('fallbackUsed' in result && result.fallbackUsed === true).toBe(reason === '');
    });

    test('a local fallback follows the current language without replacing existing rows', async () => {
        failWith('');
        const apply = jest.fn();
        const { result } = renderHook(() => {
            const { t } = useTranslation();
            return useSideRead<unknown>(method, read, apply, t(fallback));
        }, { wrapper: RecoilRoot });
        await act(async () => { await result.current.reload(); });
        expect(result.current.error).toBe(i18n.t(fallback));
        const english = result.current.error;
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(result.current.error).toBe(i18n.t(fallback));
        expect(result.current.error).not.toBe(english);
        expect(apply).not.toHaveBeenCalled();
    });
});
