import { createHash } from 'node:crypto';
import ko from './locales/ko.json';
import { manifest } from 'virtual:language-packs';
import { readCache } from './languagePack';
import * as schema from './schema';
import i18n, {
    downloadLanguagePack, getAvailableLanguages, getLanguagePackStorageKey, installLanguagePack, isLanguageInstalled,
    selectLanguage, uninstallLanguagePack,
} from './index';

const hashPack = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const staleEntry = (data: unknown) => {
    const encoded = Buffer.from(JSON.stringify(data));
    const version = createHash('sha256').update(encoded).digest('hex');
    return { version, key: `neo-web.language-pack.ko.${version}`, raw: JSON.stringify({ version, bytes: encoded.byteLength, data }) };
};

beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    i18n.removeResourceBundle('ko', 'translation');
});

test('installation saves the verified language without changing unrelated data', async () => {
    localStorage.setItem('user-data', 'SELECT 1');
    localStorage.setItem('neo-web.language-pack.ko.notes', 'SAVED');
    localStorage.setItem('neo-web.language-pack.ko.', JSON.stringify({ version: manifest.ko.version, data: ko }));
    expect(readCache('ko')).toBeNull();
    const install = installLanguagePack('ko', async () => ko);
    const duringKeys = Object.keys(localStorage).sort();
    expect(duringKeys.filter(k => !k.startsWith('neo-web.language-pack-pending.ko.'))).toEqual([
        'neo-web.language',
        'neo-web.language-pack.ko.',
        'neo-web.language-pack.ko.notes',
        'user-data',
    ]);
    await install;
    expect(Object.keys(localStorage).filter(k => k.startsWith('neo-web.language-pack-pending.'))).toEqual([]);
    expect(JSON.parse(localStorage.getItem(getLanguagePackStorageKey('ko'))!)).toMatchObject({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, savedAt: expect.any(Number) });
    expect(readCache('ko')?.data).toEqual(ko);
    expect(localStorage.getItem('user-data')).toBe('SELECT 1');
    expect(localStorage.getItem('neo-web.language-pack.ko.notes')).toBe('SAVED');
    await uninstallLanguagePack('ko');
    expect(localStorage.getItem('neo-web.language-pack.ko.notes')).toBe('SAVED');
    expect(localStorage.getItem('neo-web.language-pack.ko.')).not.toBeNull();
    expect(readCache('ko')).toBeNull();
});

test.each(['download', 'injected loader'])('installation validates the %s exactly once before saving', async source => {
    const previous = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    const validate = jest.spyOn(schema, 'validateBundle');
    try {
        const load = source === 'download' ? undefined : async () => ko;
        await installLanguagePack('ko', load);
        expect(validate).toHaveBeenCalledTimes(1);
        expect(validate).toHaveBeenCalledWith(ko, expect.any(Object), 'ko-KR');
        expect(global.fetch).toHaveBeenCalledTimes(load ? 0 : 1);
        expect(JSON.parse(localStorage.getItem(getLanguagePackStorageKey('ko'))!)).toMatchObject({ version: manifest.ko.version, data: ko, savedAt: expect.any(Number) });
    } finally {
        validate.mockRestore();
        global.fetch = previous;
    }
});

test('installation, selection, removal and reinstallation use only preference, pack, and cleanup removal marker', async () => {
    const set = jest.spyOn(Storage.prototype, 'setItem');
    const remove = jest.spyOn(Storage.prototype, 'removeItem');
    try {
        await installLanguagePack('ko', async () => ko);
        await selectLanguage('ko');
        await uninstallLanguagePack('ko');
        await installLanguagePack('ko', async () => ko);
        const key = getLanguagePackStorageKey('ko');
        const removedKey = 'neo-web.language-pack-removed.ko';
        const setKeys = set.mock.calls.map(([k]) => k).filter(k => !k.startsWith('neo-web.language-pack-pending.ko.'));
        const removedKeys = remove.mock.calls.map(([k]) => k).filter(k => !k.startsWith('neo-web.language-pack-pending.ko.'));
        expect(setKeys).toEqual([
            key, 'neo-web.language', 'neo-web.language', removedKey, key,
        ]);
        expect(removedKeys).toEqual([key]);
        expect(Object.keys(localStorage).filter(k => k.startsWith('neo-web.language-pack-pending.'))).toEqual([]);
        expect(localStorage.getItem('neo-web.language')).toBe('en');
        expect(localStorage.getItem(removedKey)).toEqual(expect.any(String));
        expect(readCache('ko')?.data).toEqual(ko);
    } finally { set.mockRestore(); remove.mockRestore(); }
});

