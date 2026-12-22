import { LANGUAGE_KEY } from './languages';

const loadI18n = () => {
    let instance: typeof import('./index').default;
    jest.isolateModules(() => { instance = jest.requireActual<typeof import('./index')>('./index').default; });
    return instance!;
};

const originalFetch = global.fetch;
beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = '';
    global.fetch = jest.fn();
});
afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    localStorage.clear();
});

test.each([
    [null, 'en', 'en', 'User'],
    ['fr', 'en', 'en', 'User'],
    ['en', 'en', 'en', 'User'],
    ['ko', 'ko', 'ko', '사용자'],
    ['ja', 'ja', 'ja', 'ユーザー'],
    ['zh', 'zh', 'zh-Hans', '用户'],
])('starts with preference %s using only the bundled translations and the saved language', (stored, expected, htmlLang, placeholder) => {
    localStorage.setItem('draft', 'SELECT 1');
    if (stored !== null) localStorage.setItem(LANGUAGE_KEY, stored);
    const read = jest.spyOn(Storage.prototype, 'getItem');
    const write = jest.spyOn(Storage.prototype, 'setItem');
    const i18n = loadI18n();
    expect(i18n.language).toBe(expected);
    expect(i18n.t('login.user.placeholder')).toBe(placeholder);
    expect(document.documentElement.lang).toBe(htmlLang);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(read.mock.calls.every(([key]) => key === LANGUAGE_KEY)).toBe(true);
    expect(write).not.toHaveBeenCalled();
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe(stored);
    expect(localStorage.getItem('draft')).toBe('SELECT 1');
});

test('all languages work when browser storage is unavailable', async () => {
    const denied = () => { throw new DOMException('unavailable', 'SecurityError'); };
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
    const i18n = loadI18n();
    expect(i18n.language).toBe('en');
    for (const [code, label] of [['ko', '사용자'], ['ja', 'ユーザー'], ['zh', '用户'], ['en', 'User']]) {
        await i18n.changeLanguage(code);
        expect(i18n.t('login.user.placeholder')).toBe(label);
    }
});
