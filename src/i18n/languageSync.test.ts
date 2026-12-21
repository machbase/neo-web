import { createHash } from 'node:crypto';
import { waitFor } from '@testing-library/react';
import i18n, { getPreferenceError, refreshInstalledLanguages, selectLanguage } from './index';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import { getLanguagePackStorageKey, getPackActivity, installLanguagePack, isLanguageInstalled, refreshLanguagePack, uninstallLanguagePack } from './languagePack';
import { manifest } from 'virtual:language-packs';

const preference = 'neo-web.language';
const packKey = getLanguagePackStorageKey('ko');
const emit = (key: string | null) => window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
const staleEntry = (data: unknown) => {
    const encoded = Buffer.from(JSON.stringify(data));
    const version = createHash('sha256').update(encoded).digest('hex');
    return { version, key: `neo-web.language-pack.ko.${version}`, raw: JSON.stringify({ version, bytes: encoded.byteLength, data }) };
};

beforeEach(async () => { localStorage.clear(); await i18n.changeLanguage('en'); i18n.removeResourceBundle('ko', 'translation'); });
afterEach(async () => { i18n.addResourceBundle('ko', 'translation', ko, true, true); await i18n.changeLanguage('en'); localStorage.clear(); });

test('a language installed by another tab is loaded before Korean is selected', async () => {
    localStorage.setItem(getLanguagePackStorageKey('ko'), JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko }));
    await selectLanguage('ko');
    expect(i18n.language).toBe('ko');
    expect(i18n.t('login.user.placeholder')).toBe('사용자');
});

test('a language selected in another tab updates this tab without changing unrelated data', async () => {
    localStorage.setItem('user-data', 'SELECT 1');
    await installLanguagePack('ko', async () => ko);
    localStorage.setItem('neo-web.language', 'ko');
    window.dispatchEvent(new StorageEvent('storage', { key: 'neo-web.language', newValue: 'ko', storageArea: localStorage }));
    await waitFor(() => expect(i18n.t('login.user.placeholder')).toBe('사용자'));
    expect(i18n.language).toBe('ko');
    expect(localStorage.getItem('user-data')).toBe('SELECT 1');
    localStorage.setItem('neo-web.language', 'en');
    window.dispatchEvent(new StorageEvent('storage', { key: 'neo-web.language', newValue: 'en', storageArea: localStorage }));
    await waitFor(() => expect(i18n.language).toBe('en'));
});

test('does not switch to Korean when there is no installed pack', async () => {
    await expect(selectLanguage('ko')).rejects.toThrow();
    expect(i18n.language).toBe('en');
});

test.each(['en', 'ko'])('selecting active %s ten times emits no language or pack events', async code => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage(code);
    const before = localStorage.getItem(packKey);
    const event = jest.fn();
    i18n.on('languageChanged', event);
    i18n.on('packUpdated', event);
    i18n.store.on('added', event);
    i18n.store.on('removed', event);
    try {
        for (let attempt = 0; attempt < 10; attempt++) await selectLanguage(code);
        expect(event).not.toHaveBeenCalled();
        expect(i18n.language).toBe(code);
        expect(localStorage.getItem(preference)).toBe(code);
        expect(localStorage.getItem(packKey)).toBe(before);
    } finally {
        i18n.off('languageChanged', event);
        i18n.off('packUpdated', event);
        i18n.store.off('added', event);
        i18n.store.off('removed', event);
    }
});

test('reselecting an active stale pack refreshes once without changing language', async () => {
    const original = global.fetch;
    const old = staleEntry({ login: { user: { placeholder: '이전 사용자' } } });
    localStorage.setItem(old.key, old.raw);
    global.fetch = jest.fn().mockRejectedValueOnce(new Error('offline'));
    await selectLanguage('ko');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(i18n.t('login.user.placeholder')).toBe('이전 사용자');
    global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    const changed = jest.fn();
    const updated = jest.fn();
    i18n.on('languageChanged', changed);
    i18n.on('packUpdated', updated);
    try {
        await selectLanguage('ko');
        expect(i18n.t('login.user.placeholder')).toBe('이전 사용자');
        await waitFor(() => expect(i18n.t('login.user.placeholder')).toBe('사용자'));
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(changed).not.toHaveBeenCalled();
        expect(updated).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(preference)).toBe('ko');
    } finally {
        i18n.off('languageChanged', changed);
        i18n.off('packUpdated', updated);
        global.fetch = original;
    }
});

test('keeps a loaded Korean pack usable if browser storage becomes unavailable', async () => {
    i18n.addResourceBundle('ko', 'translation', ko, true, true);
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('unavailable'); });
    try {
        await selectLanguage('ko');
        expect(i18n.language).toBe('ko');
        expect(i18n.t('login.user.placeholder')).toBe('사용자');
    } finally { get.mockRestore(); }
});

test('another tab removing an active pack drops its labels and keeps user data', async () => {
    const key = getLanguagePackStorageKey('ko');
    localStorage.setItem('draft', 'SELECT 1');
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const oldValue = localStorage.getItem(key);
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: null, storageArea: localStorage }));
    expect(i18n.language).toBe('en');
    expect(i18n.hasResourceBundle('ko', 'translation')).toBe(false);
    expect(i18n.t('login.user.placeholder')).toBe('User');
    expect(localStorage.getItem('draft')).toBe('SELECT 1');
});

test('install and update events refresh labels without selecting an inactive pack', async () => {
    const old = staleEntry({ login: { user: { placeholder: '첫 번째' } } });
    localStorage.setItem(old.key, old.raw);
    window.dispatchEvent(new StorageEvent('storage', { key: old.key, newValue: old.raw, storageArea: localStorage }));
    expect(isLanguageInstalled('ko')).toBe(true);
    expect(i18n.language).toBe('en');
    await selectLanguage('ko');
    expect(i18n.t('login.user.placeholder')).toBe('첫 번째');
    const newValue = JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko });
    localStorage.setItem(packKey, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key: packKey, newValue, storageArea: localStorage }));
    expect(i18n.t('login.user.placeholder')).toBe('사용자');
});

