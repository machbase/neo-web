import { useSyncExternalStore } from 'react';
import { createConfirmedBaseline, isConfirmedBaseline, type SavedBaseline } from '@/features/tabs/core/unions';
import { getRequestSession, invalidateRequestSession } from '@/api/core/requestSession';
import {encodeFilePath} from '@/utils/filePath';
import { captureFileMutationPaths, forgetFileIdentities, type FileMutationScope } from '@/utils/fileIdentity';
import { getFileRequestFailure, getFileResponseBody } from '@/utils/fileRequestResult';

type Phase = 'queued' | 'sent' | 'acknowledging' | 'unknown' | 'finished' | 'cancelled';
type FileRead = {path: string; session: number; changed: boolean; cancelled: boolean};
type OwnerAction = {ownerId: string; session: number; number: number; pending: boolean};
type Operation = {
    number: number; kind: 'write' | 'mutation'; paths: string[]; session: number; phase: Phase;
    scope: FileMutationScope; observed: boolean; changed: boolean; done: Promise<void>; finish: () => void;
};

// File transmission and owner navigation have different orderings. An owner's
// newer failed action must still supersede an older Save As to another file.
const ownerActions = new Map<string, OwnerAction>();
const actions = new Set<OwnerAction>();
const operations = new Set<Operation>();
const reads = new Set<FileRead>();
// This clock covers this browser window only. It is not a cross-client file version.
const fileChanges = new Map<string, {number: number; scope: FileMutationScope}>();
export function notifyExternalFolderChange(path: string) {
    const scope = captureFileMutationPaths([path]);
    fileChanges.set(encodeFilePath(path), { number: ++nextNumber, scope });
    for (const reader of reads) if (scope(reader.path) !== undefined) reader.changed = true;
    changed();
}
export const getFileObservationVersion = (path: string) => Math.max(0, ...[...fileChanges.values()]
    .filter(change => change.scope(path) !== undefined).map(change => change.number));
// A snapshot observes a point in the shared operation clock. Later identity
// refinement may change which old writes match a path, but cannot change when it was read.
export const getFileObservationClock = () => nextNumber;
export type FileObservation = Readonly<{ token: string; observedAt: number; writerId?: string; conflict?: true }>;
let nextObservationId = 0;
export const captureFileObservation = (): FileObservation => ({
    token: String(++nextObservationId), observedAt: getFileObservationClock(),
});

type FileSnapshot = { savedCode: unknown; savedBaseline?: SavedBaseline<unknown> };
type ConfirmedSnapshot = { savedBaseline: ReturnType<typeof createConfirmedBaseline> };

function hasFileSnapshot(board: FileSnapshot, path: string): board is FileSnapshot & ConfirmedSnapshot {
    const baseline = board.savedBaseline;
    return !!baseline && isConfirmedBaseline(baseline) && baseline.value === board.savedCode &&
        baseline.fileRef.path + baseline.fileRef.name === path;
}

export const stampFileSnapshot = <T extends FileSnapshot>(board: T, path: string, observation = captureFileObservation()): T & ConfirmedSnapshot => {
    const { token, observedAt, conflict } = observation;
    if (hasFileSnapshot(board, path) && board.savedBaseline.token === token && board.savedBaseline.observedAt === observedAt && board.savedBaseline.conflict === conflict) return board;

    const separator = path.lastIndexOf('/') + 1;
    const fileRef = { path: path.slice(0, separator), name: path.slice(separator) };
    const baseline = createConfirmedBaseline(board.savedCode, token, fileRef, observedAt);
    return { ...board, savedBaseline: conflict ? { ...baseline, conflict } : baseline };
};

// A discarded read never updates an editor. Keep the read time even when
// publication is delayed or the same read reaches several spelling variants.
export const publishLoadedBoard = <T extends FileSnapshot & { path: string; name: string }>(
    { board, observation }: { board: T; observation?: FileObservation },
) => stampFileSnapshot(board, board.path + board.name, observation);

// Only an observation for this exact binding and saved value can invalidate it.
export const isFileSnapshotCurrent = (board: FileSnapshot, path: string) =>
    !hasFileSnapshot(board, path) || (!board.savedBaseline.conflict && board.savedBaseline.observedAt >= getFileObservationVersion(path));

