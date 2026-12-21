import { createHash } from 'node:crypto';
import { waitFor } from '@testing-library/react';
import ko from './locales/ko.json';
import en from './locales/en.json';
import { manifest } from 'virtual:language-packs';
import { getLanguagePackStorageKey, installLanguagePack } from './languagePack';

const loadI18n = () => {
    let instance: typeof import('./index').default;
    jest.isolateModules(() => { instance = jest.requireActual<typeof import('./index')>('./index').default; });
    return instance!;
};

beforeEach(() => { localStorage.clear(); document.documentElement.lang = ''; });
const originalFetch = global.fetch;
afterEach(() => { localStorage.clear(); global.fetch = originalFetch; });

test.each([['en', 'en'], ['fr', 'en'], ['ko', 'en'], [null, 'en']])('uses English for preference %s without an installed pack and never overwrites storage on startup', (stored, expected) => {
    if (stored !== null) localStorage.setItem('neo-web.language', stored);
    const i18n = loadI18n();
    expect(i18n.language).toBe(expected);
    expect(document.documentElement.lang).toBe(expected);
    expect(localStorage.getItem('neo-web.language')).toBe(stored);
});

test('restores an installed Korean pack and keeps unrelated data', async () => {
    localStorage.setItem('user-data', 'SELECT 1');
    await installLanguagePack('ko', async () => ko);
    localStorage.setItem('neo-web.language', 'ko');
    const i18n = loadI18n();
    expect(i18n.language).toBe('ko');
    expect(i18n.t('login.user.placeholder')).toBe('사용자');
    expect(document.documentElement.lang).toBe('ko');
    expect(localStorage.getItem('user-data')).toBe('SELECT 1');
});

test('English remains usable when browser storage is unavailable', () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('unavailable'); });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('unavailable'); });
    try {
        const i18n = loadI18n();
        expect(i18n.language).toBe('en');
        expect(i18n.t('login.user.placeholder')).toBe('User');
    } finally { get.mockRestore(); set.mockRestore(); }
});

const legacyPackKey = 'neo-web.language-pack.ko';
const packKey = getLanguagePackStorageKey('ko');
const oldPackData = { login: { user: { placeholder: '이전 사용자' } } };
const oldPackBytes = Buffer.from(JSON.stringify(oldPackData));
const oldPackVersion = createHash('sha256').update(oldPackBytes).digest('hex');
const oldPack = JSON.stringify({ version: oldPackVersion, bytes: oldPackBytes.byteLength, data: oldPackData });
const response = { ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer };

