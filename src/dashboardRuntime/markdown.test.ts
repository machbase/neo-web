import { rpcMarkdownRender as shared } from '@/public-dashboard/api/repository/api';
import { rpcMarkdownRender as authenticated } from '@/api/repository/markdown';
import publicRequest from '@/public-dashboard/api/core';
import request from '@/api/core';

jest.mock('@/public-dashboard/api/core', () => jest.fn());
jest.mock('@/api/core', () => ({ post: jest.fn() }));

describe.each([['public', shared, publicRequest], ['authenticated', authenticated, request.post]] as const)('%s Markdown RPC', (_, render, transport) => {
    const send = transport as jest.Mock;
    afterEach(() => send.mockReset());
    it.each([undefined, null, {}, '', { result: '' }, { result: 0 }, { result: null }, { status: 500, headers: {}, data: { result: 'wrong' } },
        { isAxiosError: true, message: 'offline' }, { error: { message: 'rpc error' }, result: 'wrong' }])('rejects %p', async value => {
        send.mockResolvedValueOnce(value);
        await expect(render('text', true, '/')).rejects.toThrow();
    });
    it('keeps rejections separate from a real string result', async () => {
        send.mockRejectedValueOnce(new Error('cancelled')).mockResolvedValueOnce({ result: '<div>text</div>' });
        await expect(render('text', true, '/')).rejects.toThrow(/cancelled/);
        await expect(render('text', true, '/')).resolves.toBe('<div>text</div>');
    });
});