test('a failed or invalid download keeps the previously installed language', async () => {
    await installLanguagePack('ko', async () => ko);
    await expect(installLanguagePack('ko', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    await expect(installLanguagePack('ko', async () => ({}) as typeof ko)).rejects.toThrow();
    expect(readCache('ko')?.data).toEqual(ko);
});

test('an older installed pack is still usable while an update is needed', async () => {
    const old = { login: { user: { placeholder: '이전 사용자' } } };
    const { raw } = staleEntry(old);
    localStorage.setItem('neo-web.language-pack.ko', raw);
    expect(readCache('ko')).toMatchObject({ stale: true, data: old });
    await expect(installLanguagePack('ko', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(readCache('ko')?.data).toEqual(old);
});

test('a storage failure does not claim the pack was installed', async () => {
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    try {
        await expect(installLanguagePack('ko', async () => ko)).rejects.toThrow('full');
        expect(readCache('ko')).toBeNull();
    } finally { set.mockRestore(); }
});

test('a damaged current pack is not treated as installed', () => {
    localStorage.setItem('neo-web.language-pack.ko', JSON.stringify({ version: manifest.ko.version, data: { login: { user: { placeholder: '사용자' } } } }));
    expect(readCache('ko')).toBeNull();
    expect(isLanguageInstalled('ko')).toBe(false);
});

test('only registered, downloadable languages may be written or removed', async () => {
    expect(getAvailableLanguages()[0]).toMatchObject({ code: 'en', name: 'English' });
    expect(isLanguageInstalled('en')).toBe(true);
    expect(readCache('en')).toBeNull();
    expect(isLanguageInstalled('unknown')).toBe(false);
    const load = jest.fn();
    for (const code of ['en', 'unknown', 'toString', '../ko']) {
        await expect(installLanguagePack(code, load)).rejects.toThrow();
        await expect(uninstallLanguagePack(code)).rejects.toThrow();
        await expect(downloadLanguagePack(code)).rejects.toThrow('Not a downloadable language');
    }
    expect(load).not.toHaveBeenCalled();
    expect(i18n.t('login.user.placeholder')).toBe('User');
});

test('simultaneous installs share one request for each code', async () => {
    const load = jest.fn(async () => ko);
    await Promise.all([installLanguagePack('ko', load), installLanguagePack('ko', load)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(getLanguagePackStorageKey('ko')).toBe(`neo-web.language-pack.ko.${manifest.ko.version}`);
    expect(isLanguageInstalled('ko')).toBe(true);
    expect(readCache('ko')?.stale).toBe(false);
});

test.each(['en', 'ko'])('uninstall while %s is active preserves workspace, tabs, editor and dashboard values', async (active) => {
    const other = {
        workspace: JSON.stringify({ tabs: ['main.sql', 'sensors.dsh'], active: 1 }),
        'main.sql': "SELECT * FROM t WHERE name = '한국어'",
        'sensors.dsh': JSON.stringify({ panels: [{ title: 'English', color: '#19ff00' }] }),
        'neo.theme.state': 'unrelated',
    };
    for (const [key, value] of Object.entries(other)) localStorage.setItem(key, value);
    await installLanguagePack('ko', async () => ko);
    await selectLanguage(active);
    expect(i18n.getResource('ko', 'translation', 'login')).toEqual(ko.login);
    await uninstallLanguagePack('ko');
    expect(Object.fromEntries(Object.entries(localStorage))).toEqual({
        ...other,
        'neo-web.language': 'en',
        'neo-web.language-pack-removed.ko': expect.any(String),
    });
    expect(i18n.language).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(isLanguageInstalled('ko')).toBe(false);
    expect(i18n.getResource('ko', 'translation', 'login')).toBeUndefined();
    await expect(selectLanguage('ko')).rejects.toThrow();
});

test('uninstall during the initial download prevents late persistence', async () => {
    const pending = installLanguagePack('ko', async () => ko);
    await uninstallLanguagePack('ko');
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(readCache('ko')).toBeNull();
    expect(isLanguageInstalled('ko')).toBe(false);
});

test('HTTP and parsing errors keep the current pack intact', async () => {
    const previous = global.fetch;
    const fetchPack = jest.fn().mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new TextEncoder().encode('not-json').buffer });
    try {
        global.fetch = fetchPack;
        await installLanguagePack('ko', async () => ko);
        await expect(installLanguagePack('ko')).rejects.toThrow('404');
        await expect(installLanguagePack('ko')).rejects.toThrow();
        expect(fetchPack).toHaveBeenCalledWith(`/web/ui/i18n/ko.json.gz?v=${manifest.ko.version}`, { signal: expect.any(AbortSignal) });
        expect(readCache('ko')?.data).toEqual(ko);
    } finally { global.fetch = previous; }
});

test.each(['사용쟈', '이미 지난 버전'])('rejects a stale, structurally valid payload (%s) without replacing the cache', async (value) => {
    const previous = global.fetch;
    try {
        await installLanguagePack('ko', async () => ko);
        const before = localStorage.getItem(getLanguagePackStorageKey('ko'));
        const stale = JSON.stringify(ko).replace('사용자', value);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(stale).buffer });
        await expect(installLanguagePack('ko')).rejects.toThrow(/integrity/);
        expect(localStorage.getItem(getLanguagePackStorageKey('ko'))).toEqual(before);
        expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자');
    } finally { global.fetch = previous; }
});

test('rejects a pack with a typo in an interpolation variable', async () => {
    const invalid = { ...ko, settings: { ...ko.settings, language: { ...ko.settings.language, uninstall: { ...ko.settings.language.uninstall, label: '{{lang}} 삭제' } } } };
    await expect(installLanguagePack('ko', async () => invalid)).rejects.toThrow('Invalid language pack');
    expect(readCache('ko')).toBeNull();
});

test('updating replaces removed keys instead of merging old resources', async () => {
    i18n.addResourceBundle('ko', 'translation', { obsolete: 'previous', settings: { obsolete: 'previous' } });
    await installLanguagePack('ko', async () => ko);
    expect(i18n.getResource('ko', 'translation', 'obsolete')).toBeUndefined();
    expect(i18n.getResource('ko', 'translation', 'settings.obsolete')).toBeUndefined();
});

test('a quota error on update leaves the previous cache, translations and workspace intact', async () => {
    const oldData = { login: { user: { placeholder: '기존' } } };
    const { key, raw: old } = staleEntry(oldData);
    localStorage.setItem(key, old);
    localStorage.setItem('draft', 'SELECT 3');
    i18n.addResourceBundle('ko', 'translation', oldData);
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
    try {
        await expect(installLanguagePack('ko', async () => ko)).rejects.toMatchObject({ name: 'QuotaExceededError' });
        expect(localStorage.getItem(key)).toBe(old);
        expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('기존');
        expect(localStorage.getItem('draft')).toBe('SELECT 3');
    } finally { set.mockRestore(); }
});

test.each(['future', 'ss'] as const)('rejects missing Moment placeholders in %s without replacing the installed pack', async (key) => {
    await installLanguagePack('ko', async () => ko);
    const before = localStorage.getItem(getLanguagePackStorageKey('ko'));
    const invalid = { ...ko, 'relative-time': { ...ko['relative-time'], [key]: 'missing' } };
    await expect(installLanguagePack('ko', async () => invalid)).rejects.toThrow('Invalid language pack');
    expect(localStorage.getItem(getLanguagePackStorageKey('ko'))).toEqual(before);
});

test('an old pack keeps only compatible labels and cannot override Moment with damaged strings', () => {
    const oldData = { 'relative-time': { future: 'wrong %d', ss: '%d초' }, obsolete: 'ignore' };
    const { key, raw } = staleEntry(oldData);
    localStorage.setItem(key, raw);
    expect(readCache('ko')?.data).toEqual({ 'relative-time': { ss: '%d초' } });
    expect(localStorage.getItem(key)).toBe(raw);
});

test('rejects a cached pack whose version matches manifest but content hash does not', () => {
    const tampered = { ...ko, login: { ...ko.login, user: { placeholder: '이용자' } } };
    localStorage.setItem(getLanguagePackStorageKey('ko'), JSON.stringify({ version: manifest.ko.version, data: tampered }));
    expect(readCache('ko')).toBeNull();
    localStorage.clear();
    localStorage.setItem('neo-web.language-pack.ko', JSON.stringify({ version: manifest.ko.version, data: tampered }));
    expect(readCache('ko')).toBeNull();
});

test('rejects stale packs whose SHA-256, version format, or versioned key suffix fails verification', () => {
    const original = { login: { user: { placeholder: '이전 사용자' } } };
    const tampered = { login: { user: { placeholder: '변조됨' } } };
    const { key, version } = staleEntry(original);
    // Tampered payload under an older valid SHA-256 key
    localStorage.setItem(key, JSON.stringify({ version, data: tampered }));
    expect(readCache('ko')).toBeNull();
    // Forged non-SHA-256 version string
    localStorage.clear();
    localStorage.setItem('neo-web.language-pack.ko.old', JSON.stringify({ version: 'old', data: tampered }));
    expect(readCache('ko')).toBeNull();
    // Mismatched versioned key suffix (including under current manifest key)
    localStorage.clear();
    localStorage.setItem(getLanguagePackStorageKey('ko'), JSON.stringify({ version, data: original }));
    expect(readCache('ko')).toBeNull();
    localStorage.clear();
    localStorage.setItem(`neo-web.language-pack.ko.${'0'.repeat(64)}`, JSON.stringify({ version, data: original }));
    expect(readCache('ko')).toBeNull();
});

test('caps cached versions per language deterministically and removes all versions on uninstall', async () => {
    const make = (label: string, savedAt: number) => {
        const data = { login: { ...ko.login, user: { ...ko.login.user, placeholder: label } } };
        const encoded = Buffer.from(JSON.stringify(data));
        const version = createHash('sha256').update(encoded).digest('hex');
        return { key: `neo-web.language-pack.ko.${version}`, raw: JSON.stringify({ version, bytes: encoded.byteLength, data, savedAt }) };
    };
    const legacy = make('legacy', 1);
    const v1 = make('v1', 10);
    const v2 = make('v2', 20);
    const v3 = make('v3', 30);
    const v4 = make('v4', 40);
    const v5 = make('v5', 50);
    localStorage.setItem('neo-web.language-pack.ko', legacy.raw);
    for (const item of [v1, v2, v3, v4, v5]) localStorage.setItem(item.key, item.raw);
    await installLanguagePack('ko', async () => ko);
    const remaining = Object.keys(localStorage).filter(k => k.startsWith('neo-web.language-pack.ko'));
    expect(remaining).toHaveLength(5);
    expect(remaining).toContain(getLanguagePackStorageKey('ko'));
    expect(remaining).toContain(v5.key);
    expect(remaining).toContain(v4.key);
    expect(remaining).toContain(v3.key);
    expect(remaining).toContain(v2.key);
    expect(remaining).not.toContain('neo-web.language-pack.ko');
    expect(remaining).not.toContain(v1.key);
    await uninstallLanguagePack('ko');
    expect(Object.keys(localStorage).filter(k => k.startsWith('neo-web.language-pack.ko'))).toEqual([]);
});

test('rejects multiline placeholders, non-ASCII placeholder whitespace, and nested component tags in pack validation', async () => {
    const withNewline = {
        ...ko,
        'group-widget': { ...ko['group-widget'], items: { label_other: '항목 {{\ncount}}개' } },
    };
    const withNbsp = {
        ...ko,
        'group-widget': { ...ko['group-widget'], items: { label_other: '항목 {{\u00A0count\u00A0}}개' } },
    };
    const withNestedTags = {
        ...ko,
        'pkg-confirm': {
            ...ko['pkg-confirm'],
            install: { ...ko['pkg-confirm'].install, version: { body: '<name>{{name}} <version>{{version}}</version></name> 설치' } },
        },
    };
    await expect(installLanguagePack('ko', async () => withNewline)).rejects.toThrow('Invalid language pack');
    await expect(installLanguagePack('ko', async () => withNbsp)).rejects.toThrow('Invalid language pack');
    await expect(installLanguagePack('ko', async () => withNestedTags)).rejects.toThrow('Invalid language pack');
    // Stale validation must drop NBSP placeholders too so TaggedText/datePickerLocale never receive unmatched tokens.
    const staleWithNbsp = staleEntry({
        login: { user: { placeholder: '사용자' } },
        'group-widget': { items: { label_other: '항목 {{\u00A0count\u00A0}}개' } },
        'calendar-locale': { ...ko['calendar-locale'], controls: { ...ko['calendar-locale'].controls, hoursClockNumber: '{{\u00A0hours\u00A0}}시간' } },
    });
    localStorage.setItem(staleWithNbsp.key, staleWithNbsp.raw);
    const cached = readCache('ko');
    expect(cached?.data['group-widget']).toBeUndefined();
    expect((cached?.data['calendar-locale'] as Record<string, any>)?.controls?.hoursClockNumber).toBeUndefined();
});

test('rejects a tampered custom-loader payload without overwriting a valid cached pack', async () => {
    await installLanguagePack('ko', async () => ko);
    const before = localStorage.getItem(getLanguagePackStorageKey('ko'));
    const tampered = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '사용쟈' } } };
    await expect(installLanguagePack('ko', async () => tampered)).rejects.toThrow(/integrity/);
    expect(localStorage.getItem(getLanguagePackStorageKey('ko'))).toBe(before);
    expect(readCache('ko')?.data).toEqual(ko);
    expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자');
});

