import request from '@/api/core';

export async function workspaceApi<T>(path: string, method = 'GET', data?: unknown, signal?: AbortSignal): Promise<T> {
    const response: any = await request({ method, url: '/api/workspace/' + path, data, signal });
    if (!response?.success)
        throw new Error(
            response?.data?.reason ||
                response?.reason ||
                response?.message ||
                'Workspace service unavailable. Check the server version.',
        );
    return response.data as T;
}
