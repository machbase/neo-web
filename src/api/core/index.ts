import axios, { AxiosError, AxiosResponse } from 'axios';
import { reLogin } from '@/api/repository/login';
import { isImage } from '@/utils';
import { parseArrayJsonLosslessly } from '@/utils/arrayValue';
import { RASTER_IMAGE_EXTENSIONS } from '@/utils/fileName';
import { getRequestSession } from './requestSession';

declare module 'axios' {
    interface AxiosRequestConfig<D = any> {
        /** Pure file/owner guard, checked again before authentication replay. */
        canRetryFileRequest?: () => boolean;
    }
}

const assertCurrentSession = (session: number) => {
    if (session !== getRequestSession()) throw new axios.CanceledError('Login session changed.');
};

// Define custom type for headers
interface CustomHeaders {
    [key: string]: any;
}

// Create an axios instance
const baseURL = '/web';
const request = axios.create({
    baseURL: baseURL,
    headers: {
        'Content-Type': 'application/json',
    },
});

// Request interceptor
request.interceptors.request.use(
    (config: any) => {
        config.loginSession ??= getRequestSession();
        assertCurrentSession(config.loginSession);
        const sHeaders = config.headers as CustomHeaders;
        const sUrlSplit = config.url?.split('?');
        const sFileOption = sUrlSplit[0].indexOf('/api/files');
        const sFileImg = isImage(sUrlSplit[0]);
        // Detect directory-creation POSTs to /api/files/.../ (trailing slash)
        const isFilesApi = sUrlSplit[0].startsWith('/api/files');
        const endsWithSlash = sUrlSplit[0].endsWith('/');
        const isGitClone = Boolean(config?.data?.url);
        const isDirCreationPost = isFilesApi && endsWithSlash && config.method === 'post' && !isGitClone;
        // Determine target file extension by the last segment only
        const pathSegments = sUrlSplit[0].split('/').filter(Boolean);
        const lastSegment = pathSegments[pathSegments.length - 1] || '';
        const lastDot = lastSegment.lastIndexOf('.');
        const lastExt = lastDot !== -1 ? lastSegment.slice(lastDot + 1).toLowerCase() : '';
        const sViewMode = window.location.pathname.includes('/web/ui/view') || window.location.pathname.includes('/web/ui/board');
        // const sDshFetch = config.url.includes('/api/tql/dsh');
        const sDshFetch = config.url.match(/\/api\/tql\/dsh$/gm);
        // const sTazFetch = config.url.includes('/api/tql/taz');
        const sTazFetch = config.url.match(/\/api\/tql\/taz$/gm);
        const sPkgFetch = config.url.match(/\/api\/tql\/pkg$/gm);

        const sCheckConsoleNone = config.headers?.['X-Console-Log-Level']?.toUpperCase() === 'NONE';

        if (
            !sTazFetch &&
            !sDshFetch &&
            !sPkgFetch &&
            !config.url.includes('login') &&
            !config.url.includes('logout') &&
            !config.url.includes('relogin') &&
            !config.url.includes('check') &&
            !sViewMode &&
            !sCheckConsoleNone
        ) {
            sHeaders['X-Console-Id'] = localStorage.getItem('consoleId');
        }

        if (sDshFetch || sTazFetch || sPkgFetch) config.url = '/api/tql';
        if (sTazFetch || sPkgFetch) sHeaders['X-Console-Id'] = `"${localStorage.getItem('consoleId')}, console-log-level=NONE"`;

        if (config.url.includes('/api/files') && config.method === 'put') {
            sHeaders['Content-Type'] = 'application/json';
        }

        if (sFileImg) {
            config.responseType = 'arraybuffer';
        }
        // Only apply file Content-Type overrides for actual file uploads
        if (!isDirCreationPost && config.method === 'post') {
            // Every text extension the URL download can store (SERVER_FILE_EXTENSIONS) needs a non-JSON Content-Type:
            // under the instance default 'application/json' axios JSON.stringify()s a string body
            // ("print(1)\n" → "\"print(1)\\n\"") and the file is saved as a quoted JSON literal.
            // .json too: editor text that is not strict JSON (trailing comma, comments, JSON Lines) was quoted the same
            // way, and text that is JSON was trimmed. An object body is still serialized by axios either way.
            if (['taz', 'wrk', 'dsh', 'json', 'sql', 'tql', 'md', 'markdown', 'csv', 'txt', 'py', 'sh'].includes(lastExt)) {
                sHeaders['Content-Type'] = 'text/plain';
            } else if (lastExt === 'html' || lastExt === 'htm') {
                sHeaders['Content-Type'] = 'text/html';
            } else if (lastExt === 'css') {
                sHeaders['Content-Type'] = 'text/css';
            } else if (lastExt === 'js' || lastExt === 'mjs') {
                sHeaders['Content-Type'] = 'text/javascript';
            } else if (lastExt === 'svg') {
                sHeaders['Content-Type'] = 'image/svg+xml';
            } else if (RASTER_IMAGE_EXTENSIONS.includes(lastExt)) {
                sHeaders['Content-Type'] = 'application/octet-stream';
            }
        }
        // Only treat as file GET when path does not denote a directory (no trailing slash)
        // Raw-text files are judged by the last segment's extension, case-insensitively (same rule as validateName).
        if (sFileOption !== -1 && ['sql', 'tql', 'taz', 'dsh', 'wrk'].includes(lastExt) && config.method === 'get' && !endsWithSlash) {
            config.transformResponse = function (data: any) {
                return data;
            };
            sHeaders['Content-Type'] = 'text/plain';
        }
        if (config.url === '/api/tql') {
            sHeaders['Content-Type'] = 'text/plain';
            config.responseType = 'text';
        }
        if (config.preserveArrayNumbers === true) {
            config.responseType = 'text';
            config.transformResponse = [(data: string) => data];
        }

        if (sHeaders && config.url !== `${baseURL}/api/login` && config.url !== `${baseURL}/api/login`) {
            const accessToken = localStorage.getItem('accessToken');
            if (accessToken) {
                sHeaders.Authorization = `Bearer ${accessToken}`;
            }
        }

        if (config.url.includes('/api/files') && config?.data?.url && config.method === 'post') {
            sHeaders['Content-Type'] = 'application/json';
        }

        if (config.url.includes('/api/license') && config.method === 'post') {
            sHeaders['Content-Type'] = 'multipart/form-data';
        }

        return config;
    },
    (error: AxiosError) => {
        throw error;
    },
    // Capture the login before another action can log out in the same turn.
    { synchronous: true }
);
const isJsonString = (aString: string) => {
    try {
        const json = JSON.parse(aString);
        return typeof json === 'object';
    } catch {
        return false;
    }
};
const sTqlFilePattern = /^\/api\/tql\/.*\.tql/;
// Singleton reLogin promise to prevent concurrent refresh calls
let reLoginPromise: { session: number; promise: Promise<any> } | null = null;
// Prevent duplicate session-expired notices
export type SessionExpiredReason = 'session-expired' | 'unable-to-connect';
let isSessionExpired = false;
let isUserInitiatedLogout = false;
let sessionExpiredHandler: ((reason: SessionExpiredReason) => void) | undefined;