test('an older-deploy tab writing or pruning keys never downgrades a tab already on the current pack', async () => {
    const original = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const updated = jest.fn();
    i18n.on('packUpdated', updated);
    try {
        const v2 = staleEntry({ login: { user: { placeholder: '예전 v2' } } });
        const v1 = staleEntry({ login: { user: { placeholder: '예전 v1' } } });
        localStorage.setItem(v2.key, v2.raw);
        window.dispatchEvent(new StorageEvent('storage', { key: v2.key, newValue: v2.raw, storageArea: localStorage }));
        // Simulate 3-version reverse install pruning the current version's key
        localStorage.removeItem(packKey);
        localStorage.setItem(v1.key, v1.raw);
        window.dispatchEvent(new StorageEvent('storage', { key: packKey, newValue: null, storageArea: localStorage }));
        window.dispatchEvent(new StorageEvent('storage', { key: v1.key, newValue: v1.raw, storageArea: localStorage }));
        expect(i18n.language).toBe('ko');
        expect(i18n.t('login.user.placeholder')).toBe('사용자');
        expect(updated).not.toHaveBeenCalled();
        // Toggling en -> ko also keeps the verified current bundle in memory
        await selectLanguage('en');
        await selectLanguage('ko');
        expect(i18n.t('login.user.placeholder')).toBe('사용자');
    } finally {
        i18n.off('packUpdated', updated);
        global.fetch = original;
    }
});

test('an older-deploy tab finishing first does not cancel a newer tab download', async () => {
    let resolveDownload!: (data: typeof ko) => void;
    const installing = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveDownload = resolve; }));
    const old = staleEntry({ login: { user: { placeholder: '구버전' } } });
    localStorage.setItem(old.key, old.raw);
    window.dispatchEvent(new StorageEvent('storage', { key: old.key, newValue: old.raw, storageArea: localStorage }));
    resolveDownload(ko);
    await expect(installing).resolves.toEqual(ko);
    expect(JSON.parse(localStorage.getItem(packKey)!)).toMatchObject({ version: manifest.ko.version, data: ko });
    expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자');
});

test('a delayed remote uninstall after an older-deploy install aborts a pending first download instead of reinstalling', async () => {
    let resolveDownload!: (data: typeof ko) => void;
    const installing = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveDownload = resolve; }));
    const old = staleEntry({ login: { user: { placeholder: '구버전' } } });
    localStorage.setItem(old.key, old.raw);
    window.dispatchEvent(new StorageEvent('storage', { key: old.key, newValue: old.raw, storageArea: localStorage }));
    // Another tab uninstalls, removing all keys, while the removal storage event is delayed until after fetch settles.
    localStorage.removeItem(old.key);
    resolveDownload(ko);
    await expect(installing).rejects.toMatchObject({ name: 'AbortError' });
    emit(old.key);
    expect(localStorage.getItem(packKey)).toBeNull();
    expect(isLanguageInstalled('ko')).toBe(false);
});

test('a BroadcastChannel uninstall cancels a pending first download even without a prior storage event', async () => {
    const channels = new Map<string, Set<FakeBroadcastChannel>>();
    class FakeBroadcastChannel {
        private handlers = new Set<(event: MessageEvent) => void>();
        constructor(public readonly name: string) {
            const group = channels.get(name) ?? new Set();
            group.add(this);
            channels.set(name, group);
        }
        addEventListener(type: string, handler: (event: MessageEvent) => void) {
            if (type === 'message') this.handlers.add(handler);
        }
        postMessage(data: unknown) {
            for (const peer of channels.get(this.name) ?? []) {
                if (peer === this) continue;
                for (const handler of peer.handlers) handler({ data } as MessageEvent);
            }
        }
        close() { channels.get(this.name)?.delete(this); }
    }
    const previous = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeBroadcastChannel;
    try {
        await jest.isolateModulesAsync(async () => {
            const pack = jest.requireActual<typeof import('./index')>('./index');
            let resolveDownload!: (data: typeof ko) => void;
            const installing = pack.installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveDownload = resolve; }));
            const peer = new FakeBroadcastChannel('neo-web.language-pack');
            peer.postMessage({ type: 'uninstalled', code: 'ko' });
            resolveDownload(ko);
            await expect(installing).rejects.toMatchObject({ name: 'AbortError' });
            expect(localStorage.getItem(packKey)).toBeNull();
            expect(pack.isLanguageInstalled('ko')).toBe(false);
            peer.close();
        });
    } finally {
        (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = previous;
    }
});

test('a remote install+uninstall with all storage and BroadcastChannel events delayed aborts a pending first download', async () => {
    let resolveDownload!: (data: typeof ko) => void;
    const installing = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveDownload = resolve; }));
    // Simulate another tab installing then uninstalling while ALL storage + BroadcastChannel events are delayed.
    localStorage.setItem(packKey, JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, savedAt: Date.now() }));
    localStorage.removeItem(packKey);
    localStorage.setItem('neo-web.language-pack-removed.ko', `${Date.now()}:remote`);
    resolveDownload(ko);
    await expect(installing).rejects.toMatchObject({ name: 'AbortError' });
    emit(packKey);
    expect(localStorage.getItem(packKey)).toBeNull();
    expect(isLanguageInstalled('ko')).toBe(false);
});

