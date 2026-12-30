import { useEffect, useState } from 'react';
import { getExtensions } from '@/extensions/registry';
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import { loadExtensionModule, type ModuleLoadResult } from '@/extensions/moduleLoader';
import { isJsonObject, type ExtensionPanelDefinition, type ExtensionSurface, type RegistrySnapshot } from '@/extensions/types';

type PanelState =
    | ModuleLoadResult
    | { status: 'loading' }
    | { status: 'unavailable'; message: string; retry?: () => void };

// Older registry stores have no owner tracking.
const panelOwner = (store: ReturnType<typeof getRegistryStore>) => (store as { getOwnerKey?: () => string }).getOwnerKey?.() ?? '';

export function panelModuleUrl(snapshot: RegistrySnapshot, installName: string, typeId: string) {
    const item = getExtensions('dashboard.panels', snapshot).find(item => item.installName === installName && item.entry.panelType === typeId);
    return item?.assets[item.entry.module];
}

export function usePanelModule(surface: ExtensionSurface, installName?: string, typeId?: string) {
    const [retryNonce, setRetryNonce] = useState(0);
    const store = getRegistryStore(surface);
    const ownerKey = installName && typeId ? panelOwner(store) : '';
    const key = JSON.stringify([surface, installName, typeId, retryNonce]);
    const [result, setResult] = useState<{ key: string; ownerKey: string; state: PanelState }>();
    const state: PanelState = !installName || !typeId ? { status: 'unavailable', message: 'Missing extension package or panel type.' }
        : result?.key === key && result.ownerKey === ownerKey ? result.state : { status: 'loading' };
    useEffect(() => {
        if (!installName || !typeId) return;
        let currentOwnerKey = panelOwner(store);
        const setState = (state: PanelState) => setResult({ key, ownerKey: currentOwnerKey, state });
        const assetUrl = (snapshot: RegistrySnapshot) => panelModuleUrl(snapshot, installName, typeId);
        let mounted = true;
        let generation = 0;
        let recovering: number | undefined;
        let targetUrl: string | undefined;

        function update() {
            const owner = panelOwner(store);
            if (owner !== currentOwnerKey) {
                currentOwnerKey = owner;
                ++generation;
                targetUrl = undefined;
            }
            const registry = store.getSnapshot();
            const url = assetUrl(registry.snapshot);
            if (!url) {
                ++generation;
                targetUrl = undefined;
                const failure = registry.status === 'error' ? registry
                    : registry.snapshot.diagnostics.find((item) => item.installName === installName);
                if (registry.status === 'idle') setState({ status: 'loading' });
                else if (failure) setState({
                    status: 'unavailable',
                    message: failure.message,
                    retry: () => {
                        setState({ status: 'loading' });
                        void store.reload();
                    },
                });
                else setState({ status: 'withdrawn', url: undefined });
                return;
            }
            // Recovery owns its replacement import. Its registry notification must not
            // start a second load. Independent publishes can supersede any other slow import.
            if (recovering === generation || targetUrl === url) return;
            const request = ++generation;
            targetUrl = url;
            setState({ status: 'loading' });
            void loadExtensionModule(url, async () => {
                if (!mounted || request !== generation) return;
                recovering = request;
                try {
                    const next = await store.refreshForImport();
                    if (!mounted || request !== generation) return;
                    if (next.status === 'error') throw new Error(next.message);
                    targetUrl = assetUrl(next.snapshot);
                    return targetUrl;
                } finally {
                    if (recovering === request) recovering = undefined;
                }
            }).then((result) => {
                if (mounted && request === generation) setState(result);
            });
        }
        const unsubscribe = store.subscribe(update);
        update();
        return () => { mounted = false; unsubscribe(); };
    }, [store, installName, typeId, key]);
    // Same-tab logins have no storage event. The render above already hides the
    // previous owner's state; start the new read if no lifecycle event started it.
    useEffect(() => {
        if (surface !== 'public' && installName && typeId && store.getSnapshot().status === 'idle' && localStorage.getItem('accessToken')) void store.refresh();
    }, [surface, store, installName, typeId, ownerKey]);
    const retry = state.status === 'unavailable' ? state.retry
        : state.status === 'error' ? () => setRetryNonce(value => value + 1) : undefined;
    return { state, retry, ownerKey };
}

export function isPanelDefinition(value: unknown): value is ExtensionPanelDefinition {
    try {
        if (!isJsonObject(value)) return false;
        const view = value.View;
        return typeof view === 'function' || (isJsonObject(view) && typeof view.$$typeof === 'symbol');
    } catch {
        return false;
    }
}

export function panelModuleMessage(state: PanelState) {
    if (state.status === 'loading') return 'Loading extension…';
    if (state.status === 'withdrawn') return 'This extension panel is not published.';
    if (state.status === 'loaded') return 'The extension module does not export a panel View.';
    return state.message;
}