export function dashboardConflict(board: FileSnapshot & { type?: string }, path: string, version = getFileObservationVersion(path)) {
    if (board.type !== 'dsh') return false;
    const baseline = board.savedBaseline;
    return baseline?.status === 'unconfirmed' || (baseline?.status === 'confirmed' &&
        (!!baseline.conflict || !hasFileSnapshot(board, path) || baseline.observedAt < version));
}

const listeners = new Set<() => void>();
let nextNumber = 0, version = 0;
const changed = () => {version++; for (const listener of listeners) listener();};
export const subscribeFileOperations = (listener: () => void) => {listeners.add(listener); return () => {listeners.delete(listener);};};
export const getFileOperationVersion = () => version;
export const beginBoardSave = (ownerId: string) => {
    const action: OwnerAction = {ownerId, session: getRequestSession(), number: ++nextNumber, pending: true};
    actions.add(action); ownerActions.set(ownerId, action); changed();
    return {
        isLatest: () => action.session === getRequestSession() && ownerActions.get(ownerId) === action,
        isSaving: (id: string) => [...actions].some(other => other !== action && other.pending && other.session === getRequestSession() && other.ownerId === id),
        finish: () => {
            action.pending = false; actions.delete(action);
            if (![...actions].some(other => other.ownerId === ownerId)) ownerActions.delete(ownerId);
            changed();
        },
    };
};
export const hasPendingBoardSave = (ownerId: string) => [...actions].some(action =>
    action.pending && action.session === getRequestSession() && action.ownerId === ownerId);

type FileOperationFailure = {success: boolean; reason: string; fileMutationBlocked?: boolean; fileOperationCancelled?: boolean};
const CANCELLED_RESULTS = new WeakSet<object>();
const BLOCKED_RESULTS = new WeakSet<object>();
export const createCancelledFileResult = (reason = 'File operation cancelled because its owner or login changed.'): FileOperationFailure => {
    const result: FileOperationFailure = {success: false, reason, fileOperationCancelled: true};
    CANCELLED_RESULTS.add(result);
    return result;
};
export const createBlockedFileResult = (reason = 'The earlier file request is not confirmed. Save the draft to a different path.'): FileOperationFailure => {
    const result: FileOperationFailure = {success: false, reason, fileMutationBlocked: true};
    BLOCKED_RESULTS.add(result);
    return result;
};
export const isCancelledFileResult = (value: unknown): boolean =>
    typeof value === 'object' && value !== null && CANCELLED_RESULTS.has(value);
export const isBlockedFileResult = (value: unknown): boolean =>
    typeof value === 'object' && value !== null && BLOCKED_RESULTS.has(value);
const cancelledResult = (): FileOperationFailure => createCancelledFileResult();
const blockedResult = (): FileOperationFailure => createBlockedFileResult();
const active = (operation: Operation) => !['finished', 'cancelled'].includes(operation.phase);
const affected = (operation: Operation, path: string) => operation.scope(path) !== undefined;
const overlapping = (a: Operation, b: Operation) => a.paths.some(left => b.paths.some(right => {
    const forward = [a.scope.relation(left, right), b.scope.relation(left, right)];
    const reverse = [a.scope.relation(right, left), b.scope.relation(right, left)];
    if (forward.includes('same') || reverse.includes('same')) return true;
    // One verified separate relationship beats another scope's lack of facts.
    return !forward.includes('different') || !reverse.includes('different');
}));
const unknownAt = (path: string) => [...operations].some(operation => operation.phase === 'unknown' && affected(operation, path));

/** Sent reservations survive logout. Their responses cannot update a new UI,
 * but their server work may still be running on the same physical path. */
export const getUnknownFileIdentityPaths = (path: string): string[] => [...new Set([...operations]
    .filter(operation => active(operation) && affected(operation, path))
    .flatMap(operation => operation.paths.filter(target => operation.scope.relation(path, target) === 'unknown')))];
export const hasPendingFileWrite = (path: string): boolean => [...operations].some(operation => active(operation) && affected(operation, path));
export const isFileStateUnconfirmed = (path: string): boolean => unknownAt(path);

