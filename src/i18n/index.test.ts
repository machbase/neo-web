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

test('has the particle that goes with a version number, in Korean, and touches nothing else', () => {
    localStorage.setItem(LANGUAGE_KEY, 'ko');
    const i18n = loadI18n();
    const said = (key: string, version: number) => i18n.t(key, { version, count: 2, name: 'TAG1', reason: '' }) as string;
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((aVersion) => said('workspace.library.unchanged.body', aVersion))).toEqual(
        ['v1과', 'v2와', 'v3과', 'v4와', 'v5와', 'v6과', 'v7과', 'v8과', 'v9와', 'v10과'].map((aText) => `${aText} 내용이 같습니다.`),
    );
    expect(said('workspace.library.conflict-version.body', 9)).toContain('v9가 저장');
    expect(said('workspace.library.conflict-version.body', 13)).toContain('v13이 저장');
    expect(said('workspace.library.tab.saved.success', 12)).toContain('v12를');
    // a name that ends in a number, and a day of the week in brackets
    i18n.addResourceBundle('ko', 'translation', { 'particle-check': "'{{name}}'을(를) v3으로(로) v7으로(로) v2으로(로) 12월 3일(화)" }, true, true);
    expect(said('particle-check', 1)).toBe("'TAG1'을(를) v3으로 v7로 v2로 12월 3일(화)");
});