test('rejects $t(...) nesting syntax and invalid calendar monthAndYear formats in strict and stale packs', async () => {
    const withNesting = {
        ...ko,
        'new-board': { ...ko['new-board'], 'load-error': { error: '오류 $t({{reason}})' } },
    };
    const withMinutes = {
        ...ko,
        'calendar-locale': { ...ko['calendar-locale'], monthAndYear: 'YYYY년 mm월' },
    };
    const withTripleY = {
        ...ko,
        'calendar-locale': { ...ko['calendar-locale'], monthAndYear: 'YYY년 M월' },
    };
    const withStaticDate = {
        ...ko,
        'calendar-locale': { ...ko['calendar-locale'], monthAndYear: '2025년 1월' },
    };
    await expect(installLanguagePack('ko', async () => withNesting)).rejects.toThrow('Invalid language pack');
    await expect(installLanguagePack('ko', async () => withMinutes)).rejects.toThrow('Invalid language pack');
    await expect(installLanguagePack('ko', async () => withTripleY)).rejects.toThrow('Invalid language pack');
    await expect(installLanguagePack('ko', async () => withStaticDate)).rejects.toThrow('Invalid language pack');

    const stale = staleEntry({
        login: { user: { placeholder: '사용자' } },
        'new-board': { 'load-error': { error: '오류 $t({{reason}})' } },
        'calendar-locale': { ...ko['calendar-locale'], monthAndYear: 'YYY-MM' },
    });
    localStorage.setItem(stale.key, stale.raw);
    const cached = readCache('ko');
    expect(cached?.data['new-board']).toBeUndefined();
    expect((cached?.data['calendar-locale'] as Record<string, unknown>)?.monthAndYear).toBeUndefined();
});

