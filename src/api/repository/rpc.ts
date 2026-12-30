/**
 * JSON-RPC 2.0 primitive for the neo-web transport layer.
 *
 * Two transports are supported, picked per call site (no auto-fallback):
 * - WebSocket (`callJsonRpc`): bidirectional / streaming methods such as `lsp.*`.
 *   The WS caller is registered by WebSocketContext via `setJsonRpcWebSocketCaller`.
 *   If it isn't registered or the socket is not connected, `callJsonRpc` rejects
 *   with `RpcTransportError` — there is intentionally NO REST fallback.
 * - HTTP (`callHttpRpc`): one-shot req/resp methods (POST `/web/api/rpc`).
 *   Reuses the shared axios instance (Bearer auth, X-Console-Id, 401 reLogin).
 *
 * React callers should route through `useRpc()` (see `@/context/RpcContext`),
 * which picks the transport by method prefix. The module-level primitive remains
 * for non-React call sites (e.g. monaco editor provider callbacks).
 */

import axios from 'axios';
import { getFileRequestFailureDetails } from '@/utils/fileRequestResult';
import request from '@/api/core';
import { resMessage } from '@/utils/resMessage';

export interface JsonRpcError {
    code: number;
    message: string;
}

export interface JsonRpcRequest {
    jsonrpc: '2.0';
    id: number;
    method: string;
    params: any[];
}

export interface JsonRpcResponse<T> {
    jsonrpc: '2.0';
    id: number;
    result?: T;
    error?: JsonRpcError;
}

/** Keep the repository-specific response shape. Only a missing message calls for a
 * localized explanation. A server can send the exact same words as the fallback. */
export function rpcFailure<T extends object>(response: JsonRpcResponse<unknown>, encode: (reason: string) => T) {
    const error = response?.error;
    if (!error) return null;
    if (error.message) return encode(error.message);
    return { ...encode(`JSON-RPC error ${error.code}`), rpcErrorCode: error.code };
}

/**
 * Why a read failed, or null when it answered. The api core RESOLVES with the axios error (network failure) or
 * the error response (HTTP error) instead of rejecting, so a body that is not JSON-RPC is a failed read, not an
 * empty list (issue #1570 F-29).
 */
export function rpcReadFailure<T extends object>(response: JsonRpcResponse<unknown>, encode: (reason: string) => T, fallback = '') {
    const error = rpcFailure(response, encode);
    if (error || response?.jsonrpc === '2.0') return error;
    const reason = resMessage(response, (response as { message?: string } | undefined)?.message || '');
    // Preserve server messages verbatim, even when they match the local fallback.
    return reason ? encode(reason) : { ...encode(fallback), fallbackUsed: true };
}

export interface JsonRpcOptions {
    signal?: AbortSignal;
}

/**
 * Thrown when the JSON-RPC request cannot be transported over WebSocket:
 * - WebSocket caller not registered yet
 * - Socket not connected / readyState !== OPEN
 * - Socket closed while the request was pending (onclose)
 * - Request timed out before a response was received
 *
 * This deliberately does NOT cover AbortSignal cancellation — that surfaces
 * as a DOMException-like `AbortError` to align with fetch() semantics.
 */
export class RpcTransportError extends Error {
    constructor(message: string, readonly issue?: { kind: 'caller-unregistered'; method: string }) {
        super(message);
        this.name = 'RpcTransportError';
    }
}

export type JsonRpcWebSocketCaller = (
    rpcRequest: JsonRpcRequest,
    signal?: AbortSignal
) => Promise<JsonRpcResponse<unknown>>;

let sRpcId = 0;
let sWebSocketCaller: JsonRpcWebSocketCaller | null = null;

const nextRpcId = () => {
    sRpcId += 1;
    return sRpcId;
};

/**
 * Register the WebSocket-backed JSON-RPC caller. Returns a cleanup function
 * that unregisters the caller if it has not already been replaced.
 *
 * Only `WebSocketContext` should call this. Tests may register a stub.
 */
export const setJsonRpcWebSocketCaller = (caller: JsonRpcWebSocketCaller | null) => {
    sWebSocketCaller = caller;
    return () => {
        if (sWebSocketCaller === caller) {
            sWebSocketCaller = null;
        }
    };
};

/**
 * Issue a JSON-RPC 2.0 request over WebSocket. WS-only — no REST fallback.
 *
 * Throws:
 * - `RpcTransportError` if the WebSocket caller is not registered.
 * - `RpcTransportError` if the socket is not connected or closes during the call.
 * - An `AbortError` if the caller-supplied `signal` is aborted.
 */