test('delayed second notification from a prior uninstall does not cancel a subsequent reinstall (either order)', async () => {
    const channels = new Map<string, Set<FakeChannel>>();
    class FakeChannel {
        private handlers = new Set<(event: MessageEvent) => void>();
        constructor(public readonly name: string) {
            const group = channels.get(name) ?? new Set();
            group.add(this);
            channels.set(name, group);
        }
        addEventListener(type: string, handler: (event: MessageEvent) => void) {
            if (type === 'message') this.handlers.add(handler);
        }
        postMessage(data: unknown) {
            for (const peer of channels.get(this.name) ?? []) {
                if (peer === this) continue;
                for (const handler of peer.handlers) handler({ data } as MessageEvent);
            }
        }
        close() { channels.get(this.name)?.delete(this); }
    }
    const previous = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeChannel;
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            const peer = new FakeChannel('neo-web.language-pack');
            // Order A: prior uninstall wrote marker & fired storage first; B starts reinstall; delayed BroadcastChannel arrives mid-download.
            localStorage.setItem('neo-web.language-pack-removed.ko', 'uninstall-tok-1');
            emit(packKey);
            let resolveA!: (data: typeof ko) => void;
            const installA = app.installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveA = resolve; }));
            peer.postMessage({ type: 'uninstalled', code: 'ko', token: 'uninstall-tok-1' });
            resolveA(ko);
            await expect(installA).resolves.toEqual(ko);
            expect(app.isLanguageInstalled('ko')).toBe(true);

            // Order B: prior uninstall wrote marker & fired BroadcastChannel first; B starts reinstall; delayed storage(packKey) arrives mid-download.
            localStorage.removeItem(packKey);
            localStorage.setItem('neo-web.language-pack-removed.ko', 'uninstall-tok-2');
            peer.postMessage({ type: 'uninstalled', code: 'ko', token: 'uninstall-tok-2' });
            expect(app.isLanguageInstalled('ko')).toBe(false);
            let resolveB!: (data: typeof ko) => void;
            const installB = app.installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveB = resolve; }));
            emit(packKey);
            resolveB(ko);
            await expect(installB).resolves.toEqual(ko);
            expect(app.isLanguageInstalled('ko')).toBe(true);
            peer.close();
        });
    } finally {
        (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = previous;
    }
});

test('cross-version reinstall after an earlier uninstall succeeds without misinterpreting the unchanged marker', async () => {
    await installLanguagePack('ko', async () => ko);
    await uninstallLanguagePack('ko');
    let resolveDownload!: (data: typeof ko) => void;
    const installing = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveDownload = resolve; }));
    // Another older-deploy tab reinstalls its versioned pack (leaving the monotonic removed marker intact).
    const old = staleEntry({ login: { user: { placeholder: '이전 사용자' } } });
    localStorage.setItem(old.key, old.raw);
    emit(old.key);
    resolveDownload(ko);
    await expect(installing).resolves.toEqual(ko);
    expect(isLanguageInstalled('ko')).toBe(true);
    expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자');
});

test('reinstalling in the same tab after cache corruption restores the stored Korean preference', async () => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    expect(i18n.language).toBe('ko');
    // Another window corrupts the cache; this tab falls back to English while preference stays 'ko'.
    localStorage.setItem(packKey, '{corrupt');
    emit(packKey);
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem(preference)).toBe('ko');
    // Reinstalling in this same tab restores Korean immediately without relying on a self-storage event.
    await installLanguagePack('ko', async () => ko);
    expect(i18n.language).toBe('ko');
    expect(i18n.t('login.user.placeholder')).toBe('사용자');
});

test('adopts another tab install when a concurrent first install fails', async () => {
    let rejectDownload!: (error: Error) => void;
    const installing = installLanguagePack('ko', () => new Promise<typeof ko>((_resolve, reject) => { rejectDownload = reject; }));
    const old = staleEntry({ login: { user: { placeholder: '선행 설치' } } });
    localStorage.setItem(old.key, old.raw);
    window.dispatchEvent(new StorageEvent('storage', { key: old.key, newValue: old.raw, storageArea: localStorage }));
    rejectDownload(new Error('503'));
    await expect(installing).rejects.toThrow('503');
    expect(isLanguageInstalled('ko')).toBe(true);
    expect(getPackActivity('ko')).toBeUndefined();
    expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('선행 설치');
});

test('restoring a corrupted pack in another tab restores the selected Korean language without reload', async () => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    expect(i18n.language).toBe('ko');
    expect(i18n.t('login.user.placeholder')).toBe('사용자');
    const saved = localStorage.getItem(packKey)!;
    localStorage.setItem(packKey, '{corrupted');
    emit(packKey);
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem(preference)).toBe('ko');
    localStorage.setItem(packKey, saved);
    emit(packKey);
    await waitFor(() => expect(i18n.language).toBe('ko'));
    expect(i18n.t('login.user.placeholder')).toBe('사용자');
});

test('a delayed update cannot restore an uninstalled pack or overwrite a reinstall', async () => {
    const key = getLanguagePackStorageKey('ko');
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    let finish!: (data: typeof ko) => void;
    const updating = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { finish = resolve; }));
    await uninstallLanguagePack('ko');
    expect(i18n.language).toBe('en');
    expect(isLanguageInstalled('ko')).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
    await installLanguagePack('ko', async () => ko);
    const reinstalled = localStorage.getItem(key);
    expect(reinstalled).toBeTruthy();
    finish({ ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: 'too late' } } });
    await expect(updating).rejects.toMatchObject({ name: 'AbortError' });
    expect(localStorage.getItem(key)).toBe(reinstalled);
    expect(i18n.language).toBe('en');
});

test('another tab can cancel a local update before its storage event arrives', async () => {
    await installLanguagePack('ko', async () => ko);
    const key = getLanguagePackStorageKey('ko');
    const update = installLanguagePack('ko', async () => ko);
    localStorage.removeItem(key);
    await expect(update).rejects.toMatchObject({ name: 'AbortError' });
    expect(localStorage.getItem(key)).toBeNull();
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: null, storageArea: localStorage }));
    expect(isLanguageInstalled('ko')).toBe(false);
});