test('fails closed when a manifest entry omits bytes or carries a non-string version', async () => {
    const previous = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    const badEntries = [
        { version: manifest.ko.version, path: manifest.ko.path },
        { version: Object.assign(Object.create(null), { toString: null }), path: manifest.ko.path, bytes: manifest.ko.bytes },
        { version: [manifest.ko.version], path: manifest.ko.path, bytes: manifest.ko.bytes },
    ];
    try {
        for (const entry of badEntries) {
            localStorage.clear();
            localStorage.setItem(getLanguagePackStorageKey('ko'), JSON.stringify({ version: manifest.ko.version, data: ko, savedAt: Date.now() }));
            const stale = staleEntry({ login: { user: { placeholder: '구버전' } } });
            localStorage.setItem(stale.key, stale.raw);
            jest.doMock('virtual:language-packs', () => ({
                baseUrl: '/web/ui/',
                manifest: { ko: entry },
            }));
            try {
                await jest.isolateModulesAsync(async () => {
                    const app = jest.requireActual<typeof import('./index')>('./index');
                    const pack = jest.requireActual<typeof import('./languagePack')>('./languagePack');
                    expect(app.default.language).toBe('en');
                    expect(pack.getLanguagePackStorageKey('ko')).toBeTruthy();
                    expect(pack.readCache('ko')).toBeNull();
                    await expect(pack.downloadLanguagePack('ko')).rejects.toThrow(/integrity/);
                    await expect(pack.installLanguagePack('ko', async () => ko)).rejects.toThrow(/integrity/);
                    expect(pack.readCache('ko')).toBeNull();
                });
            } finally {
                jest.dontMock('virtual:language-packs');
            }
        }
    } finally {
        global.fetch = previous;
    }
});