// React compares this primitive after each queue notification. An unrelated
// file cannot invalidate the snapshot, even when the global clock advances.
export function getTabFileQueueKey(tabId: string, filePath: string): string {
    const saving = hasPendingBoardSave(tabId);
    if (!filePath) return String(saving);
    return `${saving}:${hasPendingFileWrite(filePath)}:${isFileStateUnconfirmed(filePath)}:${getFileObservationVersion(filePath)}`;
}

export function useTabFileQueueState(tabId: string, filePath: string): string {
    const snapshot = () => getTabFileQueueKey(tabId, filePath);
    return useSyncExternalStore(subscribeFileOperations, snapshot, snapshot);
}

function createOperation(kind: Operation['kind'], paths: string[]): Operation {
    let finish!: () => void;
    const operation: Operation = {number: ++nextNumber, kind, paths, session: getRequestSession(), phase: 'queued',
        scope: captureFileMutationPaths(paths), observed: false, changed: false, done: new Promise<void>(resolve => {finish = resolve;}), finish: () => finish()};
    operations.add(operation); changed(); return operation;
}
function closeOperation(operation: Operation) {
    if (operation.phase !== 'unknown') {operation.phase = 'finished'; operations.delete(operation);}
    operation.finish(); changed();
}
function cancelQueued(operation: Operation) {
    if (operation.phase !== 'queued') return;
    operation.phase = 'cancelled'; operations.delete(operation); operation.finish(); changed();
}
function notifyReads(operation: Operation, result?: any) {
    if (operation.observed) return;
    // Neo rejects 401 in authentication, before the file handler runs. Keep a
    // fresh read's saved baseline when this old-login rejection arrives late.
    if (result?.status === 401 && !isUncertainFileResult(result)) return;
    operation.observed = true; operation.changed = true;
    const number = ++nextNumber;
    for (const path of operation.paths) fileChanges.set(encodeFilePath(path), {number, scope: operation.scope});
    for (const reader of reads) if (affected(operation, reader.path)) reader.changed = true;
}

/** A Neo completion response ends a request. A gateway/transport failure does
 * not. GET results, including 404, are never used as a request-completion proof. */
export const isUncertainFileResult = (value: any): boolean => {
    const failure = getFileRequestFailure(value);
    if (!failure) return false;
    if (failure.transport || [502,503,504].includes(value?.status)) return true;
    if (value && typeof value === 'object' && value.success === false) return false;
    const body = getFileResponseBody(value);
    return body?.success !== false;
};

export type FileWriteContext = {interveningChange?: boolean; hasPendingWrite: (path?: string) => boolean; isCurrent: () => boolean; canRetry: () => boolean; read: ConsistentFileReader};
export type FileWriteOptions = {
    onBlocked?: (reason: string) => void;
    /** Non-interactive identity lookup belongs to the reservation too. */
    prepare?: (context: FileWriteContext) => Promise<void>;
    beforeWrite?: (context: FileWriteContext) => Promise<boolean>;
    /** Reuse the final pure owner/dialog guard for a new physical HTTP retry. */
    canRetry?: (context: FileWriteContext) => boolean;
    onResult?: (result: any, context: FileWriteContext) => void | Promise<void>;
    onUncertain?: (context: FileWriteContext) => void | Promise<void>;
    onCancelled?: (path: string, isAffected?: (path: string) => boolean) => void;
    /** A terminal rejection may have partially changed the file. */
    onRejected?: (context: FileWriteContext, status?: number) => void | Promise<void>;
};
export class UncertainFileWriteError extends Error {
    constructor(error: unknown) {super(error instanceof Error ? error.message : 'Could not confirm whether the file was saved.'); this.name = 'UncertainFileWriteError';}
}

