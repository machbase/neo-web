import type { BlockNameFilter, ExtentRows } from '@/utils/dashboardTimeMinMax';
import type { ExtensionSurface } from '@/extensions/base/types';

export type QueryBlock = Readonly<Record<string, unknown>>;
export interface ChartReply {
    readonly data: unknown;
    readonly status?: number;
    readonly headers?: unknown;
    readonly success?: boolean;
    readonly diagnostic?: { readonly kind: string; readonly reason: string };
}
export type ScriptReply = ChartReply;

export interface BoardTransport {
    readonly getTqlChart: (tql: string, signal?: AbortSignal) => Promise<ChartReply>;
    readonly getTqlScripts: (filePath: string, signal?: AbortSignal) => Promise<ScriptReply>;
    readonly fetchBlockTimeMinMax: (block: QueryBlock, names?: BlockNameFilter, mode?: 'none' | 'board') => Promise<ExtentRows>;
}

export type BoardEnv = BoardTransport & (
    | { readonly surface: 'public'; readonly barMaxWidth?: undefined }
    | { readonly surface: Exclude<ExtensionSurface, 'public'>; readonly barMaxWidth: 50 }
);

export function createBoardEnv(surface: ExtensionSurface, transport: BoardTransport): BoardEnv {
    return surface === 'public' ? { ...transport, surface } : { ...transport, surface, barMaxWidth: 50 };
}

export type PublicRequest =
    | { readonly target: 'availability' | 'boardFile' | 'query' | 'chart' | 'scriptFile' | 'registry' | 'publicMarkdown' }
    | { readonly target: 'series' | 'nestedScript'; readonly mode: 'public' | 'saved' };

type RequestPlan = Readonly<{
    endpoint: '/db/tql' | '/db/query' | '/web/api/rpc';
    method: 'GET' | 'POST';
    transport: 'fetch' | 'generated' | 'publicRpc';
    headerRule: 'none' | 'acceptJson' | 'tqlJson' | 'publicRpc' | 'series' | 'savedSeries' | 'nestedBearer';
    credentials?: 'omit';
}>;

function unexpected(value: never): never {
    throw new Error('Unknown public request ' + String(value));
}

// Endpoints are base paths. The file and query adapters own escaping. The public RPC
// interceptor attaches a bearer token only when present. Generated live requests keep
// the series console + bearer headers and the nested SCRIPT bearer header respectively.
export function resolvePublicRequest(request: PublicRequest): RequestPlan {
    const tql = { endpoint: '/db/tql', method: 'POST', transport: 'fetch', headerRule: 'none' } as const;
    switch (request.target) {
        case 'availability': return tql;
        case 'boardFile': return { ...tql, method: 'GET' };
        case 'query': return { ...tql, endpoint: '/db/query', method: 'GET', headerRule: 'acceptJson' };
        case 'chart': return { ...tql, headerRule: 'tqlJson' };
        case 'scriptFile': return { ...tql, method: 'GET', headerRule: 'tqlJson' };
        case 'registry': return { ...tql, credentials: 'omit' };
        case 'publicMarkdown': return { ...tql, endpoint: '/web/api/rpc', transport: 'publicRpc', headerRule: 'publicRpc' };
        case 'series':
        case 'nestedScript': {
            const series = request.target === 'series';
            switch (request.mode) {
                case 'public': return { ...tql, transport: 'generated', headerRule: series ? 'series' : 'nestedBearer' };
                case 'saved': return { ...tql, transport: 'generated', headerRule: series ? 'savedSeries' : 'none' };
                default: return unexpected(request.mode);
            }
        }
        default: return unexpected(request);
    }
}