test('refreshes an active older pack in the background when ko is selected', async () => {
    localStorage.setItem(legacyPackKey, oldPack);
    localStorage.setItem('neo-web.language', 'ko');
    global.fetch = jest.fn().mockResolvedValue(response);
    const i18n = loadI18n();
    expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('이전 사용자');
    await waitFor(() => expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자'));
    expect(i18n.language).toBe('ko');
    expect(JSON.parse(localStorage.getItem(packKey)!).version).toBe(manifest.ko.version);
    expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('defers refreshing an inactive older pack while en is selected until ko is selected', async () => {
    localStorage.setItem(legacyPackKey, oldPack);
    localStorage.setItem('neo-web.language', 'en');
    global.fetch = jest.fn().mockResolvedValue(response);
    await jest.isolateModulesAsync(async () => {
        const app = jest.requireActual<typeof import('./index')>('./index');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(app.default.language).toBe('en');
        expect(app.default.t('login.user.placeholder', { lng: 'ko' })).toBe('이전 사용자');
        expect(global.fetch).not.toHaveBeenCalled();
        expect(localStorage.getItem(packKey)).toBeNull();
        await app.selectLanguage('ko');
        await waitFor(() => expect(app.default.t('login.user.placeholder')).toBe('사용자'));
        expect(JSON.parse(localStorage.getItem(packKey)!).version).toBe(manifest.ko.version);
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});

test('an offline refresh keeps the old data and falls back to English only for missing messages', async () => {
    localStorage.setItem(legacyPackKey, oldPack);
    localStorage.setItem('neo-web.language', 'ko');
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    const i18n = loadI18n();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(i18n.language).toBe('ko');
    expect(i18n.t('login.user.placeholder')).toBe('이전 사용자');
    expect(i18n.t('timer-ui.last-error.label')).toBe('Last Error');
    expect(localStorage.getItem(legacyPackKey)).toBe(oldPack);
});

test('a preference alone never silently installs a missing pack', async () => {
    localStorage.setItem('neo-web.language', 'ko');
    global.fetch = jest.fn().mockResolvedValue(response);
    await jest.isolateModulesAsync(async () => {
        const app = jest.requireActual<typeof import('./index')>('./index');
        expect(global.fetch).not.toHaveBeenCalled();
        expect(app.default.hasResourceBundle('ko', 'translation')).toBe(false);
        expect(app.default.language).toBe('en');
        expect(localStorage.getItem('neo-web.language')).toBe('ko');
        app.persistLanguagePreference('en');
        expect(localStorage.getItem('neo-web.language')).toBe('en');
    });
});

test('an additional registered language has independent requests, cache, chart labels and uninstall', async () => {
    const extra = { code: 'fr', name: 'Français', locale: 'fr-FR' };
    // French has a 'many' category as well as 'one' and 'other'.
    const french = { ...JSON.parse(JSON.stringify(en), (_key, value) => {
        if (value && typeof value === 'object') {
            for (const name of Object.keys(value)) {
                if (name.endsWith('_other')) value[name.replace(/_other$/, '_many')] = value[name];
            }
        }
        return value;
    }), login: { ...en.login, user: { ...en.login.user, placeholder: 'Utilisateur' } } };
    jest.doMock('./languages', () => {
        const original = jest.requireActual<typeof import('./languages')>('./languages');
        const packs = [...original.packs, extra];
        const languages = [original.builtIn, ...packs];
        return {
            ...original,
            packs,
            getAvailableLanguages: () => languages,
            getLanguage: (code: string) => languages.find(language => language.code === code),
        };
    });
    const frenchBytes = Buffer.from(JSON.stringify(french));
    const frenchVersion = createHash('sha256').update(frenchBytes).digest('hex');
    jest.doMock('virtual:language-packs', () => ({ manifest: { ...manifest, fr: { version: frenchVersion, bytes: frenchBytes.byteLength, path: 'i18n/fr.json.gz' } } }));
    try {
        const second = loadI18n();
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            await Promise.all([app.installLanguagePack('ko', async () => ko), app.installLanguagePack('fr', async () => french)]);
            await app.selectLanguage('fr');
            expect(app.default.t('login.user.placeholder')).toBe('Utilisateur');
            const frKey = app.getLanguagePackStorageKey('fr');
            const stored = localStorage.getItem(frKey);
            expect(JSON.parse(stored!).version).toBe(frenchVersion);
            const syncFrench = () => window.dispatchEvent(new StorageEvent('storage', { key: frKey, storageArea: localStorage }));
            syncFrench();
            expect(second.t('login.user.placeholder', { lng: 'fr' })).toBe('Utilisateur');
            await app.uninstallLanguagePack('ko');
            expect(app.default.language).toBe('fr');
            expect(localStorage.getItem(frKey)).toBe(stored);
            expect(app.isLanguageInstalled('ko')).toBe(false);
            expect(app.default.t('login.user.placeholder')).toBe('Utilisateur');
            await app.uninstallLanguagePack('fr');
            syncFrench();
            expect(second.hasResourceBundle('fr', 'translation')).toBe(false);
            expect(app.default.language).toBe('en');
            expect(app.isLanguageInstalled('fr')).toBe(false);
            expect(localStorage.getItem(frKey)).toBeNull();
            expect(app.default.t('login.user.placeholder')).toBe(en.login.user.placeholder);
        });
    } finally {
        jest.dontMock('./languages');
        jest.dontMock('virtual:language-packs');
    }
});

test.each(['current', 'stale'] as const)('reads a cached pack only once during startup (%s)', (kind) => {
    const key = kind === 'current' ? packKey : legacyPackKey;
    const raw = kind === 'current' ? JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko }) : oldPack;
    localStorage.setItem(key, raw);
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    const get = jest.spyOn(Storage.prototype, 'getItem');
    const parse = jest.spyOn(JSON, 'parse');
    try {
        expect(loadI18n().hasResourceBundle('ko', 'translation')).toBe(true);
        expect(get.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
        expect(parse.mock.calls.filter(([value]) => value === raw)).toHaveLength(1);
    } finally { get.mockRestore(); parse.mockRestore(); }
});

test('two fresh tabs with no preference agree after installation and explicit selection', async () => {
    const second = loadI18n();
    await jest.isolateModulesAsync(async () => {
        const first = jest.requireActual<typeof import('./index')>('./index');
        expect(first.default.language).toBe('en');
        expect(second.language).toBe('en');
        expect(localStorage.getItem('neo-web.language')).toBeNull();
        await first.installLanguagePack('ko', async () => ko);
        window.dispatchEvent(new StorageEvent('storage', { key: packKey, storageArea: localStorage }));
        expect(first.default.language).toBe('en');
        expect(second.language).toBe('en');
        const key = 'neo-web.language';
        const oldValue = localStorage.getItem(key);
        expect(oldValue).toBeNull();
        await first.selectLanguage('ko');
        const newValue = localStorage.getItem(key);
        expect(newValue).toBe('ko');
        window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage }));
        expect(first.default.language).toBe('ko');
        expect(second.language).toBe('ko');
        expect(Object.keys(localStorage).sort()).toEqual([key, packKey]);
    });
});

