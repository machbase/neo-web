import request from '../core';
import type { AxiosRequestConfig } from 'axios';
import { cancelAllPendingFileWrites } from './fileWriteQueue';

export const getLogin = (options?: Pick<AxiosRequestConfig, 'signal' | 'canRetryFileRequest'>) => {
    return request({
        method: 'GET',
        url: '/api/check',
        ...options,
    });
};

export const postLogin = (params: { loginName: string; password: string }) => {
    cancelAllPendingFileWrites();
    return request({
        method: 'POST',
        url: '/api/login',
        data: params,
    });
};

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