test('a delayed pack refresh cannot overwrite a newer language choice in another tab', async () => {
    const old = staleEntry({ login: { user: { placeholder: '이전 사용자' } } });
    localStorage.setItem(old.key, old.raw);
    await selectLanguage('ko');
    const newValue = JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko });
    localStorage.setItem(packKey, newValue);
    localStorage.setItem('neo-web.language', 'en');
    const set = jest.spyOn(Storage.prototype, 'setItem');
    try {
        window.dispatchEvent(new StorageEvent('storage', { key: packKey, newValue, storageArea: localStorage }));
        window.dispatchEvent(new StorageEvent('storage', { key: 'neo-web.language', newValue: 'en', storageArea: localStorage }));
        expect(set).not.toHaveBeenCalled();
        expect(localStorage.getItem('neo-web.language')).toBe('en');
        expect(i18n.language).toBe('en');
        expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자');
    } finally { set.mockRestore(); }
});

test('uninstall aborts fetch and a new install gets its own signal', async () => {
    const previous = global.fetch;
    const request = jest.fn().mockImplementation((_url, { signal } = {}) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason))));
    global.fetch = request;
    try {
        const pending = installLanguagePack('ko');
        const signal = request.mock.calls[0][1]?.signal;
        await uninstallLanguagePack('ko');
        expect(signal?.aborted).toBe(true);
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        await installLanguagePack('ko', async () => ko);
        expect(isLanguageInstalled('ko')).toBe(true);
    } finally { global.fetch = previous; }
});

test('updating active pack labels preserves raw text and emits packUpdated', async () => {
    const raw = '<a title="test">&\'</a>';
    const old = staleEntry({ login: { ...ko.login, user: { ...ko.login.user, placeholder: raw } } });
    localStorage.setItem(old.key, old.raw);
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    try {
        await selectLanguage('ko');
        await new Promise((resolve) => setTimeout(resolve, 0));
    } finally { global.fetch = originalFetch; }
    expect(i18n.t('login.user.placeholder')).toBe(raw);
    const onEvent = jest.fn();
    i18n.on('packUpdated', onEvent);
    try {
        await installLanguagePack('ko', async () => ko);
        expect(i18n.t('login.user.placeholder')).toBe(ko.login.user.placeholder);
        expect(onEvent).toHaveBeenCalledTimes(1);
    } finally { i18n.off('packUpdated', onEvent); }
});

test('an unreadable storage event is not proof that a pack was deleted', async () => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('private'); });
    const changed = jest.fn();
    i18n.on('languageChanged', changed);
    try {
        window.dispatchEvent(new StorageEvent('storage', { key: getLanguagePackStorageKey('ko'), storageArea: localStorage }));
        await selectLanguage('ko');
        expect(changed).not.toHaveBeenCalled();
        expect(i18n.language).toBe('ko');
        expect(isLanguageInstalled('ko')).toBe(true);
    } finally {
        i18n.off('languageChanged', changed);
        get.mockRestore();
    }
});

test('a delayed removal event cannot erase a reinstall, but a storage clear removes active translations without writing back', async () => {
    const key = getLanguagePackStorageKey('ko');
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: null, storageArea: localStorage }));
    expect(i18n.language).toBe('ko');
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }));
    expect(i18n.language).toBe('en');
    expect(isLanguageInstalled('ko')).toBe(false);
    expect(localStorage.length).toBe(0);
});

test('a denied removal preserves both the cache and current selection for retry', async () => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const previous = localStorage.getItem(packKey);
    const remove = jest.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw new Error('locked'); });
    try {
        await expect(uninstallLanguagePack('ko')).rejects.toThrow('locked');
        expect(localStorage.getItem(packKey)).toBe(previous);
        expect(localStorage.getItem(preference)).toBe('ko');
        expect(isLanguageInstalled('ko')).toBe(true);
        expect(i18n.language).toBe('ko');
    } finally { remove.mockRestore(); }
});

test.each(['en', 'ko'])('selecting before a remote deletion event discards the pack without a refresh (active %s)', async active => {
    const original = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    try {
        await installLanguagePack('ko', async () => ko);
        await selectLanguage(active);
        localStorage.removeItem(packKey);
        await expect(selectLanguage('ko')).rejects.toThrow('not installed');
        expect(global.fetch).not.toHaveBeenCalled();
        expect(isLanguageInstalled('ko')).toBe(false);
        expect(i18n.language).toBe('en');
        expect(localStorage.getItem(preference)).toBe('en');
        expect(localStorage.getItem(packKey)).toBeNull();
    } finally { global.fetch = original; }
});

test.each([null, packKey])('a remote removal or clear cancels a pending first download (key %s)', async key => {
    const request = installLanguagePack('ko', async () => ko);
    if (key === null) localStorage.clear();
    else {
        localStorage.setItem(key, JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko }));
        localStorage.removeItem(key);
    }
    emit(key);
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(isLanguageInstalled('ko')).toBe(false);
    expect(localStorage.getItem(packKey)).toBeNull();
    expect(localStorage.getItem(preference)).toBe(key === null ? null : 'en');
});

test('an unwritable preference does not turn a completed uninstall into a failure', async () => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const rawSet = Storage.prototype.setItem;
    const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (key === preference) throw new DOMException('denied', 'SecurityError');
        rawSet.call(this, key, value);
    });
    try {
        await expect(uninstallLanguagePack('ko')).resolves.toBeUndefined();
        expect(i18n.language).toBe('en');
        expect(localStorage.getItem(packKey)).toBeNull();
        expect(isLanguageInstalled('ko')).toBe(false);
    } finally { spy.mockRestore(); }
});