test('two tabs booting with a missing pack preserve the stored preference and both restore Korean upon installation', async () => {
    localStorage.setItem('neo-web.language', 'ko');
    const second = loadI18n();
    await jest.isolateModulesAsync(async () => {
        const first = jest.requireActual<typeof import('./index')>('./index');
        expect(first.default.language).toBe('en');
        expect(second.language).toBe('en');
        expect(localStorage.getItem('neo-web.language')).toBe('ko');
        await first.installLanguagePack('ko', async () => ko);
        window.dispatchEvent(new StorageEvent('storage', { key: packKey, storageArea: localStorage }));
        await waitFor(() => {
            expect(first.default.language).toBe('ko');
            expect(second.language).toBe('ko');
        });
        expect(Object.keys(localStorage).sort()).toEqual(['neo-web.language', packKey]);
    });
});

test('a slow-starting tab catches up instead of overwriting another tab selection made during initialization', async () => {
    let secondTab!: typeof import('./index');
    await jest.isolateModulesAsync(async () => {
        const raw = jest.requireActual<typeof import('i18next')>('i18next');
        const engine = raw.default ?? raw;
        const onInitialized = () => {
            engine.off('initialized', onInitialized);
            // Simulate another tab installing and selecting Korean while this tab is still inside init().
            localStorage.setItem(packKey, JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, savedAt: Date.now() }));
            localStorage.setItem('neo-web.language', 'ko');
        };
        engine.on('initialized', onInitialized);
        secondTab = jest.requireActual<typeof import('./index')>('./index');
    });
    await waitFor(() => expect(secondTab.default.language).toBe('ko'));
    expect(document.documentElement.lang).toBe('ko');
    expect(localStorage.getItem('neo-web.language')).toBe('ko');
    expect(secondTab.default.t('login.user.placeholder')).toBe('사용자');
});

test('a tab with blocked pack reads or missing manifest bytes falls back locally without clobbering another tab preference', async () => {
    await installLanguagePack('ko', async () => ko);
    localStorage.setItem('neo-web.language', 'ko');
    const healthy = loadI18n();
    expect(healthy.language).toBe('ko');

    // Case 1: second tab hits a storage read error on the pack key only.
    const rawGet = Storage.prototype.getItem;
    const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) {
        if (k === packKey) throw new DOMException('denied', 'SecurityError');
        return rawGet.call(this, k);
    });
    try {
        const blocked = loadI18n();
        expect(blocked.language).toBe('en');
    } finally { getSpy.mockRestore(); }
    expect(localStorage.getItem('neo-web.language')).toBe('ko');
    expect(healthy.language).toBe('ko');

    // Case 2: second tab boots with malformed manifest metadata (missing bytes).
    jest.doMock('virtual:language-packs', () => ({
        baseUrl: '/web/ui/',
        manifest: { ko: { version: manifest.ko.version, path: manifest.ko.path } },
    }));
    try {
        const malformed = loadI18n();
        expect(malformed.language).toBe('en');
    } finally { jest.dontMock('virtual:language-packs'); }
    expect(localStorage.getItem('neo-web.language')).toBe('ko');
    expect(healthy.language).toBe('ko');
});
