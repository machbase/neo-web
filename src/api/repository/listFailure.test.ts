// issue #1610 — the api core resolves (not rejects) with the axios error on a network failure and with the error
// response on an HTTP error. The side panels' lists read either as "none" (F-29 for bridges, the rest until here).
import { getBridge, getSubr } from './bridge';
import { getKeyList } from './key';
import { rpcCall } from './rpc';
import { getTimer } from './timer';
import { getApiTokens } from './token';

jest.mock('./rpc', () => ({ ...jest.requireActual('./rpc'), rpcCall: jest.fn() }));
const mockedRpcCall = rpcCall as jest.Mock;

describe.each([
    ['bridges', getBridge],
    ['timers', getTimer],
    ['certificates', getKeyList],
    ['tokens', getApiTokens],
    ['subscribers', getSubr],
])('%s', (aName, aRead) => {
    test.each([
        ['network failure', { name: 'AxiosError', message: 'Network Error' }, 'Network Error'],
        ['HTTP 500', { status: 500, statusText: 'Internal Server Error', data: { reason: 'boom' } }, 'boom'],
        ['JSON-RPC error', { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'refused' } }, 'refused'],
        ['no body', undefined, aName === 'bridges' ? '' : `Failed to load ${aName}`],
    ])('%s is a failure with its reason', async (_label, aRes, aReason) => {
        mockedRpcCall.mockResolvedValue(aRes);
        await expect(aRead()).resolves.toMatchObject({ success: false, reason: aReason });
    });

    test('keeps the original reason and origin of a thrown transport failure', async () => {
        mockedRpcCall.mockRejectedValue(Object.assign(new Error('[rpc:list] Request failed.'), {
            rpcRawMessage: 'Request failed.', fallbackUsed: true,
        }));
        await expect(aRead()).resolves.toMatchObject({ success: false, data: [], reason: 'Request failed.', fallbackUsed: true });
    });

    test('a JSON-RPC body with a null result is an empty list', async () => {
        mockedRpcCall.mockResolvedValue({ jsonrpc: '2.0', id: 1, result: null });
        await expect(aRead()).resolves.toMatchObject({ success: true, data: [] });
    });
});
