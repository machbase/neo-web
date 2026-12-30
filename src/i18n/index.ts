import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { syncHostLanguage } from '@/extensions/host/language';
import { DEFAULT_LANGUAGE, getLanguage, LANGUAGE_KEY } from './languages';
import en from './locales/en.json';
import ko from './locales/ko.json';
import ja from './locales/ja.json';
import zh from './locales/zh.json';

export { DEFAULT_LANGUAGE, getAvailableLanguages } from './languages';

function readLanguage() {
    try {
        return getLanguage(localStorage.getItem(LANGUAGE_KEY))?.code ?? DEFAULT_LANGUAGE;
    } catch {
        return undefined;
    }
}

// A Korean particle after a version number is written both ways, and the one it takes is how the last digit is read:
// `v6과(와)` is `v6과`, `v9이(가)` is `v9가`. 으로 follows 1, 7 and 8 as if they ended in a vowel
i18n.use({
    type: 'postProcessor',
    name: 'version-particle',
    process: (text: string) =>
        text.replace(
            /(\bv\d*(\d))(?:(을|이|과|은)\((를|가|와|는)\)|으로\(로\))/g,
            (_, version: string, digit: string, closed?: string, open?: string) =>
                version + (closed ? ('013678'.includes(digit) ? closed : open) : '036'.includes(digit) ? '으로' : '로'),
        ),
});

void i18n.use(initReactI18next).init({
    resources: {
        en: { translation: en },
        ko: { translation: ko },
        ja: { translation: ja },
        zh: { translation: zh },
    },
    lng: readLanguage() ?? DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE,
    interpolation: { escapeValue: false },
    postProcess: 'version-particle',
    load: 'currentOnly',
    initAsync: false,
});

type PreferenceError = { code: string; reason: 'preference-full' | 'preference-failed' };
let preferenceError: PreferenceError | undefined;
const listeners = new Set<() => void>();

export function subscribePreferenceError(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export const getPreferenceError = () => preferenceError;

function setPreferenceError(error?: PreferenceError) {
    if (preferenceError?.code === error?.code && preferenceError?.reason === error?.reason) return;
    preferenceError = error;
    for (const notify of listeners) notify();
}

function saveLanguage(code: string) {
    try {
        if (localStorage.getItem(LANGUAGE_KEY) !== code) localStorage.setItem(LANGUAGE_KEY, code);
    } catch (error) {
        const full = error instanceof DOMException && error.name === 'QuotaExceededError';
        setPreferenceError({ code, reason: full ? 'preference-full' : 'preference-failed' });
        return;
    }
    setPreferenceError();
}

export async function selectLanguage(code: string) {
    if (!getLanguage(code)) throw new Error('Unknown language: ' + code);
    // Selecting the active row retries a failed save without rerendering the app.
    if (i18n.language === code) saveLanguage(code);
    else await i18n.changeLanguage(code);
}

function updateDocument(code: string) {
    syncHostLanguage(code);
    document.documentElement.lang = getLanguage(code)?.htmlLang ?? code;
}

let applyingStoredChoice = false;
updateDocument(i18n.language);
i18n.on('languageChanged', code => {
    updateDocument(code);
    if (!applyingStoredChoice) saveLanguage(code);
});

// Read the latest choice instead of replaying an older event. All translations are
// bundled, so the languageChanged event fires synchronously without a network load.
function syncLanguage() {
    const code = readLanguage();
    if (!code) return;
    setPreferenceError();
    if (code === i18n.language) return;
    applyingStoredChoice = true;
    try { void i18n.changeLanguage(code); }
    finally { applyingStoredChoice = false; }
}

window.addEventListener('storage', ({ storageArea, key }) => {
    if (key !== LANGUAGE_KEY && key !== null) return;
    try {
        if (storageArea === localStorage) syncLanguage();
    } catch { /* Storage may have been disabled. */ }
});
syncLanguage();

export default i18n;