test('readCache picks the newest savedAt stale pack and prefers versioned keys over legacy regardless of storage order', () => {
    const make = (label: string, savedAt: number) => {
        const data = { login: { user: { placeholder: label } } };
        const encoded = Buffer.from(JSON.stringify(data));
        const version = createHash('sha256').update(encoded).digest('hex');
        return { key: `neo-web.language-pack.ko.${version}`, raw: JSON.stringify({ version, bytes: encoded.byteLength, data, savedAt }) };
    };
    const v6 = make('v6', 6);
    const v7 = make('v7', 7);
    const v8 = make('v8', 8);
    const v9 = make('v9', 9);
    const v10 = make('v10', 10);
    const legacyNew = make('legacy-new', 999);
    // Insert deliberately out of savedAt order (matching Chromium hash-table order 9, 10, 7, 8, 6 + legacy)
    for (const item of [v9, v10, v7, v8, v6]) localStorage.setItem(item.key, item.raw);
    localStorage.setItem('neo-web.language-pack.ko', legacyNew.raw);
    expect(readCache('ko')).toMatchObject({ key: v10.key, stale: true, data: { login: { user: { placeholder: 'v10' } } } });
});

test('an old pack with shortened reference table rows or incomplete hint objects drops the broken section', () => {
    const outdated = {
        ...ko,
        'timer-reference': {
            ...ko['timer-reference'],
            spec: { ...ko['timer-reference'].spec, rows: ko['timer-reference'].spec.rows.slice(0, -1) },
            hints: ko['timer-reference'].hints.map((hint, idx) => (idx === 0 ? { name: hint.name } : hint)),
        },
        'subscriber-reference': {
            ...ko['subscriber-reference'],
            options: { ...ko['subscriber-reference'].options, rows: ko['subscriber-reference'].options.rows.slice(0, -1) },
        },
    };
    const { key, raw } = staleEntry(outdated);
    localStorage.setItem(key, raw);
    const cached = readCache('ko');
    expect(cached?.stale).toBe(true);
    expect((cached?.data['timer-reference'] as Record<string, unknown>)?.spec).toBeUndefined();
    expect((cached?.data['timer-reference'] as Record<string, unknown>)?.hints).toBeUndefined();
    expect((cached?.data['subscriber-reference'] as Record<string, unknown>)?.options).toBeUndefined();
    expect((cached?.data['timer-reference'] as Record<string, unknown>)?.cron).toEqual(ko['timer-reference'].cron);
});

