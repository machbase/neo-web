import request, { setUserInitiatedLogout } from '../core';
import { invalidateRequestSession, storeLoginTokens, type LoginTokens } from '../core/requestSession';
import type { AxiosRequestConfig } from 'axios';
import { cancelAllPendingFileWrites } from './fileWriteQueue';

export const getLogin = (options?: Pick<AxiosRequestConfig, 'signal' | 'canRetryFileRequest'>) => {
    return request({
        method: 'GET',
        url: '/api/check',
        ...options,
    });
};

type LoginResult =
    | (LoginTokens & { success: true; option?: { experimentMode?: boolean } })
    | { success?: false; status?: number; data?: { reason?: string } };

export const postLogin = (params: { loginName: string; password: string }) => {
    cancelAllPendingFileWrites();
    return request<unknown, LoginResult>({
        method: 'POST',
        url: '/api/login',
        data: params,
    });
};

// End requests issued while /login was pending. A late 401 from that
// window must not retry or expire the new login. Token refresh stays in-session.
export function startAuthenticatedSession(tokens: LoginTokens) {
    storeLoginTokens(tokens);
    invalidateRequestSession();
    setUserInitiatedLogout(false);
}

export const reLogin = async () => {
    return await request({
        method: 'POST',
        url: '/api/relogin',
        data: { refreshToken: localStorage.getItem('refreshToken') },
    });
};
export const getAdminName = async () => {
    return await request({
        method: 'POST',
        url: '/api/query',
        data: { q: 'select name from m$sys_users where user_id = 1' },
    });
};

export const logOut = async ({ sessionAlreadyEnded = false } = {}) => {
    if (!sessionAlreadyEnded) cancelAllPendingFileWrites();
    return await request({
        method: 'POST',
        url: '/api/logout',
        data: { refreshToken: localStorage.getItem('refreshToken') },
    });
};

export const chPasswd = async (aNewPasswd: string) => {
    const sData = await request({
        method: 'POST',
        url: '/api/chpasswd',
        data: { newPassword: aNewPasswd },
    });

    return sData;
};