test.each(['replace', 'delete', 'uninstall'])('a background refresh cannot undo a later %s', async change => {
    const original = global.fetch;
    const old = staleEntry({ login: ko.login });
    const replacement = JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko });
    localStorage.setItem(old.key, old.raw);
    localStorage.setItem('draft', 'SELECT 42');
    const set = jest.spyOn(Storage.prototype, 'setItem');
    const download = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    global.fetch = download;
    try {
        const refreshing = refreshLanguagePack('ko');
        expect(download).toHaveBeenCalledTimes(1);
        if (change === 'replace') localStorage.setItem(packKey, replacement);
        else if (change === 'delete') localStorage.removeItem(old.key);
        else await uninstallLanguagePack('ko');
        set.mockClear();
        await refreshing;
        expect(download.mock.calls[0][1].signal.aborted).toBe(change === 'uninstall');
        expect(set).not.toHaveBeenCalled();
        expect(localStorage.getItem(packKey)).toBe(change === 'replace' ? replacement : null);
        expect(localStorage.getItem('draft')).toBe('SELECT 42');
    } finally {
        set.mockRestore();
        global.fetch = original;
    }
});

test('selecting a stale pack shows its labels immediately and refreshes them once', async () => {
    const original = global.fetch;
    const old = staleEntry({ login: { user: { placeholder: '이전 사용자' } } });
    localStorage.setItem(old.key, old.raw);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    try {
        await selectLanguage('ko');
        expect(i18n.t('login.user.placeholder')).toBe('이전 사용자');
        await waitFor(() => expect(i18n.t('login.user.placeholder')).toBe('사용자'));
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(preference)).toBe('ko');
    } finally { global.fetch = original; }
});

test('refresh skips missing, damaged and already current packs', async () => {
    const original = global.fetch;
    global.fetch = jest.fn();
    try {
        await refreshLanguagePack('ko');
        localStorage.setItem(packKey, 'bad json');
        await refreshLanguagePack('ko');
        await installLanguagePack('ko', async () => ko);
        await refreshLanguagePack('ko');
        expect(global.fetch).not.toHaveBeenCalled();
    } finally { global.fetch = original; }
});

test('two delayed prior BroadcastChannel uninstall echoes do not cancel a new install and forged en echoes never strip English', async () => {
    const originalBC = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    const channels: Array<{ listeners: Array<(event: MessageEvent) => void> }> = [];
    class MockBroadcastChannel {
        listeners: Array<(event: MessageEvent) => void> = [];
        constructor() { channels.push(this); }
        addEventListener(_type: string, fn: (event: MessageEvent) => void) { this.listeners.push(fn); }
        postMessage(data: unknown) {
            for (const ch of channels) {
                if (ch === this) continue;
                for (const fn of ch.listeners) fn({ data } as MessageEvent);
            }
        }
    }
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBroadcastChannel;
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            const pack = jest.requireActual<typeof import('./languagePack')>('./languagePack');
            // Forged English uninstall broadcast must never touch the default English bundle.
            for (const ch of channels) {
                for (const fn of ch.listeners) fn({ data: { type: 'uninstalled', code: 'en', token: 'stale' } } as MessageEvent);
            }
            pack.syncLanguagePack('en', 'neo-web.language-pack-removed.en');
            expect(app.default.hasResourceBundle('en', 'translation')).toBe(true);
            expect(app.default.t('login.user.placeholder')).toBe('User');

            // Two prior uninstalls recorded marker T2 before this install started; delayed T1 and T2 echoes must be ignored.
            localStorage.setItem('neo-web.language-pack-removed.ko', 'T2');
            let finishDownload!: (value: typeof ko) => void;
            const installing = app.installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { finishDownload = resolve; }));
            for (const token of ['T1', 'T2']) {
                for (const ch of channels) {
                    for (const fn of ch.listeners) fn({ data: { type: 'uninstalled', code: 'ko', token } } as MessageEvent);
                }
            }
            finishDownload(ko);
            await expect(installing).resolves.toEqual(ko);
            expect(app.isLanguageInstalled('ko')).toBe(true);
        });
    } finally {
        (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = originalBC;
    }
});

test('a pending download aborted by a remote older-release install-uninstall-reinstall adopts the reinstalled pack so tabs agree', async () => {
    const altKo = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '다른 버전 사용자' } } };
    const altEntry = staleEntry(altKo);
    let finishDownload!: (value: typeof ko) => void;
    const installing = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { finishDownload = resolve; }));

    // Simulate another older-release tab doing install -> uninstall -> reinstall while our download is in flight.
    localStorage.setItem(altEntry.key, altEntry.raw);
    emit(altEntry.key);
    localStorage.removeItem(altEntry.key);
    localStorage.setItem('neo-web.language-pack-removed.ko', 'remote-uninstall-1');
    localStorage.setItem(altEntry.key, altEntry.raw);
    emit('neo-web.language-pack-removed.ko');
    emit(altEntry.key);

    finishDownload(ko);
    await expect(installing).rejects.toMatchObject({ name: 'AbortError' });
    expect(isLanguageInstalled('ko')).toBe(true);
    expect(i18n.getResource('ko', 'translation', 'login.user.placeholder')).toBe('다른 버전 사용자');
});

test.each(['failed', 'aborted'] as const)('a stale refresh that ends %s adopts a newer cached pack written by another tab', async (outcome) => {
    const v1Data = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '구버전 V1' } } };
    const v2Data = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '새구버전 V2' } } };
    const v1Base = staleEntry(v1Data);
    const v2Base = staleEntry(v2Data);
    const v1 = { ...v1Base, raw: JSON.stringify({ version: v1Base.version, bytes: Buffer.byteLength(JSON.stringify(v1Data)), data: v1Data, savedAt: 10 }) };
    const v2 = { ...v2Base, raw: JSON.stringify({ version: v2Base.version, bytes: Buffer.byteLength(JSON.stringify(v2Data)), data: v2Data, savedAt: 20 }) };
    localStorage.setItem(v1.key, v1.raw);

    const originalFetch = global.fetch;
    let finishFetch!: (res: any) => void;
    global.fetch = jest.fn(() => new Promise((resolve) => { finishFetch = resolve; })) as typeof global.fetch;
    try {
        await selectLanguage('ko');
        expect(i18n.t('login.user.placeholder')).toBe('구버전 V1');
        // Another tab replaces V1 with V2 while our refresh is still in flight.
        localStorage.removeItem(v1.key);
        if (outcome === 'aborted') localStorage.setItem('neo-web.language-pack-removed.ko', 'swap-v1-v2');
        localStorage.setItem(v2.key, v2.raw);
        emit(v1.key);
        if (outcome === 'aborted') emit('neo-web.language-pack-removed.ko');
        emit(v2.key);

        finishFetch(
            outcome === 'failed'
                ? { ok: false, status: 503 }
                : { ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer },
        );
        await waitFor(() => expect(i18n.t('login.user.placeholder')).toBe('새구버전 V2'));
    } finally {
        global.fetch = originalFetch;
    }
});

