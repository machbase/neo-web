import request from '@/api/core';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { packageSession, requestPackageTql } from './packageSession';

test('switching sessions after queuing a job request stops it before the HTTP adapter sends it', async () => {
    const previous = request.defaults.adapter;
    // Queue one interceptor so the session change lands before dispatch.
    const queue = request.interceptors.request.use(async config => config);
    const send = jest.fn();
    request.defaults.adapter = send;
    try {
        const pending = requestPackageTql('job payload', {}, packageSession());
        invalidateRequestSession();
        await expect(pending).rejects.toThrow(/session changed/i);
        expect(send).not.toHaveBeenCalled();
    } finally { request.interceptors.request.eject(queue); request.defaults.adapter = previous; }
});
