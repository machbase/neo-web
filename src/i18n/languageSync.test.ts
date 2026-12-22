import i18n, { selectLanguage } from './index';
import { LANGUAGE_KEY } from './languages';

const emit = (key: string | null, newValue: string | null = null, storageArea = localStorage) =>
    window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea }));

beforeEach(async () => { await i18n.changeLanguage('en'); localStorage.clear(); });
afterEach(() => { jest.restoreAllMocks(); localStorage.clear(); });

test('changing languages saves only the choice and keeps work intact', async () => {
    const work = { draft: 'SELECT 1', tabs: '["new.sql"]', dashboard: '{"value":"Plant B"}' };
    for (const [key, value] of Object.entries(work)) localStorage.setItem(key, value);
    for (const code of ['ko', 'ja', 'zh', 'en']) {
        await selectLanguage(code);
        expect(i18n.language).toBe(code);
        expect({ ...localStorage }).toEqual({ ...work, [LANGUAGE_KEY]: code });
    }
});

test('another tab updates the display using the latest preference without writing back', async () => {
    await selectLanguage('ja');
    localStorage.setItem(LANGUAGE_KEY, 'zh');
    const write = jest.spyOn(Storage.prototype, 'setItem');
    emit(LANGUAGE_KEY, 'ko');
    expect(i18n.language).toBe('zh');
    expect(document.documentElement.lang).toBe('zh-Hans');
    expect(i18n.t('login.user.placeholder')).toBe('用户');
    expect(write).not.toHaveBeenCalled();
});

test.each([null, LANGUAGE_KEY])('resetting the preference in another tab (%s) restores English without recreating the key', async key => {
    await selectLanguage('ko');
    if (key === null) localStorage.clear();
    else localStorage.removeItem(key);
    emit(key);
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem(LANGUAGE_KEY)).toBeNull();
});

test('unrelated storage changes and blocked reads preserve the current language', async () => {
    await selectLanguage('ja');
    localStorage.setItem(LANGUAGE_KEY, 'zh');
    emit('draft');
    emit(LANGUAGE_KEY, 'zh', sessionStorage);
    expect(i18n.language).toBe('ja');
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    emit(LANGUAGE_KEY);
    expect(i18n.language).toBe('ja');
});

test.each(['en', 'ko', 'ja', 'zh'])('reselecting %s does not reload translations or rewrite the preference', async code => {
    await selectLanguage(code);
    const changed = jest.fn();
    const write = jest.spyOn(Storage.prototype, 'setItem');
    i18n.on('languageChanged', changed);
    try {
        await selectLanguage(code);
        expect(changed).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        expect(localStorage.getItem(LANGUAGE_KEY)).toBe(code);
    } finally { i18n.off('languageChanged', changed); }
});

test('selecting an unknown language leaves the current choice alone', async () => {
    await selectLanguage('ko');
    await expect(selectLanguage('xx')).rejects.toThrow();
    expect(i18n.language).toBe('ko');
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe('ko');
});