test('a remote uninstall whose removal-marker write hit quota still cancels a pending install via BroadcastChannel', async () => {
    const originalBC = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    const channels: Array<{ listeners: Array<(event: MessageEvent) => void> }> = [];
    class MockBroadcastChannel {
        listeners: Array<(event: MessageEvent) => void> = [];
        constructor() { channels.push(this); }
        addEventListener(_type: string, fn: (event: MessageEvent) => void) { this.listeners.push(fn); }
        postMessage(data: unknown) {
            for (const ch of channels) {
                if (ch === this) continue;
                for (const fn of ch.listeners) fn({ data } as MessageEvent);
            }
        }
    }
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBroadcastChannel;
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            localStorage.setItem('neo-web.language-pack-removed.ko', 'T1');
            let finishDownload!: (value: typeof ko) => void;
            const installing = app.installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { finishDownload = resolve; }));

            // Remote tab uninstalled after T1, but setItem(removedKey, 'T2') threw QuotaExceededError.
            for (const ch of channels) {
                for (const fn of ch.listeners) {
                    fn({ data: { type: 'uninstalled', code: 'ko', token: 'T2', markerWritten: false, previousToken: 'T1' } } as MessageEvent);
                }
            }
            finishDownload(ko);
            await expect(installing).rejects.toMatchObject({ name: 'AbortError' });
            expect(app.isLanguageInstalled('ko')).toBe(false);
            expect(localStorage.getItem(packKey)).toBeNull();
        });
    } finally {
        (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = originalBC;
    }
});

test('a concurrent uninstall finishing right before setItem rolls back the superseded write and never revives the pack', async () => {
    const oldData = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '이전 사용자' } } };
    const old = staleEntry(oldData);
    localStorage.setItem(old.key, old.raw);
    localStorage.setItem('user-data', 'SELECT 42');
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    const rawSet = Storage.prototype.setItem;
    let raced = false;
    const setSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
        if (!raced && k === packKey) {
            raced = true;
            // Simulate another tab completing uninstall in the exact instant before our setItem lands.
            localStorage.removeItem(old.key);
            rawSet.call(localStorage, 'neo-web.language-pack-removed.ko', 'concurrent-uninstall-token');
            rawSet.call(localStorage, preference, 'en');
        }
        rawSet.call(this, k, v);
    });
    try {
        await expect(installLanguagePack('ko')).rejects.toMatchObject({ name: 'AbortError' });
        expect(raced).toBe(true);
        expect(localStorage.getItem(packKey)).toBeNull();
        expect(isLanguageInstalled('ko')).toBe(false);
        expect(localStorage.getItem('user-data')).toBe('SELECT 42');
        // Explicit reinstall AFTER that uninstall records the new marker and succeeds cleanly.
        await expect(installLanguagePack('ko')).resolves.toEqual(ko);
        expect(isLanguageInstalled('ko')).toBe(true);
    } finally {
        setSpy.mockRestore();
        global.fetch = originalFetch;
    }
});

test.each(['clear', 'corruption'] as const)('failed active refresh fallback on delayed %s never overwrites shared preference', async (kind) => {
    const oldData = { login: { user: { placeholder: '이전 사용자' } } };
    const old = staleEntry(oldData);
    localStorage.setItem(old.key, old.raw);
    localStorage.setItem(preference, 'ko');
    localStorage.setItem('workspace', 'SELECT 1');
    const originalFetch = global.fetch;
    let finishFetch!: (res: any) => void;
    global.fetch = jest.fn(() => new Promise((resolve) => { finishFetch = resolve; })) as typeof global.fetch;
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            const pk = jest.requireActual<typeof import('./languagePack')>('./languagePack');
            expect(app.default.language).toBe('ko');
            const done = pk.refreshLanguagePack('ko');
            if (kind === 'clear') localStorage.clear();
            else localStorage.setItem(old.key, '{broken');
            finishFetch({ ok: false, status: 503 });
            await done;
            window.dispatchEvent(new StorageEvent('storage', { key: kind === 'clear' ? null : old.key, storageArea: localStorage }));
            expect(app.default.language).toBe('en');
            if (kind === 'corruption') expect(localStorage.getItem('workspace')).toBe('SELECT 1');
            expect(localStorage.getItem(preference)).toBe(kind === 'clear' ? null : 'ko');
        });
    } finally {
        global.fetch = originalFetch;
    }
});

test('uninstall preserves a newer preference from another release and BroadcastChannel before clear never recreates neo-web.language', async () => {
    const originalBC = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    const channels: Array<{ listeners: Array<(event: MessageEvent) => void> }> = [];
    class MockBC {
        listeners: Array<(event: MessageEvent) => void> = [];
        constructor() { channels.push(this); }
        addEventListener(_type: string, fn: (event: MessageEvent) => void) { this.listeners.push(fn); }
        postMessage(data: unknown) {
            for (const ch of channels) {
                if (ch === this) continue;
                for (const fn of ch.listeners) fn({ data } as MessageEvent);
            }
        }
    }
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBC;
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            await app.installLanguagePack('ko', async () => ko);
            await app.selectLanguage('ko');
            localStorage.setItem(preference, 'fr');
            await app.uninstallLanguagePack('ko');
            expect(localStorage.getItem(preference)).toBe('fr');

            await app.installLanguagePack('ko', async () => ko);
            await app.selectLanguage('ko');
            localStorage.clear();
            for (const ch of channels) {
                for (const fn of ch.listeners) fn({ data: { type: 'uninstalled', code: 'ko', token: 'tok-clear' } } as MessageEvent);
            }
            expect(app.default.language).toBe('en');
            expect(localStorage.length).toBe(0);
        });
    } finally {
        (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = originalBC;
    }
});

