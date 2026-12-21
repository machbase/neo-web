export const DEFAULT_LANGUAGE = 'en';
export const LANGUAGE_KEY = 'neo-web.language';

export interface Language {
    code: string;
    name: string;
    htmlLang?: string;
    packPath?: string;
    locale: string;
}

// Keep the native name visible even when the pack is not installed.
export const builtIn = { code: DEFAULT_LANGUAGE, name: 'English', locale: 'en-US' };
export const packs: readonly Language[] = [
    { code: 'ko', name: '한국어', locale: 'ko-KR' },
    { code: 'ja', name: '日本語', locale: 'ja-JP' },
    { code: 'zh', name: '简体中文', locale: 'zh-CN', htmlLang: 'zh-Hans' },
];

// i18next canonicalizes lookup codes. Registering an alias would store the
// resource under one name and silently look it up under another.
function isCanonical(tag: string): boolean {
    try {
        return Intl.getCanonicalLocales(tag)[0] === tag;
    } catch { return false; }
}

export function validateLanguageRegistry(entries: readonly Language[]) {
    const codes = new Set<string>();
    for (const { code, locale, htmlLang = code } of entries) {
        if (!isCanonical(code) || !isCanonical(locale) || !isCanonical(htmlLang) || codes.has(code)) {
            throw new Error('Duplicate or invalid language ' + code);
        }
        codes.add(code);
    }
}

const languages: readonly Language[] = [builtIn, ...packs];
validateLanguageRegistry(languages);
export const PACK_PATH_PATTERN = /^i18n\/(?:[\w-]+\/)*[\w-]+\.json\.gz$/;
export const isValidPackPath = (value: unknown): value is string =>
    typeof value === 'string' && PACK_PATH_PATTERN.test(value);
export const packPath = (language: Language) => language.packPath ?? `i18n/${language.code}.json.gz`;
export const getAvailableLanguages = () => languages;
export const getLanguage = (code?: string | null) => languages.find((language) => language.code === code);
