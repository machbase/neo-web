import { createContext } from 'react';
import { chooseFrame, settleClock, usesExtent, type BoardClock, type BoardRead, type Edge, type Scope } from './boardClock';

export const BoardClockContext = createContext<BoardClock | null>(null);
export const BoardVariableCommit = createContext<((variables: { key: string }[]) => void) | undefined>(undefined);
export type ClockAction = 'range' | 'source' | 'variables' | 'refresh' | 'autoRefresh';
type Read = Promise<BoardRead> | (() => Promise<BoardRead>);

const mint = (start: Edge, end: Edge, source?: string | null, variables?: object) => ({ start, end, source, variables } as Scope);
export function createBoardClockStore() {
    let clock: BoardClock = {
        key: mint('', ''), frame: { kind: 'blocked', floor: 0, at: 0 },
        fence: { kind: 'open' }, pulse: { auto: 0, force: 0 },
    };
    let issued = 0;
    let timerPending = false;
    let refresh: (() => void) | undefined;
    const listeners = new Set<() => void>();
    function commit(next: BoardClock) {
        clock = next;
        listeners.forEach(fn => fn());
    }

    async function resolve(start: Edge, end: Edge, data: Read, kind: ClockAction = 'range',
        onRefresh?: () => void, source?: string | null, current: () => boolean = () => true) {
        const timer = kind === 'autoRefresh';
        const same = clock.key.start === start && clock.key.end === end && clock.key.source === source;
        // The legacy hook also accepts an already started promise. Consume a
        // rejected legacy promise even when this read is skipped.
        if (typeof data !== 'function') void data.catch(() => undefined);
        // A queued tick belongs to the choice which started its timer. It
        // cannot mint a new scope after another source has already settled.
        if (timer && issued && !same) return false;
        if (timer && clock.fence.kind !== 'open' && performance.now() < clock.fence.until) return false;
        const id = ++issued;
        const overlap = timer && timerPending;
        timerPending = timer;
        const force = kind === 'refresh' || kind === 'variables';
        const choose = !timer && (kind !== 'refresh' || !same);
        const key = choose || !same ? mint(start, end, source, kind === 'variables' ? {} : clock.key.variables) : clock.key;
        if (!timer) {
            refresh = onRefresh;
            const frame = choose ? chooseFrame(clock, key, Date.now(), id, kind === 'source' || kind === 'variables')
                : { ...clock.frame, floor: id };
            commit({ ...clock, key, frame, fence: { kind: force ? 'force' : 'choice', until: performance.now() + 30_000 } });
        } else if (clock.key !== key) {
            commit({ ...clock, key });
        }

        async function complete() {
            let read: BoardRead;
            try {
                read = await (usesExtent(key) ? typeof data === 'function' ? data() : data : undefined);
            } catch {
                read = undefined;
            }
            if (issued === id) timerPending = false;
            if (!current() || key !== clock.key || id < clock.frame.floor) return false;
            const next = settleClock(clock, read, id, Date.now(), timer);
            const callback = next.fence.kind === 'open' ? refresh : undefined;
            if (callback) refresh = undefined;
            const delivered = clock.frame !== next.frame;
            commit(next);
            callback?.();
            return delivered;
        }
        const result = complete();
        if (overlap) return false;
        return result;
    }

    return {
        resolve, read: () => clock,
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}
