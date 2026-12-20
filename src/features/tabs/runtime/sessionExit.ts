import { invalidateRequestSession } from '@/api/core/requestSession';
import { cancelAllPendingFileWrites } from '@/api/repository/fileWriteQueue';
import { SessionExitReason } from '../core/concurrency';

export { SessionExitReason };
type ExitHandler = (reason: SessionExitReason, revision: number) => void;

// The root error page outlives Recoil. Never retain an unmounted transaction
// to cancel file requests or to tell an old callback that its session ended.
let sessionRevision = 1;
const handlers = new Set<ExitHandler>();

export const getTabSessionRevision = () => sessionRevision;

export function registerTabSessionExit(handler: ExitHandler) {
    handlers.add(handler);
    return () => { handlers.delete(handler); };
}

export function exitTabSession(reason: SessionExitReason) {
    const revision = ++sessionRevision;
    // Invalidate request session before handlers so mounted stores and file-queue
    // subscribers never observe stale tabs alongside a newer session revision.
    invalidateRequestSession();
    try {
        for (const handler of handlers) handler(reason, revision);
    } finally {
        cancelAllPendingFileWrites(false);
    }
}