test('the downloader also protects against an unnormalized base from the host', async () => {
    const previous = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    jest.doMock('virtual:language-packs', () => ({ baseUrl: '/web/ui', manifest }));
    try {
        await jest.isolateModulesAsync(async () => {
            const pack = jest.requireActual<typeof import('./languagePack')>('./languagePack');
            await expect(pack.downloadLanguagePack('ko')).resolves.toEqual(ko);
            expect(global.fetch).toHaveBeenCalledWith('/web/ui/i18n/ko.json.gz?v=' + manifest.ko.version, expect.anything());
        });
    } finally {
        global.fetch = previous;
        jest.dontMock('virtual:language-packs');
    }
});

test('rejects stale packs with mismatched bytes, preserves usable stale packs ahead of incompatible ones, and keeps unreadable packs during prune', async () => {
    const usable = { login: { user: { placeholder: '이전 사용자' } } };
    const usableHash = hashPack(usable);
    const usableKey = `neo-web.language-pack.ko.${usableHash}`;
    // Mismatched bytes on stale pack must be rejected even with matching SHA-256.
    localStorage.setItem(usableKey, JSON.stringify({ version: usableHash, bytes: 1, data: usable, savedAt: 1 }));
    expect(readCache('ko')).toBeNull();

    // Usable stale pack (savedAt=1) must not be evicted by 4 incompatible stale packs (savedAt=2..5).
    localStorage.setItem(usableKey, JSON.stringify({ version: usableHash, bytes: Buffer.byteLength(JSON.stringify(usable)), data: usable, savedAt: 1 }));
    for (let i = 2; i <= 5; i++) {
        const incompat = { removedKey: String(i) };
        const h = hashPack(incompat);
        localStorage.setItem(`neo-web.language-pack.ko.${h}`, JSON.stringify({ version: h, data: incompat, savedAt: i }));
    }
    await installLanguagePack('ko', async () => ko);
    expect(localStorage.getItem(usableKey)).not.toBeNull();
    localStorage.removeItem(getLanguagePackStorageKey('ko'));
    expect(readCache('ko')?.key).toBe(usableKey);

    // Transient read error during prune must never delete a valid older pack.
    const saved = localStorage.getItem(usableKey);
    const rawGet = Storage.prototype.getItem;
    let thrown = false;
    const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) {
        if (k === usableKey && rawGet.call(this, getLanguagePackStorageKey('ko')) && !thrown) {
            thrown = true;
            throw new Error('transient read error');
        }
        return rawGet.call(this, k);
    });
    try {
        await installLanguagePack('ko', async () => ko);
    } finally { getSpy.mockRestore(); }
    expect(thrown).toBe(true);
    expect(localStorage.getItem(usableKey)).toBe(saved);
});