test('pending install aborts after remote uninstall+clear ABA and survives a stale pre-install clear event', async () => {
    // ABA: install starts on empty storage, remote tab installs+uninstalls+clears before download resolves.
    let resolveA!: (value: typeof ko) => void;
    const installA = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveA = resolve; }));
    localStorage.setItem(packKey, JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko }));
    localStorage.setItem(preference, 'ko');
    localStorage.removeItem(packKey);
    localStorage.setItem('neo-web.language-pack-removed.ko', 'tok-aba');
    localStorage.clear();
    resolveA(ko);
    await expect(installA).rejects.toMatchObject({ name: 'AbortError' });
    emit(null);
    expect(isLanguageInstalled('ko')).toBe(false);
    expect(localStorage.getItem(packKey)).toBeNull();

    // Reverse: clear happened BEFORE new install started; delayed storage(null) arrives mid-download.
    localStorage.clear();
    let resolveB!: (value: typeof ko) => void;
    const installB = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveB = resolve; }));
    emit(null);
    resolveB(ko);
    await expect(installB).resolves.toEqual(ko);
    expect(isLanguageInstalled('ko')).toBe(true);
    expect(localStorage.getItem(packKey)).not.toBeNull();
});

async function selectKoreanWhenStorageIsFull(previous: string | null = null) {
    await installLanguagePack('ko', async () => ko);
    if (previous === null) localStorage.removeItem(preference);
    else localStorage.setItem(preference, previous);
    // Simulate quota error preventing preference write on initial selection.
    const rawSet = Storage.prototype.setItem;
    const quotaSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === preference) throw new DOMException('full', 'QuotaExceededError');
        rawSet.call(this, k, v);
    });
    try {
        await selectLanguage('ko');
    } finally { quotaSpy.mockRestore(); }
    expect(i18n.language).toBe('ko');
    expect(localStorage.getItem(preference)).toBe(previous);
    expect(getPreferenceError('ko')).toBe('preference-full');
}

test('removing another pack keeps this tab’s unsaved choice until a real preference change', async () => {
    localStorage.setItem('draft', 'SELECT 42');
    await installLanguagePack('ja', async () => ja);
    const japaneseKey = getLanguagePackStorageKey('ja');
    await selectKoreanWhenStorageIsFull();
    const koreanPack = localStorage.getItem(packKey);
    const oldValue = localStorage.getItem(japaneseKey);
    localStorage.removeItem(japaneseKey);
    window.dispatchEvent(new StorageEvent('storage', { key: japaneseKey, oldValue, newValue: null, storageArea: localStorage }));
    expect(isLanguageInstalled('ja')).toBe(false);
    expect(i18n.language).toBe('ko');
    expect(getPreferenceError('ko')).toBe('preference-full');
    expect(localStorage.getItem(preference)).toBeNull();
    expect(localStorage.getItem(packKey)).toBe(koreanPack);
    expect(localStorage.getItem('draft')).toBe('SELECT 42');

    localStorage.setItem(preference, 'en');
    emit(preference);
    await waitFor(() => expect(i18n.language).toBe('en'));
    expect(getPreferenceError('ko')).toBeUndefined();
});

test('removing the active pack still clears this tab’s unsaved choice', async () => {
    await selectKoreanWhenStorageIsFull();
    localStorage.removeItem(packKey);
    emit(packKey);
    expect(i18n.language).toBe('en');
    expect(getPreferenceError('ko')).toBeUndefined();
    expect(localStorage.getItem(preference)).toBeNull();
});

test.each(['install', 'focus'])('recovering a previously selected pack on %s keeps the newer unsaved choice', async action => {
    await selectKoreanWhenStorageIsFull('ja');
    try {
        if (action === 'install') {
            await installLanguagePack('ja', async () => ja);
        } else {
            const { version, bytes } = manifest.ja;
            localStorage.setItem(getLanguagePackStorageKey('ja'), JSON.stringify({ version, bytes, data: ja }));
            refreshInstalledLanguages();
        }
        expect(isLanguageInstalled('ja')).toBe(true);
        expect(i18n.language).toBe('ko');
        expect(getPreferenceError('ko')).toBe('preference-full');
        expect(localStorage.getItem(preference)).toBe('ja');
    } finally {
        i18n.removeResourceBundle('ja', 'translation');
    }
});

test('explicit re-persist retries after quota recovery and never re-saves a remotely deleted pack preference', async () => {
    await selectKoreanWhenStorageIsFull();

    const { hasLanguagePreferenceMismatch, persistLanguagePreference } = await import('./languagePack');
    expect(hasLanguagePreferenceMismatch('ko')).toBe(true);
    persistLanguagePreference('ko');
    expect(localStorage.getItem(preference)).toBe('ko');

    // Now simulate remote deletion + preference='en' before storage event arrives.
    localStorage.removeItem(packKey);
    localStorage.setItem(preference, 'en');
    expect(hasLanguagePreferenceMismatch('ko')).toBe(true);
    persistLanguagePreference('ko');
    expect(localStorage.getItem(preference)).toBe('en');
    expect(i18n.language).toBe('en');
    expect(isLanguageInstalled('ko')).toBe(false);
});

