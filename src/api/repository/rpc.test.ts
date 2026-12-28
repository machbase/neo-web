import { AxiosError } from 'axios';
import request from '@/api/core';
import {
    callHttpRpc,
    callJsonRpc,
    getRpcTransportFailure,
    setJsonRpcWebSocketCaller,
    RpcTransportError,
    JsonRpcRequest,
    JsonRpcResponse,
    __resetJsonRpcStateForTests,
} from './rpc';

describe('rpc.ts — WS-only JSON-RPC primitive', () => {
    beforeEach(() => {
        __resetJsonRpcStateForTests();
    });

    it('throws RpcTransportError when no WebSocket caller is registered', async () => {
        await expect(callJsonRpc('foo', [])).rejects.toBeInstanceOf(RpcTransportError);
    });

    it('passes a well-formed JsonRpcRequest to the registered caller and increments id', async () => {
        const calls: JsonRpcRequest[] = [];
        const caller = jest.fn(async (req: JsonRpcRequest): Promise<JsonRpcResponse<unknown>> => {
            calls.push(req);
            return { jsonrpc: '2.0', id: req.id, result: { ok: true } };
        });
        setJsonRpcWebSocketCaller(caller);

        const a = await callJsonRpc<{ ok: boolean }>('methodA', [1, 'x']);
        const b = await callJsonRpc<{ ok: boolean }>('methodB', []);

        expect(caller).toHaveBeenCalledTimes(2);
        expect(calls[0]).toEqual({ jsonrpc: '2.0', id: 1, method: 'methodA', params: [1, 'x'] });
        expect(calls[1]).toEqual({ jsonrpc: '2.0', id: 2, method: 'methodB', params: [] });
        expect(a.result).toEqual({ ok: true });
        expect(b.result).toEqual({ ok: true });
    });

    it('throws AbortError synchronously when signal is already aborted', async () => {
        const caller = jest.fn(async (): Promise<JsonRpcResponse<unknown>> => ({
            jsonrpc: '2.0',
            id: 0,
            result: null,
        }));
        setJsonRpcWebSocketCaller(caller);

        const controller = new AbortController();
        controller.abort();

        await expect(callJsonRpc('foo', [], { signal: controller.signal })).rejects.toMatchObject({
            name: 'AbortError',
        });
        expect(caller).not.toHaveBeenCalled();
    });

    it('cleanup function unregisters caller, restoring RpcTransportError behavior', async () => {
        const caller = jest.fn(async (req: JsonRpcRequest): Promise<JsonRpcResponse<unknown>> => ({
            jsonrpc: '2.0',
            id: req.id,
            result: null,
        }));
        const cleanup = setJsonRpcWebSocketCaller(caller);
        await callJsonRpc('foo', []);
        expect(caller).toHaveBeenCalledTimes(1);

        cleanup();

        await expect(callJsonRpc('foo', [])).rejects.toBeInstanceOf(RpcTransportError);
    });
});

describe('rpc.ts — HTTP JSON-RPC transport failures', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        __resetJsonRpcStateForTests();
    });

    it('tags network errors with [rpc:<method>] while preserving raw reason and fallbackUsed', async () => {
        jest.spyOn(request, 'post').mockResolvedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK') as any);
        const caught = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);
        expect(caught).toBeInstanceOf(Error);
        expect(caught.message).toBe('[rpc:sql.split] Network Error');
        expect(getRpcTransportFailure(caught)).toEqual({ reason: 'Network Error', fallbackUsed: false });
    });

    it('preserves fallbackUsed for empty HTTP 5xx vs explicit server reason', async () => {
        jest.spyOn(request, 'post')
            .mockResolvedValueOnce({ status: 503, statusText: '', headers: {}, data: '' } as any)
            .mockResolvedValueOnce({ status: 503, statusText: '', headers: {}, data: { reason: 'Request failed.' } } as any);
        const missing = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);
        const provided = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);
        expect(missing.message).toBe('[rpc:sql.split] Request failed.');
        expect(getRpcTransportFailure(missing)).toEqual({ reason: 'Request failed.', fallbackUsed: true });
        expect(provided.message).toBe('[rpc:sql.split] Request failed.');
        expect(getRpcTransportFailure(provided)).toEqual({ reason: 'Request failed.', fallbackUsed: false });
    });

    it('returns JSON-RPC error envelopes without throwing', async () => {
        const body = { jsonrpc: '2.0', id: 1, error: { code: -1, message: 'boom' } };
        jest.spyOn(request, 'post').mockResolvedValueOnce(body as any);
        await expect(callHttpRpc('sql.split', ['SELECT 1'])).resolves.toEqual(body);
    });

    it('extracts server reason and fallbackUsed when request.post directly rejects with AxiosError, while preserving CanceledError', async () => {
        const withReason = new AxiosError('Request failed with status code 503', 'ERR_BAD_RESPONSE', undefined, undefined, {
            status: 503,
            statusText: '',
            headers: {},
            config: {} as any,
            data: { reason: 'server says stop' },
        });
        const empty503 = new AxiosError('Request failed with status code 503', 'ERR_BAD_RESPONSE', undefined, undefined, {
            status: 503,
            statusText: '',
            headers: {},
            config: {} as any,
            data: '',
        });
        const netErr = new AxiosError('Network Error', 'ERR_NETWORK');
        const canceled = new AxiosError('canceled', AxiosError.ERR_CANCELED);
        jest.spyOn(request, 'post')
            .mockRejectedValueOnce(withReason)
            .mockRejectedValueOnce(empty503)
            .mockRejectedValueOnce(netErr)
            .mockRejectedValueOnce(canceled);

        const c1 = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);
        const c2 = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);
        const c3 = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);
        const c4 = await callHttpRpc('sql.split', ['SELECT 1']).catch((err) => err);

        expect(c1.message).toBe('[rpc:sql.split] server says stop');
        expect(getRpcTransportFailure(c1)).toEqual({ reason: 'server says stop', fallbackUsed: false });
        expect(c2.message).toBe('[rpc:sql.split] Request failed.');
        expect(getRpcTransportFailure(c2)).toEqual({ reason: 'Request failed.', fallbackUsed: true });
        expect(c3.message).toBe('[rpc:sql.split] Network Error');
        expect(getRpcTransportFailure(c3)).toEqual({ reason: 'Network Error', fallbackUsed: false });
        expect(c4.code).toBe(AxiosError.ERR_CANCELED);
    });
});
