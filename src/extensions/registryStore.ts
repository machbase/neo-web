import { parseRegistryResponse } from './registry';
import { listenForRegistryChanges, type RegistryNotice } from './registryChanges';
import { getRequestSession } from '@/api/core/requestSession';
import { getUserName } from '@/utils';
import type { RegistryLoadResult } from './base/types';

export type RegistryQuery = () => Promise<unknown>;

const empty = (): RegistryLoadResult => ({ status: 'idle', snapshot: { installs: new Map(), diagnostics: [] } });

const idle = empty();

export class RegistryStore {
    private state = empty();
    private displayed = this.state;
    private readonly suspended = new Set<string>();
    private listeners = new Set<() => void>();
    private requestGen = 0;
    private owner?: string;
    private pending?: Promise<RegistryLoadResult>;
    private importRecovery?: { promise: Promise<RegistryLoadResult>; finish: (result: RegistryLoadResult) => void };
    private disconnect?: () => void;

    constructor(
        private readonly surface: 'main' | 'standalone' | 'public',
        private readonly read: RegistryQuery,
    ) {}

    private sessionKey() {
        if (this.surface === 'public') return 'public';
        return JSON.stringify([this.surface, getRequestSession(), getUserName() ?? localStorage.getItem('accessToken')]);
    }

    private reset() {
        ++this.requestGen;
        this.pending = undefined;
        this.suspended.clear();
        this.displayed = this.state = empty();
        this.finishImportRecovery();
    }

    private finishImportRecovery() {
        this.importRecovery?.finish(this.displayed);
        this.importRecovery = undefined;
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

    getSnapshot = () => this.owner === this.sessionKey() ? this.displayed : idle;

    isSuspended = (installName: string) => this.suspended.has(installName);

    // Keep the last server snapshot intact. A failed read must never put a suspended
    // installation back into the list used by panels, editor controls and the grid.
    private displaySnapshot() {
        if (!this.suspended.size) return this.state;
        const installs = new Map(this.state.snapshot.installs);
        for (const name of this.suspended) installs.delete(name);
        return { ...this.state, snapshot: { ...this.state.snapshot, installs } };
    }

    private invalidate = ({ kind, installName }: RegistryNotice) => {
        this.syncOwner();
        const suspend = installName && (kind === 'unpublish' || kind === 'delete');
        if (suspend) {
            this.suspended.add(installName);
            this.displayed = this.displaySnapshot();
        }
        // Advance the generation before subscribers can join a pre-notice read.
        void this.reload();
        if (suspend) for (const listener of this.listeners) listener();
    };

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
        if (this.importRecovery) return this.importRecovery.promise;
        // A later publication can supersede this read even while the network
        // request is stuck. Release all waiting importers on the next snapshot.
        let finish!: (result: RegistryLoadResult) => void;
        const promise = new Promise<RegistryLoadResult>(resolve => { finish = resolve; });
        this.importRecovery = { promise, finish };
        void this.reload();
        return promise;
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
                // Even an empty successful read can identify withdrawn panels.
                const initial = this.state.status === 'idle' || (this.state.status === 'error' && this.state.initial);
                next = { status: 'error', initial, snapshot: this.state.snapshot, message: error instanceof Error ? error.message : String(error) };
            }
            if (this.syncOwner() && this.listeners.size && localStorage.getItem('accessToken')) return this.refresh();
            if (generation !== this.requestGen) return this.pending ?? this.displayed;
            if (next.status === 'ready') this.suspended.clear();
            this.state = next;
            this.displayed = this.displaySnapshot();
            this.finishImportRecovery();
            this.pending = undefined;
            for (const listener of this.listeners) listener();
            return this.displayed;
        };
        this.pending = Promise.resolve().then(run);
        return this.pending;
    };

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        if (this.listeners.size === 1) {
            const stopChanges = listenForRegistryChanges(this.invalidate);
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