test('handles null manifest without crashing English startup and never deletes non-pack keys on malformed manifest version', async () => {
    localStorage.setItem('neo-web.language-pack.ko.notes', 'KEEP');
    jest.doMock('virtual:language-packs', () => ({ baseUrl: '/web/ui/', manifest: null }));
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            expect(app.default.language).toBe('en');
            expect(app.default.t('login.user.placeholder')).toBe('User');
            expect(app.isLanguageInstalled('ko')).toBe(false);
        });
    } finally { jest.dontMock('virtual:language-packs'); }

    jest.doMock('virtual:language-packs', () => ({
        baseUrl: '/web/ui/',
        manifest: { ko: { version: 'notes', path: manifest.ko.path, bytes: manifest.ko.bytes } },
    }));
    try {
        await jest.isolateModulesAsync(async () => {
            const app = jest.requireActual<typeof import('./index')>('./index');
            await expect(app.uninstallLanguagePack('ko')).rejects.toThrow();
        });
    } finally { jest.dontMock('virtual:language-packs'); }
    expect(localStorage.getItem('neo-web.language-pack.ko.notes')).toBe('KEEP');
});

test('returns undefined from readCache when reading the removed marker fails so superseded packs are never loaded', () => {
    const key = getLanguagePackStorageKey('ko');
    localStorage.setItem(key, JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, removedBefore: null }));
    localStorage.setItem('neo-web.language-pack-removed.ko', 'after');
    const rawGet = Storage.prototype.getItem;
    const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) {
        if (k === 'neo-web.language-pack-removed.ko') throw new Error('unreadable');
        return rawGet.call(this, k);
    });
    try {
        expect(readCache('ko')).toBeUndefined();
    } finally { getSpy.mockRestore(); }
    expect(readCache('ko')).toBeNull();
});

