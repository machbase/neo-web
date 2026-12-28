const CHANGE = 'neo.extensions.registry.changed';
const senderId = Math.random().toString(36);
type RegistryChange = 'publish' | 'unpublish' | 'delete' | 'reset';
export type RegistryNotice = Readonly<{ kind: RegistryChange; installName?: string }>;

// Old tabs sent { change } or just an Event. Either still invalidates the whole read.
function notice(value: unknown): RegistryNotice {
    if (value && typeof value === 'object' && 'kind' in value) {
        const { kind } = value;
        if (kind === 'publish' || kind === 'unpublish' || kind === 'delete' || kind === 'reset') {
            return { kind, installName: 'installName' in value && typeof value.installName === 'string' ? value.installName : undefined };
        }
    }
    return { kind: 'reset' };
}

export function listenForRegistryChanges(refresh: (change: RegistryNotice) => void): () => void {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANGE) : undefined;
    const onLocal = (event: Event) => refresh(notice((event as CustomEvent).detail));
    const onStorage = (event: StorageEvent) => {
        if (event.key !== CHANGE) return;
        let payload: unknown;
        try { payload = JSON.parse(event.newValue ?? 'null'); } catch { /* Invalidate on malformed or legacy notices. */ }
        refresh(notice(payload));
    };
    // WebKit lazily activates cross-tab storage events only after localStorage is read at least once.
    try { localStorage.getItem(CHANGE); } catch { /* Storage can be disabled. */ }
    channel?.addEventListener('message', event => { if (event.data?.sender !== senderId) refresh(notice(event.data)); });
    window.addEventListener('storage', onStorage);
    window.addEventListener(CHANGE, onLocal);
    return () => {
        window.removeEventListener(CHANGE, onLocal);
        window.removeEventListener('storage', onStorage);
        channel?.close();
    };
}

/** Only a change notice crosses tabs. Registry contents always come from a fresh read. */
export function notifyRegistryChange(kind: RegistryChange, installName?: string): void {
    const detail = { kind, installName };
    window.dispatchEvent(new CustomEvent(CHANGE, { detail }));
    if (typeof BroadcastChannel === 'function') {
        // Other channel objects in this document already received the local event.
        const channel = new BroadcastChannel(CHANGE);
        channel.postMessage({ ...detail, sender: senderId });
        channel.close();
    } else {
        try { localStorage.setItem(CHANGE, JSON.stringify({ ...detail, nonce: Math.random() })); } catch { /* Storage can be disabled. */ }
    }
}
