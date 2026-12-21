import { useCallback, useMemo, useRef } from 'react';
import type { GBoardListType as Board } from './types';
import type { SingletonTabKind } from '../core/rules';
import type { LatestRequestController, RequestTicket } from '../core/concurrency';
import { useTabTransaction } from './zustandTabStore';
import { useTabStoreApi } from '../store/TabStoreContext';
import { pagePayload } from './boardProjection';
import { useTabOwner } from './useTabOwner';

type ManagementKind = Exclude<SingletonTabKind, 'DataViewer' | 'DBTable'>;
type Fields = Pick<Board, 'name' | 'code' | 'savedCode' | 'mode'>;
const activeLoads = new WeakMap<LatestRequestController, Map<ManagementKind, RequestTicket>>();

export function pendingManagementLoadTicket(requests: LatestRequestController, kind: ManagementKind): RequestTicket | undefined {
    const ticket = activeLoads.get(requests)?.get(kind);
    return ticket && requests.isCurrent(ticket) ? ticket : undefined;
}

export function detailFields(prefix: string, code?: Board['code']): Fields {
    return {
        mode: code == null ? 'create' : 'detail',
        name: prefix + ': ' + (code == null ? 'create' : prefix === 'SHELL' ? code.label : code.name),
        code,
        savedCode: code ?? false,
    };
}

export function useManagementTabs() {
    const { commands, latestRequests: requests } = useTabStoreApi();
    return useMemo(() => {
        const find = (kind: ManagementKind) => {
            const { order, tabById } = commands.getState();
            const id = order.find(id => tabById[id]?.payload.kind === kind);
            return id ? tabById[id]?.meta : undefined;
        };
        const open = (kind: ManagementKind, fields: Fields, activate = true) => {
            commands.openTab(pagePayload(kind, fields), activate);
        };
        const load = async (kind: ManagementKind, fetch: () => Promise<Fields | undefined>) => {
            const owner = find(kind);
            const ticket = requests.issue(['singletonTab', kind]);
            const focus = requests.issue(['focus', 'main']);
            const loads = activeLoads.get(requests) ?? new Map<ManagementKind, RequestTicket>();
            activeLoads.set(requests, loads);
            loads.set(kind, ticket);
            try {
                const fields = await fetch();
                if (!fields || !requests.isCurrent(ticket)) return;
                const current = find(kind);
                if (owner?.id !== current?.id) return;
                open(kind, fields, requests.isCurrent(focus));
            } finally {
                if (loads.get(kind) === ticket) loads.delete(kind);
                requests.release(ticket);
                requests.release(focus);
            }
        };
        return {
            open, load,
            pendingLoadTicket: (kind: ManagementKind) => pendingManagementLoadTicket(requests, kind),
        };
    }, [commands, requests]);
}

// The lock survives remounts and is shared with sidebar actions. A duplicate
// click never schedules a second write (especially important for issuance).
const pending = new WeakMap<LatestRequestController, Set<string>>();
export function useManagementWrite() {
    const run = useTabTransaction();
    return useCallback(async <T>(kind: ManagementKind, target: unknown, action: () => Promise<T>) => {
        const { requests, session } = run(tx => ({ requests: tx.getLatestRequestController(), session: tx.getSessionRevision() }));
        const key = JSON.stringify([session, kind, target]);
        const writes = pending.get(requests) ?? new Set<string>();
        if (writes.has(key)) return;
        pending.set(requests, writes);
        writes.add(key);
        try {
            return await action();
        } finally {
            writes.delete(key);
        }
    }, [run]);
}

export type ManagementProps = { ownerTabId: string; mode?: 'detail' | 'create' };
type WriteGuard = { current: () => boolean; unchanged: () => boolean };

function writeTarget(board: Board, ownerTabId: string, remountRevision: number) {
    if (board.mode === 'create') {
        return board.type === 'camera'
            ? { create: board.code?.alias, tabId: ownerTabId, remountRevision }
            : { create: remountRevision, tabId: ownerTabId };
    }
    switch (board.type) {
        case 'bridge': return board.code?.name;
        case 'subscriber': return board.code?.subr?.id;
        case 'camera': return [board.code?.alias, board.code?.camera_id];
        case 'backupdb': return null;
        default: return board.code?.id;
    }
}

export function useManagementForm(ownerTabId: string) {
    const owner = useTabOwner(ownerTabId);
    const run = useTabTransaction();
    const lock = useManagementWrite();
    const edits = useRef(0);
    const edited = useCallback(() => {
        edits.current++;
        const board = owner.read();
        if (board) run(tx => tx.getLatestRequestController().invalidate(['singletonTab', board.type as ManagementKind]));
    }, [owner, run]);
    const write = useCallback((action: (guard: WriteGuard) => Promise<void>, scope?: string) => {
        const board = owner.read();
        if (!board) return;
        const submitted = edits.current;
        const current = () => !!owner.read();
        const unchanged = () => {
            const latest = owner.read();
            return !!latest && submitted === edits.current && (latest.type !== 'backupdb' || latest.code === board.code);
        };
        const baseTarget = writeTarget(board, owner.ownerTabId, owner.remountRevision);
        const target = scope ? [scope, baseTarget] : baseTarget;
        return lock(board.type as ManagementKind, target, () => action({ current, unchanged }));
    }, [owner, lock]);
    const close = useCallback((userAction = true) => run(tx => {
        if (owner.matches(tx.getStateSnapshot().meta)) tx.closeTab(ownerTabId, userAction);
    }), [owner, ownerTabId, run]);
    return { owner, edited, write, close };
}
