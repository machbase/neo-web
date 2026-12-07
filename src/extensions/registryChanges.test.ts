import { invalidateRequestSession } from '@/api/core/requestSession';
import { listenForRegistryChanges, notifyRegistryChange } from './registryChanges';
import { RegistryStore } from './registryStore';
import { REGISTRY_COMPLETION } from './registry';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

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