test('delayed past removal, corrupt write, and quota-failed uninstall events do not cancel a newer install', async () => {
    // 1. Delayed multi-event sequence from a prior install -> uninstall -> clear before this install started.
    const pastSavedAt = Date.now() - 1000;
    const oldPayload = JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, savedAt: pastSavedAt, removedBefore: null });
    const oldMarker = `${pastSavedAt}:1:oldtok`;
    let resolveA!: (value: typeof ko) => void;
    const installA = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveA = resolve; }));
    window.dispatchEvent(new StorageEvent('storage', { key: packKey, oldValue: null, newValue: oldPayload, storageArea: localStorage }));
    window.dispatchEvent(new StorageEvent('storage', { key: packKey, oldValue: oldPayload, newValue: null, storageArea: localStorage }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'neo-web.language-pack-removed.ko', oldValue: null, newValue: oldMarker, storageArea: localStorage }));
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }));
    resolveA(ko);
    await expect(installA).resolves.toEqual(ko);
    expect(isLanguageInstalled('ko')).toBe(true);

    // 2. Delayed storage event for a pre-existing corrupt value already present before install started.
    await uninstallLanguagePack('ko');
    localStorage.setItem(packKey, '{bad');
    let resolveB!: (value: typeof ko) => void;
    const installB = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveB = resolve; }));
    window.dispatchEvent(new StorageEvent('storage', { key: packKey, oldValue: null, newValue: '{bad', storageArea: localStorage }));
    resolveB(ko);
    await expect(installB).resolves.toEqual(ko);
    expect(isLanguageInstalled('ko')).toBe(true);

    // 3. Delayed BroadcastChannel from a prior uninstallLanguagePack (pendingCleared: true) whose marker write hit quota.
    const originalBC = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    const channels: Array<{ listeners: Array<(event: MessageEvent) => void> }> = [];
    class MockBC {
        listeners: Array<(event: MessageEvent) => void> = [];
        constructor() { channels.push(this); }
        addEventListener(_type: string, fn: (event: MessageEvent) => void) { this.listeners.push(fn); }
        postMessage() {}
    }
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBC;
    try {
        await jest.isolateModulesAsync(async () => {
            localStorage.clear();
            const app = jest.requireActual<typeof import('./index')>('./index');
            let resolveC!: (value: typeof ko) => void;
            const installC = app.installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveC = resolve; }));
            for (const ch of channels) {
                for (const fn of ch.listeners) {
                    fn({ data: { type: 'uninstalled', code: 'ko', token: 'old-tok', markerWritten: false, previousToken: null, pendingCleared: true } } as MessageEvent);
                }
            }
            resolveC(ko);
            await expect(installC).resolves.toEqual(ko);
            expect(app.isLanguageInstalled('ko')).toBe(true);
        });
    } finally {
        (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = originalBC;
    }

    // 4. Delayed FIFO and reverse events from pre-install legacy pack, pre-cleared corrupt key, and removed-marker deletion.
    localStorage.clear();
    const legacyRaw = JSON.stringify({ version: manifest.ko.version, data: ko });
    for (const order of ['fifo', 'reverse'] as const) {
        let resolveD!: (value: typeof ko) => void;
        const installD = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveD = resolve; }));
        const events = [
            new StorageEvent('storage', { key: 'neo-web.language-pack.ko', oldValue: null, newValue: legacyRaw, storageArea: localStorage }),
            new StorageEvent('storage', { key: packKey, oldValue: null, newValue: '{bad', storageArea: localStorage }),
            new StorageEvent('storage', { key: 'neo-web.language-pack-removed.ko', oldValue: '100:1:old', newValue: null, storageArea: localStorage }),
            new StorageEvent('storage', { key: null, storageArea: localStorage }),
        ];
        for (const ev of order === 'fifo' ? events : [...events].reverse()) window.dispatchEvent(ev);
        resolveD(ko);
        await expect(installD).resolves.toEqual(ko);
        expect(isLanguageInstalled('ko')).toBe(true);
        await uninstallLanguagePack('ko');
        localStorage.clear();
    }

    // 5. Concurrent localStorage.clear() during commit invalidates the write instead of reviving it.
    let cleared = false;
    const rawSet = Storage.prototype.setItem;
    const setSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
        rawSet.call(this, k, v);
        if (!cleared && k === packKey) {
            cleared = true;
            setTimeout(() => { localStorage.clear(); }, 0);
        }
    });
    try {
        await expect(installLanguagePack('ko', async () => ko)).rejects.toMatchObject({ name: 'AbortError' });
        expect(isLanguageInstalled('ko')).toBe(false);
        expect(localStorage.getItem(packKey)).toBeNull();
    } finally { setSpy.mockRestore(); }
});

test('a delayed storage notification after the final write cannot undo this install', async () => {
    const originalSet = Storage.prototype.setItem;
    const writes: string[] = [];
    localStorage.setItem('draft', 'SELECT 42');
    const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, raw) {
        originalSet.call(this, key, raw);
        if (key !== packKey) return;
        writes.push(raw);
        if (!JSON.parse(raw).pending) {
            // The notification concerns an earlier change. The receiving tab reads the latest storage.
            setTimeout(() => emit('neo-web.language-pack.ko'), 0);
        }
    });
    try {
        await expect(installLanguagePack('ko', async () => ko)).resolves.toEqual(ko);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(isLanguageInstalled('ko')).toBe(true);
        expect(writes).toEqual([localStorage.getItem(packKey)]);
        expect(JSON.parse(writes[0]).data).toEqual(ko);
        expect(localStorage.getItem('draft')).toBe('SELECT 42');
    } finally { spy.mockRestore(); }
});

test('a tab that missed a completed install reuses it without downloading or overwriting it', async () => {
    const saved = JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, savedAt: 1 });
    localStorage.setItem(packKey, saved);
    localStorage.setItem('draft', 'SELECT 42');
    const load = jest.fn(async () => ko);
    const write = jest.spyOn(Storage.prototype, 'setItem');
    try {
        await installLanguagePack('ko', load);
        expect(localStorage.getItem(packKey) === saved).toBe(true);
        expect(write).not.toHaveBeenCalled();
        expect(load).not.toHaveBeenCalled();
        expect(isLanguageInstalled('ko')).toBe(true);
        expect(localStorage.getItem('draft')).toBe('SELECT 42');
    } finally { write.mockRestore(); }
});
