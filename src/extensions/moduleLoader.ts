type ImportModule = (url: string) => Promise<{ default?: unknown }>;
export type ModuleLoadResult =
    | { status: 'loaded'; url: string; definition: unknown }
    | { status: 'withdrawn'; url: undefined }
    | { status: 'error' | 'exhausted'; url: string; message: string };

function messageOf(error: unknown): string {
    try {
        if (error instanceof Error && typeof error.message === 'string' && error.message.trim()) return error.message;
        const text = String(error).trim();
        return text || 'Failed to load extension module.';
    } catch {
        return 'Failed to load extension module.';
    }
}

class RetryLimitError extends Error {
    constructor() {
        super('Extension retry limit reached. Save your changes and refresh the page to try again.');
    }
}

function isRetryLimitError(error: unknown): boolean {
    try {
        return error instanceof RetryLimitError;
    } catch {
        return false;
    }
}

function loadFailure(url: string, error: unknown): ModuleLoadResult {
    return { status: isRetryLimitError(error) ? 'exhausted' : 'error', url, message: messageOf(error) };
}

export function createModuleLoader(importModule: ImportModule) {
    const cache = new Map<string, ReturnType<ImportModule>>();
    const failures = new Map<string, number>();
    const MAX_RETRIES = 5;
    function load(url: string) {
        const cached = cache.get(url);
        if (cached) return cached;
        // All three browser engines cache a rejected ESM module record for the exact URL string.
        // After a confirmed failure, append a bounded retry query so recovery or manual retry can succeed.
        const attempt = failures.get(url) ?? 0;
        if (attempt > MAX_RETRIES) throw new RetryLimitError();
        const specifier = attempt > 0 ? `${url}?retry=${attempt}` : url;
        const pending = importModule(specifier).then(
            (mod) => {
                failures.delete(url);
                return mod;
            },
            (error) => {
                cache.delete(url);
                failures.set(url, attempt + 1);
                if (attempt === MAX_RETRIES) throw new RetryLimitError();
                throw error;
            },
        );
        cache.set(url, pending);
        return pending;
    }
    // Both URLs come from the common lookup, which verifies their install, path and full hash.
    return async (url: string, refreshUrl: () => Promise<string | undefined>): Promise<ModuleLoadResult> => {
        try {
            return { status: 'loaded', url, definition: (await load(url)).default };
        } catch (firstError) {
            let next: string | undefined;
            try {
                next = await refreshUrl();
            } catch (error) {
                return loadFailure(url, isRetryLimitError(firstError) ? firstError : error);
            }
            if (!next) return { status: 'withdrawn', url: undefined };
            if (next === url) return loadFailure(url, firstError);
            try {
                return { status: 'loaded', url: next, definition: (await load(next)).default };
            } catch (error) {
                return loadFailure(next, error);
            }
        }
    };
}

export const loadExtensionModule = createModuleLoader((url) => import(/* @vite-ignore */ url));