/**
 * Attach the failing RPC method to an error so the method stays identifiable even
 * when the async rejection stack is all-anonymous (every call funnels through the
 * generic primitives below). Sets `error.rpcMethod` and prefixes `[rpc:<method>]`.
 * Named wrappers SHOULD still be the public API (stack-frame traceability), but this
 * guarantees the method is recoverable from the error object alone.
 */
type RpcTaggedError = Error & {
    rpcMethod?: string;
    rpcRawMessage?: string;
    fallbackUsed?: boolean;
};

/** Extract the user-facing transport failure reason without the internal `[rpc:<method>]` diagnostic prefix. */
export const getRpcTransportFailure = (error: unknown): { reason: string; fallbackUsed?: boolean } => {
    if (error instanceof Error) {
        const tagged = error as RpcTaggedError;
        return {
            reason: tagged.rpcRawMessage ?? error.message,
            ...(tagged.fallbackUsed !== undefined && { fallbackUsed: tagged.fallbackUsed }),
        };
    }
    return { reason: String(error) };
};

/** List reads keep the transport message and its origin for the localized side panel. */
export const rpcCatchFailure = (error: unknown) => ({
    success: false, ...getRpcTransportFailure(error), elapse: '', data: [],
});

const tagRpcError = (error: unknown, method: string): never => {
    if (error instanceof Error) {
        const tagged = error as RpcTaggedError;
        tagged.rpcMethod = method;
        if (!error.message.startsWith('[rpc:')) {
            tagged.rpcRawMessage ??= error.message;
            error.message = `[rpc:${method}] ${error.message}`;
        }
    }
    throw error;
};

export const callJsonRpc = async <T>(
    method: string,
    params: any[],
    options?: JsonRpcOptions
): Promise<JsonRpcResponse<T>> => {
    try {
        if (options?.signal?.aborted) {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            throw error;
        }

        if (!sWebSocketCaller) {
            throw new RpcTransportError('WebSocket JSON-RPC caller is not registered', { kind: 'caller-unregistered', method });
        }

        const rpcRequest: JsonRpcRequest = {
            jsonrpc: '2.0',
            id: nextRpcId(),
            method,
            params,
        };

        return (await sWebSocketCaller(rpcRequest, options?.signal)) as JsonRpcResponse<T>;
    } catch (e) {
        return tagRpcError(e, method);
    }
};

/**
 * Issue a JSON-RPC 2.0 request over HTTP POST `/web/api/rpc`.
 *
 * For one-shot req/resp methods. Reuses the shared axios instance so Bearer auth,
 * X-Console-Id, 401 reLogin, and timeouts behave exactly like other REST calls.
 *
 * Most callers should use `rpcCall` (transport-agnostic) instead. Direct use is
 * fine when the caller has a strong reason to bypass routing (e.g. testing).
 */
export const callHttpRpc = async <T>(
    method: string,
    params: any[],
    signal?: AbortSignal
): Promise<JsonRpcResponse<T>> => {
    const rpcRequest: JsonRpcRequest = {
        jsonrpc: '2.0',
        id: nextRpcId(),
        method,
        params,
    };
    // NOTE: the shared axios core (src/api/core) response interceptor already
    // unwraps successful responses to `response.data`, so `request.post` resolves
    // to the JSON-RPC body itself — do NOT read `.data` again (that yields undefined).
    try {
        const response = await request.post('/api/rpc', rpcRequest, { signal });
        const failure = getFileRequestFailureDetails(response);
        if (failure) {
            throw Object.assign(new Error(failure.reason), { fallbackUsed: failure.fallbackUsed });
        }
        return response as unknown as JsonRpcResponse<T>;
    } catch (e) {
        if (!axios.isCancel(e) && axios.isAxiosError(e) && e.code !== 'ERR_CANCELED') {
            const failure = getFileRequestFailureDetails(e.response ?? e);
            if (failure) {
                const tagged = e as RpcTaggedError;
                tagged.rpcRawMessage = failure.reason;
                tagged.fallbackUsed = failure.fallbackUsed;
                e.message = failure.reason;
            }
        }
        return tagRpcError(e, method);
    }
};

/**
 * Methods that MUST go over WebSocket. Membership requires a concrete reason:
 * server push, streaming response, or session-bound state. Keep the list small
 * and explicit so transport choice stays auditable from a single location.
 */
const WS_METHOD_PREFIXES = ['lsp.'];
const WS_METHOD_EXACT = new Set<string>([
    // 'bridge.query',  // register here once a streaming-cursor RPC is added
]);

