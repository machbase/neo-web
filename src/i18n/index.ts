import i18n, { type Resource } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import { DEFAULT_LANGUAGE, getLanguage, LANGUAGE_KEY, packs } from './languages';
import {
    clearPreferenceError, getPreferenceError, getRemovedMarkerKey, initLanguagePackSync, isLanguageInstalled, isLanguagePackRemovedMarkerKey,
    isLanguagePackStorageKey, isPreferenceWriteSuppressed, markPackLoaded, readCache, refreshLanguagePack,
    selectLanguage, syncLanguagePack, writeLanguagePreference,
} from './languagePack';

export { DEFAULT_LANGUAGE, getAvailableLanguages } from './languages';
export {
    UnsupportedCompression, downloadLanguagePack, getLanguagePackStorageKey, hasLanguagePreferenceMismatch,
    installLanguagePack, isLanguageInstalled, isLanguagePackStale, getPackActivity, getPreferenceError, persistLanguagePreference,
    selectLanguage, subscribePackActivity, uninstallLanguagePack,
} from './languagePack';

let initialPreference: string | null | undefined;
try { initialPreference = localStorage.getItem(LANGUAGE_KEY); } catch { /* Storage is optional. */ }
const preference = getLanguage(initialPreference)?.code;

const initialRemovedMarkers = new Map<string, string | null>();
const resources: Resource = { [DEFAULT_LANGUAGE]: { translation: en } };
const stalePacks = [];
for (const { code } of packs) {
    try { initialRemovedMarkers.set(code, localStorage.getItem(getRemovedMarkerKey(code))); } catch { /* Storage is optional. */ }
    const installed = readCache(code);
    if (!installed) continue;
    resources[code] = { translation: installed.data };
    markPackLoaded(code, installed.version);
    if (installed.stale) stalePacks.push({ code, installed });
}

void i18n.use(initReactI18next).init({
    resources,
    lng: preference && resources[preference] ? preference : DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE,
    interpolation: { escapeValue: false },
    react: { bindI18n: 'languageChanged packUpdated' },
    load: 'currentOnly',
    initAsync: false,
});

let syncingDepth = 0;
function updateLanguage(language: string) {
    document.documentElement.lang = getLanguage(language)?.htmlLang ?? language;
    if (syncingDepth > 0 || isPreferenceWriteSuppressed()) return clearPreferenceError();
    writeLanguagePreference(language);
}
function syncRemoteLanguage(code: string) {
    // A second tab can save the choice already displayed locally.
    if (i18n.language === code) return clearPreferenceError();
    syncingDepth += 1;
    void selectLanguage(code, { persist: false })
        .catch(() => { /* Wait for a valid pack. */ })
        .finally(() => { syncingDepth -= 1; });
}
// The tab that changed storage gets no storage event. Check again when language settings
// open or regain focus, without undoing a local selection if preference writes failed.
export function refreshInstalledLanguages() {
    for (const { code } of packs) {
        const wasInstalled = isLanguageInstalled(code);
        syncLanguagePack(code);
        if (!wasInstalled && isLanguageInstalled(code) && !getPreferenceError(i18n.language)) {
            try {
                if (localStorage.getItem(LANGUAGE_KEY) === code) syncRemoteLanguage(code);
            } catch { /* Keep the current language when preferences are unreadable. */ }
        }
    }
}

i18n.on('languageChanged', updateLanguage);
// Never write the fallback default back to shared storage on startup; only sync the document attribute.
document.documentElement.lang = getLanguage(i18n.language)?.htmlLang ?? i18n.language;

initLanguagePackSync();
window.addEventListener('storage', ({ storageArea, key, oldValue, newValue }) => {
    // A later install or preference can already have superseded this event.
    // Never write a remote choice back over the latest one.
    try {
        if (storageArea !== localStorage) return;
        syncingDepth += 1;
        let packChanged = false;
        for (const { code } of packs) {
            if (key === null || isLanguagePackStorageKey(code, key) || isLanguagePackRemovedMarkerKey(code, key)) {
                syncLanguagePack(code, key, undefined, { oldValue, newValue });
                packChanged = true;
            }
        }
        // Pack notifications alone must not replace a choice that could only be applied in this tab.
        if (key === LANGUAGE_KEY || key === null || (packChanged && !getPreferenceError(i18n.language))) {
            const code = getLanguage(localStorage.getItem(LANGUAGE_KEY))?.code ?? DEFAULT_LANGUAGE;
            syncRemoteLanguage(code);
        }
    } catch { /* Storage may have been disabled. */ }
    finally { syncingDepth -= 1; }
});

// Catch up if another tab installed, removed, or selected a language while this tab was initializing
// (before the storage listener was attached), without re-reading already-cached packs or writing back.
try {
    const latestPreference = localStorage.getItem(LANGUAGE_KEY);
    const latestCode = getLanguage(latestPreference)?.code ?? DEFAULT_LANGUAGE;
    const preferenceChanged = latestPreference !== initialPreference;
    syncingDepth += 1;
    for (const { code } of packs) {
        const markerChanged = localStorage.getItem(getRemovedMarkerKey(code)) !== initialRemovedMarkers.get(code);
        if (preferenceChanged || markerChanged || !resources[code]) {
            syncLanguagePack(code);
        }
    }
    syncRemoteLanguage(latestCode);
} catch { /* Storage is optional. */ }
finally { syncingDepth -= 1; }

// Only refresh the active stale pack during startup so inactive caches never crowd out user storage.
for (const { code, installed } of stalePacks) {
    if (code === i18n.language) void refreshLanguagePack(code, installed);
}
stalePacks.length = 0;

export default i18n;
