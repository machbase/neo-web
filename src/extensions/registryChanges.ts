const CHANGE = 'neo.extensions.registry.changed';
const senderId = Math.random().toString(36);
type RegistryChange = 'publish' | 'unpublish' | 'delete';

export function listenForRegistryChanges(refresh: () => void): () => void {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANGE) : undefined;
    const onStorage = (event: StorageEvent) => { if (event.key === CHANGE) refresh(); };
    // WebKit lazily activates cross-tab storage events only after localStorage is read at least once.
    try { localStorage.getItem(CHANGE); } catch { /* Storage can be disabled. */ }
    channel?.addEventListener('message', (event) => { if (event.data?.sender !== senderId) refresh(); });
    window.addEventListener('storage', onStorage);
    window.addEventListener(CHANGE, refresh);
    return () => {
        window.removeEventListener(CHANGE, refresh);
        window.removeEventListener('storage', onStorage);
        channel?.close();
    };
}

/** Call after a registry file has been committed or removed. No registry data crosses tabs. */
export function notifyRegistryChange(change: RegistryChange): void {
    window.dispatchEvent(new Event(CHANGE));
    if (typeof BroadcastChannel === 'function') {
        // BroadcastChannel delivers to other channel objects in this document too.
        // Mark the sender so our local subscribers don't refresh twice.
        const channel = new BroadcastChannel(CHANGE);
        channel.postMessage({ change, sender: senderId });
        channel.close();
    } else {
        try { localStorage.setItem(CHANGE, JSON.stringify({ change, nonce: Math.random() })); } catch { /* Storage can be disabled. */ }
    }
}
