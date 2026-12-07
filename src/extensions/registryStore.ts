import { parseRegistryResponse } from './registry';
import { listenForRegistryChanges } from './registryChanges';
import { requestRegistry } from './registryQuery';
import { getRequestSession } from '@/api/core/requestSession';
import { getUserName } from '@/utils';
import type { ExtensionSurface, RegistryLoadResult } from './types';

const empty = (): RegistryLoadResult => ({ status: 'idle', snapshot: { installs: new Map(), diagnostics: [] } });

const idle = empty();

export class RegistryStore {
    private state = empty();
    private listeners = new Set<() => void>();
    private requestGen = 0;
    private owner?: string;
    private pending?: Promise<RegistryLoadResult>;
    private importRecovery?: Promise<RegistryLoadResult>;
    private disconnect?: () => void;

    constructor(
        private readonly surface: 'main' | 'standalone' | 'public',
        private readonly read = () => requestRegistry(surface === 'public' ? 'public' : 'authenticated'),
    ) {}

    private sessionKey() {
        if (this.surface === 'public') return 'public';
        return JSON.stringify([this.surface, getRequestSession(), getUserName() ?? localStorage.getItem('accessToken')]);
    }

    private reset() {
        ++this.requestGen;
        this.pending = undefined;
        this.importRecovery = undefined;
        this.state = empty();
    }

    private syncOwner() {
        const owner = this.sessionKey();
        if (owner === this.owner) return false;
        this.owner = owner;
        this.reset();
        for (const listener of this.listeners) listener();
        return true;
    }

    getOwnerKey = (): string => this.sessionKey();

    getSnapshot = () => this.owner === this.sessionKey() ? this.state : idle;

    /** Callers opening panels together share an in-flight read. */
    refresh = (): Promise<RegistryLoadResult> => {
        this.syncOwner();
        return this.pending ?? this.reload();
    };

    /**
     * Recover after a browser import() failure: start a fresh post-failure read (an already
     * in-flight focus read may predate the broken URL) and share it across simultaneous failures.
     */
    refreshForImport = (): Promise<RegistryLoadResult> => {
        this.syncOwner();
        if (!this.importRecovery) {
            const recovery = this.reload().finally(() => {
                if (this.importRecovery === recovery) this.importRecovery = undefined;
            });
            this.importRecovery = recovery;
        }
        return this.importRecovery;
    };

    /** A commit may arrive during an existing read. Only the newest generation may publish. */
    reload = (): Promise<RegistryLoadResult> => {
        this.syncOwner();
        const generation = ++this.requestGen;
        const run = async (): Promise<RegistryLoadResult> => {
            let next: RegistryLoadResult;
            try {
                next = { status: 'ready', snapshot: parseRegistryResponse(await this.read()) };
            } catch (error) {
                next = { status: 'error', snapshot: this.state.snapshot, message: error instanceof Error ? error.message : String(error) };
            }
            if (this.syncOwner() && this.listeners.size && localStorage.getItem('accessToken')) return this.refresh();
            if (generation !== this.requestGen) return this.pending ?? this.state;
            this.state = next;
            this.pending = undefined;
            for (const listener of this.listeners) listener();
            return next;
        };
        this.pending = Promise.resolve().then(run);
        return this.pending;
    };

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        if (this.listeners.size === 1) {
            const stopChanges = listenForRegistryChanges(this.reload);
            const onEnter = () => { if (document.visibilityState === 'visible') void this.refresh(); };
            const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void this.refresh(); };
            const onLoginChange = (event: StorageEvent) => {
                if (event.key === 'accessToken' || event.key === null) {
                    this.syncOwner();
                    if (this.state.status === 'idle' && localStorage.getItem('accessToken')) void this.refresh();
                }
            };
            if (this.surface !== 'public') window.addEventListener('storage', onLoginChange);
            if (this.surface !== 'main') {
                window.addEventListener('focus', onEnter);
                window.addEventListener('pageshow', onPageShow);
                document.addEventListener('visibilitychange', onEnter);
            }
            this.disconnect = () => {
                stopChanges();
                window.removeEventListener('storage', onLoginChange);
                window.removeEventListener('focus', onEnter);
                window.removeEventListener('pageshow', onPageShow);
                document.removeEventListener('visibilitychange', onEnter);
            };
            void this.refresh();
        }
        return () => {
            this.listeners.delete(listener);
            if (this.listeners.size === 0) {
                this.disconnect?.();
                this.reset();
            }
        };
    };
}

const main = new RegistryStore('main');
const standalone = new RegistryStore('standalone');
const publicView = new RegistryStore('public');

export function getRegistryStore(surface: ExtensionSurface): RegistryStore {
    if (surface === 'public') return publicView;
    if (surface === 'standalone') return standalone;
    return main;
}