const isWsMethod = (method: string): boolean => {
    if (WS_METHOD_EXACT.has(method)) return true;
    return WS_METHOD_PREFIXES.some((prefix) => method.startsWith(prefix));
};

/**
 * Transport-agnostic JSON-RPC entry point. Routes to WS or HTTP based on the
 * method name (see `WS_METHOD_PREFIXES` / `WS_METHOD_EXACT` above).
 *
 * Callers — both React components and non-React (monaco provider) callbacks —
 * should prefer this over `callJsonRpc` / `callHttpRpc` so the transport choice
 * stays in one place. If the backend later moves a method to a different
 * transport, only the WS_METHOD_* lists above need to change.
 */
export const rpcCall = async <T>(
    method: string,
    params: any[],
    signal?: AbortSignal
): Promise<JsonRpcResponse<T>> => {
    if (isWsMethod(method)) {
        return await callJsonRpc<T>(method, params, { signal });
    }
    return await callHttpRpc<T>(method, params, signal);
};

/**
 * Method-name registry for JSON-RPC calls.
 *
 * Use these constants instead of bare strings so transport routing (see
 * `WS_METHOD_*` above) and call sites stay in sync. Categories follow the
 * backend dot-namespace; new categories are added per RPC migration wave.
 *
 * `lsp.*` (WS) was migrated in #1307. New categories such as server/session/proxy/service
 * are added as #1334 phase 6 scaffolding (reads first). Migration categories like
 * bridge/timer/key are added per wave (`.notion-plan/3681efd3`).
 */
export const RpcMethod = {
    lsp: {
        diagnostics: 'lsp.diagnostics',
        completion: 'lsp.completion',
        hover: 'lsp.hover',
        signature: 'lsp.signature',
        metadata: 'lsp.metadata',
    },
    markdown: {
        render: 'markdown.render',
    },
    sshkey: {
        list: 'sshkey.list',
        add: 'sshkey.add',
        delete: 'sshkey.delete',
    },
    bridge: {
        list: 'bridge.list',
        get: 'bridge.get',
        add: 'bridge.add',
        delete: 'bridge.delete',
        test: 'bridge.test',
        exec: 'bridge.exec',
        query: 'bridge.query',
        result: {
            fetch: 'bridge.result.fetch',
            close: 'bridge.result.close',
        },
    },
    sql: {
        split: 'sql.split',
    },
    shell: {
        list: 'shell.list',
        add: 'shell.add',
        copy: 'shell.copy',
        update: 'shell.update',
        delete: 'shell.delete',
    },
    // `schedule.*` was split into `timer.*` / `subscriber.*` (neo-server PR #474) and the old
    // namespace was REMOVED in the same commit — there is no overlap window, so nothing here may
    // fall back to it. Every method below addresses an entry by its numeric `id`, not its name:
    // passing a name string fails with `-32602 unmarshal to int64`.
    timer: {
        list: 'timer.list',
        get: 'timer.get',
        add: 'timer.add',
        update: 'timer.update',
        delete: 'timer.delete',
        start: 'timer.start',
        stop: 'timer.stop',
    },
    subscriber: {
        list: 'subscriber.list',
        get: 'subscriber.get',
        add: 'subscriber.add',
        update: 'subscriber.update',
        delete: 'subscriber.delete',
        start: 'subscriber.start',
        stop: 'subscriber.stop',
    },
    key: {
        list: 'key.list',
        generate: 'key.generate',
        delete: 'key.delete',
    },
    token: {
        list: 'token.list',
        generate: 'token.generate',
        delete: 'token.delete',
    },
    server: {
        info: { get: 'server.info.get' },
        certificate: { get: 'server.certificate.get' },
        shutdown: 'server.shutdown',
    },
    service: {
        port: { list: 'service.port.list' },
    },
    session: {
        list: 'session.list',
        kill: 'session.kill',
        stat: 'session.stat',
        limit: { get: 'session.limit.get', set: 'session.limit.set' },
    },
    proxy: {
        register: 'proxy.register',
        unregister: 'proxy.unregister',
        list: 'proxy.list',
        get: 'proxy.get',
    },
    vizspec: {
        render: 'vizspec.render',
        export: 'vizspec.export',
    },
    httpDebug: {
        set: 'http.debug.set',
    },
} as const;

/**
 * Test-only helper to reset the module-local state between cases.
 * Production code MUST NOT use this.
 */
export const __resetJsonRpcStateForTests = () => {
    sRpcId = 0;
    sWebSocketCaller = null;
};