export const queueFileWrite = async (path: string, write: (context: FileWriteContext) => Promise<any>, options?: FileWriteOptions): Promise<any> => {
    const operation = createOperation('write', [path]);
    // Retain encountered mutations while identity lookups wait. They may finish
    // before this write is ready; that must not replay an old-path write later.
    const preceding = [...operations].filter(other => other !== operation);
    let changedDuringPost = false;
    let acknowledgedAt: number | undefined;
    const context: FileWriteContext = {
        // Include changes during rejection readback, excluding our own notification.
        get interveningChange() {
            return changedDuringPost || (acknowledgedAt !== undefined && getFileObservationVersion(path) > acknowledgedAt);
        },
        read: (path, read) => readFileConsistently(path, read, operation),
        isCurrent: () => operation.session === getRequestSession() && operation.phase !== 'cancelled',
        canRetry: () => context.isCurrent() && (options?.canRetry?.(context) ?? true),
        hasPendingWrite: target => [...operations].some(other => other.number > operation.number && other.kind === 'write' &&
            active(other) && affected(other, target ?? path)),
    };
    const block = () => {
        const result = blockedResult();
        if (context.isCurrent()) options?.onBlocked?.(result.reason);
        return result;
    };
    try {
        if (options?.prepare) await options.prepare(context);
        if (!context.isCurrent()) return cancelledResult();
        const previous = preceding.filter(other => (active(other) || other.kind === 'mutation') && overlapping(operation, other));
        // Structural changes and unknown requests reject new writes. Do not
        // retain them for a surprising automatic replay after a later lookup.
        if (previous.some(other => other.kind === 'mutation' || other.phase === 'unknown' || other.session !== operation.session)) return block();
        if (previous.length) await Promise.all(previous.map(other => other.done));
        if (!context.isCurrent()) return cancelledResult();
        if (unknownAt(path)) return block();
        if (options?.beforeWrite && !await options.beforeWrite(context)) return cancelledResult();
        if (!context.isCurrent()) return cancelledResult();
        if ([...operations].some(other => other !== operation && other.number < operation.number && other.kind === 'mutation' && active(other) && affected(other, path))) return block();
        operation.scope.capture();
        // A synchronous listener can close the owner or start a move. Queued
        // and sent both count as pending, so don't notify again before write.
        changed();
        if (!context.canRetry()) return cancelledResult();
        operation.phase = 'sent';
        const sentAt = getFileObservationClock();
        let value: any;
        try {value = await write(context);}
        catch (error) {
            operation.phase = 'unknown'; notifyReads(operation); changed();
            if (context.isCurrent()) await options?.onUncertain?.(context);
            if (options?.onUncertain && context.isCurrent()) throw new UncertainFileWriteError(error);
            if (!context.isCurrent()) return cancelledResult();
            throw error;
        }
        // A package operation can finish outside this queue during the POST.
        // Record it before publishing this request's own counter.
        changedDuringPost = getFileObservationClock() > sentAt && getFileObservationVersion(path) > sentAt;
        notifyReads(operation, value);
        acknowledgedAt = getFileObservationClock();
        if (isUncertainFileResult(value)) {
            operation.phase = 'unknown'; changed();
            if (context.isCurrent()) await options?.onUncertain?.(context);
            if (options?.onUncertain && context.isCurrent()) throw new UncertainFileWriteError(value);
        } else {
            operation.phase = 'acknowledging'; changed();
            if (context.isCurrent()) {
                if (getFileRequestFailure(value)) await options?.onRejected?.(context, value?.status);
                await options?.onResult?.(value, context);
            }
        }
        return context.isCurrent() ? value : cancelledResult();
    } finally {closeOperation(operation);}
};

export type ConsistentFileReader = <T>(path: string, read: () => Promise<T>) => Promise<T | ReturnType<typeof cancelledResult>>;
export const readFileConsistently = async <T>(path: string, read: () => Promise<T>, permit?: Operation): Promise<T | ReturnType<typeof cancelledResult>> => {
    const session = getRequestSession();
    const blocked = () => [...operations].some(other => other !== permit && active(other) && affected(other, path) &&
        (other.kind === 'mutation' && (other.phase === 'unknown' || !permit || other.number < permit.number || other.phase === 'sent')));
    if (blocked()) return blockedResult();
    const state: FileRead = {path, session, changed: false, cancelled: false}; reads.add(state);
    try {
        for (;;) {
            state.changed = false;
            const result = await read();
            if (state.cancelled || session !== getRequestSession()) return cancelledResult();
            if (blocked()) return blockedResult();
            if (!state.changed) return result;
        }
    } finally {reads.delete(state);}
};

