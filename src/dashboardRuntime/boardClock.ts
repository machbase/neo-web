import { defaultTimeBounds, resolveDashboardTime, timeMinMaxConverter, usesDataTimeRange } from '@/utils/bgnEndTimeRange';

export type Edge = string | number;
export type Bounds = Readonly<{ min: number; max: number; refresh?: boolean; autoRefresh?: boolean }>;
declare const measured: unique symbol;
export type RawExtent = Bounds & { readonly [measured]: true };
declare const scope: unique symbol;
export type Scope = Readonly<{ start: Edge; end: Edge; source?: string | null; variables?: object; [scope]: true }>;
export type BoardRead = Bounds | 'empty' | undefined;
type Pick = Readonly<{ id: object; seed: Bounds }>;
type Measurement = Readonly<{ raw?: RawExtent; floor: number; at: number }>;
export type ClockFrame = Measurement & (
    | { readonly kind: 'blocked'; readonly shown?: Bounds; readonly pick?: undefined }
    | { readonly kind: 'preview'; readonly shown?: Bounds; readonly pick: Pick }
    | { readonly kind: 'ready'; readonly shown: Bounds; readonly pick: Pick }
);
export type ClockFence = { readonly kind: 'open' } | { readonly kind: 'choice' | 'force'; readonly until: number };
export type BoardClock = Readonly<{ key: Scope; frame: ClockFrame; fence: ClockFence; pulse: Readonly<{ force: number; auto: number }> }>;

export const usesExtent = (key: Scope) => key.source !== null && usesDataTimeRange(key);
const range = (key: Scope, raw: RawExtent | undefined, at: number) => {
    const now = Math.floor(at / 1000) * 1000;
    const fallback = raw ?? defaultTimeBounds(now);
    return timeMinMaxConverter(key.start, key.end, fallback, at) ?? {
        min: resolveDashboardTime(key.start, now, fallback.max) ?? now,
        max: resolveDashboardTime(key.end, now, fallback.max) ?? now,
    };
};

export function chooseFrame(clock: BoardClock, key: Scope, at: number, floor: number, clear: boolean): ClockFrame {
    const raw = clear || key.source !== clock.key.source ? undefined : clock.frame.raw;
    const base = { raw, at, floor, shown: clock.frame.shown };
    if (!raw && usesExtent(key)) return { ...base, kind: 'blocked' };
    return { ...base, kind: 'preview', pick: { id: {}, seed: range(key, raw, at) } };
}

export function settleClock(clock: BoardClock, read: BoardRead, id: number, now: number, timer: boolean): BoardClock {
    const { key, frame, fence, pulse } = clock;
    if (id < frame.floor) return clock;
    const force = fence.kind === 'force';
    const auto = timer && fence.kind === 'open';
    if (usesExtent(key) && (read === undefined || (timer && read === 'empty' && frame.kind !== 'blocked'))) {
        // A failed tick cannot disqualify a slower successful measurement.
        if (timer) return { ...clock, pulse: { ...pulse, auto: pulse.auto + 1 } };
        return { ...clock, fence: { kind: 'open' }, pulse: force ? { ...pulse, force: pulse.force + 1 } : pulse };
    }
    const raw = !usesExtent(key) ? frame.raw : read === 'empty' ? undefined : read as RawExtent;
    // The first real sample supersedes the default window, even on a later tick.
    const replace = frame.kind === 'ready' && usesExtent(key) && !frame.raw && !!raw;
    const picking = frame.kind !== 'ready' || replace;
    const at = !raw && frame.kind !== 'ready' && frame.floor > 0 ? frame.at : now;
    const seed = range(key, raw, at);
    const shown = force ? { ...seed, refresh: true } : auto ? { ...seed, autoRefresh: true } : seed;
    const pick = picking ? { id: replace ? {} : frame.pick?.id ?? {}, seed } : frame.pick;
    return {
        key, fence: { kind: 'open' },
        pulse: { auto: pulse.auto + Number(auto), force: pulse.force + Number(force) },
        frame: { kind: 'ready', pick, raw, shown, at, floor: timer && read === 'empty' ? frame.floor : id },
    };
}