export const setUserInitiatedLogout = (value: boolean) => {
    isUserInitiatedLogout = value;
};

export const getUserInitiatedLogout = () => isUserInitiatedLogout;

export const setSessionExpiredHandler = (handler?: (reason: SessionExpiredReason) => void) => {
    sessionExpiredHandler = handler;
};

export const notifySessionExpired = (reason: SessionExpiredReason = 'session-expired') => {
    if (isUserInitiatedLogout) return;
    if (isSessionExpired) return;
    isSessionExpired = true;
    sessionExpiredHandler?.(reason);
    setTimeout(() => {
        isSessionExpired = false;
    }, 3000);
};

export const executeReLogin = async (): Promise<any> => {
    const session = getRequestSession();
    if (reLoginPromise?.session === session) return reLoginPromise.promise;

    const promise = reLogin()
        .then((res: any) => {
            assertCurrentSession(session);
            if (res?.success) {
                localStorage.setItem('accessToken', res.accessToken);
                localStorage.setItem('refreshToken', res.refreshToken);
            }
            return res;
        })
        .finally(() => {
            if (reLoginPromise?.promise === promise) reLoginPromise = null;
        });

    reLoginPromise = { session, promise };
    return promise;
};

// Response interceptor
request.interceptors.response.use(
    (response: AxiosResponse) => {
        if ((response.config as any).preserveArrayNumbers === true) {
            const parsed = typeof response.data === 'string' ? parseArrayJsonLosslessly(response.data) : response.data;
            return response.config.url === '/api/tql' ? { ...response, data: parsed } : parsed;
        }
        if (sTqlFilePattern.test(response.config.url as string) && response.config.method === 'get') return response;
        if (response.config.url === '/api/tql') {
            if (isJsonString(response.data)) {
                response.data = JSON.parse(response.data);
                return response;
            } else return response;
        }
        const res = response.data;

        // do something with respones
        return res;
    },
    async (error: any) => {
        if (axios.isCancel(error) || error?.code === 'ERR_CANCELED') {
            return Promise.reject(error);
        }

        let sData;
        if (error.response && error.response.status === 401) {
            const session = error.config.loginSession;
            const canRetry = () => session === getRequestSession() && (error.config.canRetryFileRequest?.() ?? true);
            // The server has finished this request. Cancel its authentication
            // retry on logout without discarding the original completion response.
            if (!canRetry()) return error.response;
            if (error.response.config.url !== `/api/relogin`) {
                let sRefresh: any;
                try { sRefresh = await executeReLogin(); }
                catch (refreshError) {
                    if (!canRetry()) return error.response;
                    throw refreshError;
                }
                if (!canRetry()) return error.response;

                if (sRefresh?.success) {
                    if (error.response.config.url !== `/api/login`) {
                        sData = request(error.config);
                    } else {
                        return error.response;
                    }
                } else {
                    notifySessionExpired();
                    if (!isUserInitiatedLogout) window.dispatchEvent(new Event('logoutEvent'));
                    return error.response;
                }
            } else {
                return error.response;
            }
            if (sData) {
                return sData;
            }
            return error.response;
        }
        if (error.response && error.response.status !== 401) {
            return error.response;
        }
        // Network error (server unreachable)
        if (!error.response) {
            return error;
        }
    }
);

export default request;