export type FileMutationContext = {
    versionBeforeMutation?: (path: string) => number;
    scope: FileMutationScope; read: ConsistentFileReader; isCurrent: () => boolean; commit: () => void; unchanged: () => void;
};
export const runFileMutation = async <T>(paths: string[], mutate: (isCurrent: () => boolean, context: FileMutationContext) => Promise<T>, prepare?: (context: FileMutationContext) => Promise<void>, onResult?: (result: T, context: FileMutationContext) => Promise<void>): Promise<T | ReturnType<typeof cancelledResult>> => {
    const operation = createOperation('mutation', paths);
    const isCurrent = () => operation.session === getRequestSession() && operation.phase !== 'cancelled';
    // Capture immediately before the move publishes its own change. The old file may
    // share a map key with this operation, so checking the live map afterward is too late.
    let before: Array<{number: number; scope: FileMutationScope}> = [];
    const commit = (result?: unknown) => {
        if (!operation.observed) before = [...fileChanges.values()];
        notifyReads(operation, result);
    };
    const context: FileMutationContext = {scope: operation.scope, isCurrent, commit,
        versionBeforeMutation: path => Math.max(0, ...before.filter(change => change.scope(path) !== undefined).map(change => change.number)), unchanged: () => {operation.observed = true;}, read: (path, read) => readFileConsistently(path, read, operation)};
    try {
        for (const other of operations) if (other !== operation && other.number < operation.number && other.kind === 'write' && other.phase === 'queued' &&
            paths.some(path => other.paths.some(target => operation.scope.relation(target, path) === 'same'))) cancelQueued(other);
        if (prepare) await prepare(context);
        if (!isCurrent()) return cancelledResult();
        operation.scope.capture();
        // Writes may start their own lookup while this mutation prepares.
        // Once proven related, cancel them too, including newer unsent writes.
        for (const other of operations) if (other !== operation && other.kind === 'write' && other.phase === 'queued' &&
            paths.some(path => other.paths.some(target => operation.scope.relation(target, path) === 'same'))) cancelQueued(other);
        const previous = [...operations].filter(other => other !== operation && other.number < operation.number && active(other) && overlapping(operation, other));
        if (previous.some(other => other.phase === 'unknown' || other.session !== operation.session)) return blockedResult();
        // Cancel unsent writes only. A sent success still acknowledges its file
        // before the mutation changes the path. Earlier owned reads survive.
        for (const other of previous) if (other.kind === 'write') cancelQueued(other);
        await Promise.all(previous.map(other => other.done));
        if (!isCurrent()) return cancelledResult();
        if (paths.some(unknownAt)) return blockedResult();
        operation.scope.capture(); operation.phase = 'sent'; changed();
        let result: T;
        try {result = await mutate(isCurrent, context);}
        catch (error) {operation.phase = 'unknown'; notifyReads(operation); if (!isCurrent()) return cancelledResult(); throw error;}
        if (isUncertainFileResult(result)) operation.phase = 'unknown';
        else operation.phase = 'acknowledging';
        commit(result);
        // The wire result is final before readback/UI work. A stale GET 401
        // cannot turn a completed PUT into an unknown physical request.
        if (isCurrent() && onResult) {
            try { await onResult(result, context); }
            catch (error) { if (isCurrent()) throw error; }
        }
        return isCurrent() ? result : cancelledResult();
    } finally {
        if (operation.changed && operation.phase !== 'finished')
            for (const path of paths) forgetFileIdentities(path, candidate => operation.scope(candidate) !== undefined);
        closeOperation(operation);
    }
};

/** Compatibility cancellation: only unsent writes can be cancelled. Structural
 * API callers use runFileMutation to drain sent work before DELETE or PUT. */
export const cancelPendingFileWrites = (path: string): void => {
    for (const operation of operations) if (operation.kind === 'write' && affected(operation, path)) cancelQueued(operation);
};
export const cancelAllPendingFileWrites = (bumpSession = true): void => {
    if (bumpSession) invalidateRequestSession();
    for (const operation of operations) {
        cancelQueued(operation);
        // A completed wire request has no physical work left. Old readback can
        // still settle later, but must neither reserve nor invalidate new-login files.
        if (operation.phase === 'acknowledging') closeOperation(operation);
    }
    for (const reader of reads) reader.cancelled = true;
    reads.clear(); ownerActions.clear(); actions.clear(); forgetFileIdentities(); changed();
};

/** Each isolated test owns its simulated server. Production logout deliberately
 * does not discard live or unknown physical reservations. */
export const resetFileOperationsForTests = (): void => {
    cancelAllPendingFileWrites();
    for (const operation of operations) operation.finish();
    operations.clear(); fileChanges.clear(); changed();
};
