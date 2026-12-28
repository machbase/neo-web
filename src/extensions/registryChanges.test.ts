import { invalidateRequestSession } from '@/api/core/requestSession';
import { listenForRegistryChanges, notifyRegistryChange } from './registryChanges';
import { RegistryStore } from './registryStore';
import { REGISTRY_COMPLETION } from './registry';

const complete = { success: true, data: { rows: [JSON.stringify({ marker: REGISTRY_COMPLETION, ok: true, entries: [], diagnostics: [] })] } };

test('storage fallback notifies the sender immediately and sibling storage events refresh once', () => {
    const listener = jest.fn();
    const remove = listenForRegistryChanges(listener);
    const write = jest.spyOn(Storage.prototype, 'setItem');
    try {
        notifyRegistryChange('publish');
        expect(listener).toHaveBeenCalledTimes(1);
        const key = write.mock.calls[0][0];
        window.dispatchEvent(new StorageEvent('storage', { key }));
        expect(listener).toHaveBeenCalledTimes(2);
        remove();
        notifyRegistryChange('delete');
        expect(listener).toHaveBeenCalledTimes(2);
    } finally { remove(); write.mockRestore(); }
});

test.each(['main', 'standalone', 'public'] as const)('%s shares the initial read and cleans up focus and change subscriptions', async surface => {
    const read = jest.fn().mockResolvedValue(complete);
    const store = new RegistryStore(surface, read);
    const removeA = store.subscribe(jest.fn()), removeB = store.subscribe(jest.fn());
    await store.refresh();
    expect(read).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(read).toHaveBeenCalledTimes(surface === 'main' ? 1 : 2);
    notifyRegistryChange('unpublish');
    await store.refresh();
    expect(read).toHaveBeenCalledTimes(surface === 'main' ? 2 : 3);
    const calls = read.mock.calls.length;
    removeA(); removeB();
    window.dispatchEvent(new Event('focus'));
    notifyRegistryChange('delete');
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(calls);
    expect(store.getSnapshot().status).toBe('idle');
});

test('refresh before the storage event notifies idle and ready for the new owner', async () => {
    localStorage.setItem('accessToken', 'A');
    const store = new RegistryStore('standalone', jest.fn().mockResolvedValue(complete));
    const changes: string[][] = [];
    const unsubscribe = store.subscribe(() => changes.push([store.getOwnerKey(), store.getSnapshot().status]));
    try {
        await store.refresh();
        const old = store.getOwnerKey();
        changes.length = 0;
        localStorage.setItem('accessToken', 'B');
        invalidateRequestSession();
        const next = store.getOwnerKey();
        const refresh = store.refresh();
        expect(next).not.toBe(old);
        expect(changes).toEqual([[next, 'idle']]);
        window.dispatchEvent(new StorageEvent('storage', { key: 'accessToken' }));
        await refresh;
        expect(changes).toEqual([[next, 'idle'], [next, 'ready']]);
    } finally { unsubscribe(); localStorage.removeItem('accessToken'); }
});

const registered = (...names: string[]) => ({ success: true, data: { rows: [JSON.stringify({
    marker: REGISTRY_COMPLETION, ok: true, diagnostics: [], entries: names.map(installName => ({
        installName, record: { apiVersion: 1, published: true, features: {}, assets: {}, previousAssets: [] },
    })),
})] } });

test.each(['unpublish', 'delete'] as const)('%s immediately suspends only its target through stale and failed reads', async kind => {
    let finish!: (value: unknown) => void;
    const reply = registered('one', 'two');
    const read = jest.fn().mockResolvedValueOnce(reply)
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(reply);
    const store = new RegistryStore('public', read);
    const stop = store.subscribe(jest.fn());
    try {
        const before = await store.refresh();
        const stale = store.reload();
        await Promise.resolve();
        notifyRegistryChange(kind, 'one');
        expect([...store.getSnapshot().snapshot.installs.keys()]).toEqual(['two']);
        expect([...before.snapshot.installs.keys()]).toEqual(['one', 'two']);
        const failed = await store.refresh();
        expect(failed.status).toBe('error');
        finish(reply);
        await stale;
        expect([...store.getSnapshot().snapshot.installs.keys()]).toEqual(['two']);
        notifyRegistryChange('publish', 'one');
        expect(store.getSnapshot().snapshot.installs.has('one')).toBe(false);
        await store.refresh();
        expect([...store.getSnapshot().snapshot.installs.keys()]).toEqual(['one', 'two']);
    } finally { stop(); }
});

test('storage carries the same targeted change as the local CustomEvent', () => {
    const key = 'neo.extensions.registry.changed';
    const listener = jest.fn();
    const stop = listenForRegistryChanges(listener);
    const local = jest.fn();
    window.addEventListener(key, local);
    try {
        notifyRegistryChange('delete', 'one');
        const detail = { kind: 'delete', installName: 'one' };
        expect(local.mock.calls[0][0].detail).toEqual(detail);
        const newValue = localStorage.getItem(key);
        expect(JSON.parse(newValue!)).toMatchObject(detail);
        window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
        expect(listener.mock.calls).toEqual([[detail], [detail]]);
    } finally {
        stop();
        window.removeEventListener(key, local);
        localStorage.removeItem(key);
    }
});

test('BroadcastChannel skips its own sender and delivers sibling details', () => {
    const original = global.BroadcastChannel;
    const listeners = new Set<(event: { data: unknown }) => void>();
    const deliver = (data: unknown) => listeners.forEach(listener => listener({ data }));
    const send = jest.fn(deliver);
    global.BroadcastChannel = class {
        addEventListener(_: string, listener: (event: { data: unknown }) => void) { listeners.add(listener); }
        postMessage = send;
        close() {}
    } as unknown as typeof BroadcastChannel;
    const listener = jest.fn();
    const stop = listenForRegistryChanges(listener);
    try {
        notifyRegistryChange('unpublish', 'one');
        const change = { kind: 'unpublish', installName: 'one' };
        expect(send).toHaveBeenCalledWith(expect.objectContaining(change));
        expect(listener.mock.calls).toEqual([[change]]);
        deliver({ ...change, sender: 'another window' });
        expect(listener.mock.calls).toEqual([[change], [change]]);
    } finally {
        stop();
        global.BroadcastChannel = original;
    }
});

test.each(['publish', 'reset', 'unpublish', 'delete'] as const)('%s never joins a pre-notice read', async kind => {
    let finish!: (value: unknown) => void;
    const read = jest.fn().mockResolvedValueOnce(registered('original'))
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(registered('current'));
    const store = new RegistryStore('main', read);
    const stop = store.subscribe(jest.fn());
    try {
        await store.refresh();
        const old = store.reload();
        await Promise.resolve();
        if (kind === 'publish' || kind === 'reset') notifyRegistryChange(kind, 'original');
        else notifyRegistryChange(kind);
        expect(store.getSnapshot().snapshot.installs.has('original')).toBe(true);
        const fresh = await store.refresh();
        finish(registered('stale'));
        expect(await old).toBe(fresh);
        expect([...store.getSnapshot().snapshot.installs.keys()]).toEqual(['current']);
        expect(read).toHaveBeenCalledTimes(3);
    } finally { stop(); }
});
