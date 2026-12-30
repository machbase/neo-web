// Only running work holds keys. A waiter owns nothing, even if its URL list
// is the reverse of another panel's. Aborting a waiter drops its subscription.
type Key = object | string;
const held = new Map<Key, AbortSignal>();

function waitForRelease(owner: AbortSignal, signal: AbortSignal) {
    return new Promise<void>(resolve => {
        const wake = () => {
            owner.removeEventListener('abort', wake);
            signal.removeEventListener('abort', wake);
            resolve();
        };
        owner.addEventListener('abort', wake);
        signal.addEventListener('abort', wake);
    });
}

export async function withVisualizationLease(
    keys: Key[],
    signal: AbortSignal,
    work: (beginPaint: () => void) => Promise<void>,
) {
    while (!signal.aborted) {
        const conflict = keys.find(key => held.has(key));
        if (conflict !== undefined) {
            await waitForRelease(held.get(conflict)!, signal);
            continue;
        }
        const owner = new AbortController();
        for (const key of keys) held.set(key, owner.signal);
        const release = () => {
            if (owner.signal.aborted) return;
            for (const key of keys) held.delete(key);
            owner.abort();
        };
        // Fetch is abortable. Once paint can insert a native script, ownership
        // must survive React cleanup and even tag detachment until load/error.
        signal.addEventListener('abort', release);
        const beginPaint = () => signal.removeEventListener('abort', release);
        try {
            await work(beginPaint);
        } finally {
            beginPaint();
            release();
        }
        return;
    }
}

// Mark the response before React commits and renew the start time when
// a previously hidden visualization starts loading its assets again.
export function markAssetPending(element: HTMLElement, request: number) {
    element.dataset.chartAssetPending = String(request);
    element.dataset.chartAssetStartedAt = String(performance.now());
}
