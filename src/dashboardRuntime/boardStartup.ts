import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { getRequestSession } from '@/api/core/requestSession';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { resolvePanelStructure, type DashboardVariables } from '@/utils/dashboardExport';
import { hasValidBlockLists } from '@/utils/dashboardTimeMinMax';
import { getPanelLoadError } from '@/utils/panelLoadError';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { isValueOrNoneAggregator } from '@/utils/aggregatorConstants';
import { panelSpec } from '@/utils/dashboardTypes/panelSpecs';

export type RollupTables = Readonly<Record<string, Record<string, unknown>>> | readonly never[];
export type RollupSnapshot = Readonly<{ tables: RollupTables; version: string; db: string }>;
export type RollupState =
    | { readonly kind: 'idle' }
    | { readonly kind: 'loading'; readonly owner: object }
    | { readonly kind: 'ready'; readonly snapshot: RollupSnapshot }
    | { readonly kind: 'failed'; readonly reason: string };

export function needsRollup(panel: any) {
    const spec = panelSpec(panel?.type);
    if (!spec?.blocks || spec.dataKind !== 'TIME_VALUE' || !Array.isArray(panel.blockList)) return false;
    return panel.blockList.some((block: any) => {
        if (!block || !hasValidBlockLists(block) || block.customFullTyping?.use || isNumericBaseTimeBlock(block) || (block.type && block.type !== 'tag')) return false;
        const series = block.useCustom
            ? Array.isArray(block.values) && block.values.find((v: any) => v && (v.value !== '' || v.aggregator === 'count(*)'))
            : block;
        return series && (!series.diff || series.diff === 'none') && series.aggregator !== '' && !isValueOrNoneAggregator(series.aggregator);
    });
}

export const boardNeedsRollup = (panels: unknown, variables: DashboardVariables = []) =>
    Array.isArray(panels) && panels.some(panel => isPlainObject(panel) && !getPanelLoadError(panel) && needsRollup(resolvePanelStructure(panel, variables)));

type Probe = () => Promise<string>;
type Tables = (version: string) => Promise<RollupSnapshot>;
type SessionReader = (() => unknown) | null;

const sessionChanged = 'Login session changed.';

export function checkRollupSession(started: unknown, current: unknown) {
    if (started !== current) throw new DOMException(sessionChanged, 'AbortError');
}

// Cache only a proven capability. Public boards need no browser storage.
export function createVersionProbe(query: () => Promise<any>, getSession?: () => unknown): Probe {
    let session: unknown;
    let proven: string | undefined;
    let pending: Promise<string> | undefined;
    return () => {
        const startedSession = getSession?.();
        if (session !== startedSession) {
            session = startedSession;
            proven = undefined;
            pending = undefined;
        }
        if (proven) return Promise.resolve(proven);
        if (pending) return pending;
        const request = Promise.resolve().then(() => {
            checkRollupSession(startedSession, getSession?.());
            return query();
        }).then(result => {
            checkRollupSession(startedSession, getSession?.());
            const reason = String(result?.svrReason ?? result?.data?.reason ?? result?.reason ?? '');
            const rows = result?.svrData?.rows ?? result?.data?.rows;
            const count = rows?.[0]?.[0];
            const recent = result?.svrState === true && !(result.status >= 400) && Number.isSafeInteger(count) && count >= 0;
            if (!recent && !/^(?:MACHCLI-)?ERR-2056,? Column name \(DATABASE_ID\) not found\.?$/i.test(reason.trim())) {
                throw new Error(reason || 'V$ROLLUP query failed');
            }
            proven = recent ? 'RECENT' : 'OLD';
            return proven;
        }, error => {
            checkRollupSession(startedSession, getSession?.());
            throw error;
        }).finally(() => {
            if (pending === request) pending = undefined;
        });
        pending = request;
        return request;
    };
}

export function createRollupLoader(version: Probe, tables: Tables, getSession: SessionReader = getRequestSession) {
    let state: RollupState = { kind: 'idle' };
    let deferred = false;
    let pending: Promise<RollupState> | undefined;
    let pendingSession: unknown;
    const listeners = new Set<() => void>();
    const publish = (next: RollupState) => {
        state = next;
        listeners.forEach(listener => listener());
    };
    const load = () => {
        const session = getSession?.();
        if (pending && pendingSession === session) return pending;
        pendingSession = session;
        const owner = {};
        pending = Promise.resolve().then(() => {
            checkRollupSession(session, getSession?.());
            return version();
        }).then(value => {
            checkRollupSession(session, getSession?.());
            return tables(value);
        }).then(
            (snapshot): RollupState => ({ kind: 'ready', snapshot }),
            (error): RollupState => ({ kind: 'failed', reason: error instanceof Error ? error.message : String(error) })
        ).then(result => {
            if (session !== getSession?.()) result = { kind: 'failed', reason: sessionChanged };
            if (state.kind === 'loading' && state.owner === owner) {
                pending = undefined;
                publish(result);
            }
            return result;
        });
        publish({ kind: 'loading', owner });
        return pending;
    };
    return {
        load, read: () => state,
        preload() {
            if (!deferred && state.kind === 'idle') void load();
        },
        deferPreload() {
            deferred = true;
            return () => { deferred = false; };
        },
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

export const BoardStartup = createContext<ReturnType<typeof createRollupLoader> | null>(null);

export function useBoardStartup(version: Probe, tables: Tables, enabled = true, remember?: (tables: RollupTables) => void, getSession: SessionReader = getRequestSession) {
    const [loader] = useState(() => createRollupLoader(version, tables, getSession));
    useEffect(() => {
        if (!remember) return;
        return loader.subscribe(() => {
            const state = loader.read();
            if (state.kind === 'ready') remember(state.snapshot.tables);
        });
    }, [loader, remember]);
    useEffect(() => {
        if (enabled) loader.preload();
    }, [enabled, loader]);
    return loader;
}

// The public shell owns the loader. Its child must defer the shell's
// preload until the file has arrived and has a panel that needs rollup.
export function useHostedBoardStartup(enabled: boolean) {
    const loader = useContext(BoardStartup);
    useLayoutEffect(() => enabled ? undefined : loader?.deferPreload(), [enabled, loader]);
    useEffect(() => {
        if (enabled) loader?.preload();
    }, [enabled, loader]);
    return loader;
}

const noop = () => () => {};
const missing = () => undefined;
export function usePanelRollup(panel: any, fallback: unknown) {
    const loader = useContext(BoardStartup);
    const required = needsRollup(panel);
    const state = useSyncExternalStore(required && loader ? loader.subscribe : noop, required && loader ? loader.read : missing);
    useEffect(() => {
        if (state?.kind === 'idle') void loader?.load();
    }, [loader, state]);
    return {
        current: () => !required || !loader || (state?.kind === 'ready' && loader.read() === state),
        state, retry: loader?.load, ready: !state || state.kind === 'ready',
        snapshot: state?.kind === 'ready' ? state.snapshot : loader ? undefined : fallback,
    };
}
