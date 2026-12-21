import { useSyncExternalStore } from 'react';
import { reportExtensionError, runExtensionAction } from './extensionAction';

export type ExtensionLanguageListener = (language: string) => void;

let language = 'en';
const subscriptions = new Set<{ listener: ExtensionLanguageListener }>();

export function getLanguage(): string {
    return language;
}

export function onLanguageChange(listener: ExtensionLanguageListener): () => void {
    if (typeof listener !== 'function') {
        reportExtensionError('', 'onLanguageChange requires a function.');
        return () => {};
    }
    // Each subscription has its own lifetime, even when two callers share a callback.
    const subscription = { listener };
    subscriptions.add(subscription);
    return () => { subscriptions.delete(subscription); };
}

export function useLanguage(): string {
    return useSyncExternalStore(onLanguageChange, getLanguage, getLanguage);
}

// Only the application writes this snapshot. The SDK never imports the translation engine or packs.
export function syncHostLanguage(code: string): void {
    if (language === code) return;
    language = code;
    for (const subscription of [...subscriptions]) {
        if (!subscriptions.has(subscription)) continue;
        const { listener } = subscription;
        runExtensionAction(() => listener(code), 'Language change listener failed.');
    }
}