test('preserves unrelated pending-prefix keys on uninstall, cleans active pending keys on pagehide, and enforces manifest path & current-envelope bytes', async () => {
    await installLanguagePack('ko', async () => ko);
    localStorage.setItem('neo-web.language-pack-pending.ko.notes', 'KEEP_NOTES');
    localStorage.setItem('neo-web.language-pack-pending.ko.', 'KEEP_EMPTY');
    localStorage.setItem('neo-web.language-pack-pending.ko.123:1:abc', 'DIFFERENT_VALUE');
    await uninstallLanguagePack('ko');
    expect(localStorage.getItem('neo-web.language-pack-pending.ko.notes')).toBe('KEEP_NOTES');
    expect(localStorage.getItem('neo-web.language-pack-pending.ko.')).toBe('KEEP_EMPTY');
    expect(localStorage.getItem('neo-web.language-pack-pending.ko.123:1:abc')).toBe('DIFFERENT_VALUE');

    // Pagehide cleans up an in-flight tab's own pending sentinel.
    let resolveLoad!: (data: typeof ko) => void;
    const inflight = installLanguagePack('ko', () => new Promise<typeof ko>((resolve) => { resolveLoad = resolve; }));
    const activePending = Object.keys(localStorage).filter((k) => /^neo-web\.language-pack-pending\.ko\.\d+:\d+:[a-z0-9]+$/.test(k) && localStorage.getItem(k) === k.slice('neo-web.language-pack-pending.ko.'.length));
    expect(activePending).toHaveLength(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem(activePending[0])).toBeNull();
    resolveLoad(ko);
    await expect(inflight).rejects.toMatchObject({ name: 'AbortError' });

    // Any cached pack omitting bytes (even without removedBefore) must be rejected.
    const oldData = { login: { user: { placeholder: '이전 사용자' } } };
    const oldVer = hashPack(oldData);
    localStorage.setItem(`neo-web.language-pack.ko.${oldVer}`, JSON.stringify({ version: oldVer, data: oldData, removedBefore: null }));
    expect(readCache('ko')).toBeNull();
    localStorage.setItem(`neo-web.language-pack.ko.${oldVer}`, JSON.stringify({ version: oldVer, data: oldData }));
    expect(readCache('ko')).toBeNull();
    localStorage.setItem(getLanguagePackStorageKey('ko'), JSON.stringify({ version: manifest.ko.version, data: ko }));
    expect(readCache('ko')).toBeNull();

    // Unconfirmed staged entries carrying `pending` must never be loaded as installed.
    localStorage.setItem(getLanguagePackStorageKey('ko'), JSON.stringify({
        version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko, savedAt: Date.now(), removedBefore: null, pending: '123:1:abc',
    }));
    expect(readCache('ko')).toBeNull();

    // Invalid manifest.path or missing bytes must be rejected before fetch AND set failed activity on install().
    const prevFetch = global.fetch;
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy;
    try {
        for (const badManifest of [
            { version: manifest.ko.version, bytes: manifest.ko.bytes, path: '' },
            { version: manifest.ko.version, bytes: manifest.ko.bytes, path: '../foo' },
            { version: manifest.ko.version, bytes: manifest.ko.bytes, path: 'other/ko.json.gz' },
            { version: manifest.ko.version, bytes: manifest.ko.bytes, path: null },
            { version: manifest.ko.version, path: manifest.ko.path },
        ]) {
            jest.doMock('virtual:language-packs', () => ({
                baseUrl: '/web/ui/',
                manifest: { ko: badManifest },
            }));
            try {
                await jest.isolateModulesAsync(async () => {
                    const pk = jest.requireActual<typeof import('./languagePack')>('./languagePack');
                    await expect(pk.downloadLanguagePack('ko')).rejects.toThrow(/integrity/);
                    await expect(pk.installLanguagePack('ko')).rejects.toThrow(/integrity/);
                    expect(pk.getPackActivity('ko')).toBe('failed');
                });
            } finally { jest.dontMock('virtual:language-packs'); }
        }
        expect(fetchSpy).not.toHaveBeenCalled();
    } finally { global.fetch = prevFetch; }
});

test('cache cleanup rejects the same incomplete envelope as a normal read', async () => {
    const legacy = 'neo-web.language-pack.ko';
    localStorage.setItem(legacy, JSON.stringify({ version: manifest.ko.version, data: ko }));
    localStorage.setItem(legacy + '.notes', 'keep');
    expect(readCache('ko')).toBeNull();
    await installLanguagePack('ko', async () => ko);
    expect(localStorage.getItem(legacy) === null).toBe(true);
    expect(localStorage.getItem(legacy + '.notes')).toBe('keep');
    expect(readCache('ko')?.data).toEqual(ko);
});
