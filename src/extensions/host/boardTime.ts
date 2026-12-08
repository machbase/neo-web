import { createContext, useContext, useInsertionEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import toast from 'react-hot-toast';
import { readCursorColor } from '@/utils/dashboardSyncGroups';
import { isJsonObject, type ExtensionSeekOptions, type ExtensionPanelTime } from '@/extensions/types';

type Range = NonNullable<ExtensionPanelTime['range']>;
export const BoardRangeContext = createContext<Range | null>(null);

type Listener = Parameters<ExtensionPanelTime['onSeek']>[0];
const noop = () => {};
const noSubscription = () => noop;
const noRange = () => null;

export class TimeGroup {
    range: Range | null = null;
    private rangeListeners = new Set<() => void>();
    readonly seekListeners = new Map<Listener, string>();

    subscribe = (listener: () => void) => {
        this.rangeListeners.add(listener);
        return () => { this.rangeListeners.delete(listener); };
    };
    snapshot = () => this.range;
    setRange({ start, end }: Range) {
        if (this.range?.start === start && this.range.end === end) return;
        this.range = Object.freeze({ start, end });
        this.rangeListeners.forEach(listener => listener());
    }
}

export interface TimeGroupBinding {
    readonly channel: TimeGroup;
    readonly color?: string;
}

export const BoardTimeContext = createContext<ReadonlyMap<string, TimeGroupBinding>>(new Map());

function seekArguments(options: unknown): [] | [ExtensionSeekOptions] {
    if (options === undefined) return [];
    if (!isJsonObject(options)) throw Error('Invalid seek options.');
    const raw = options.color;
    if (raw === undefined) return [];
    const color = readCursorColor(raw);
    if (!color) throw Error('Invalid cursor color.');
    return [Object.freeze({ color })];
}

function connect(group: TimeGroup, panelId: string) {
    let active = false;
    const subscriptions = new Set<Listener>();
    function attached() {
        if (!active) toast('This panel is no longer attached to the time group.');
        return active;
    }

    const commands = {
        setRange(value: Range) {
            if (!attached()) return;
            if (!Number.isFinite(value?.start) || !Number.isFinite(value?.end) || value.start >= value.end) {
                toast('The time range needs two finite timestamps with start before end.');
                return;
            }
            group.setRange(value);
        },
        seek(ms: number | null, options?: ExtensionSeekOptions) {
            if (!attached()) return;
            if (ms !== null && (!Number.isFinite(ms) || !group.range || ms < group.range.start || ms > group.range.end)) {
                toast('Choose a timestamp within the current time range.');
                return;
            }
            let args: [] | [ExtensionSeekOptions];
            try {
                args = seekArguments(options);
            } catch {
                toast('Choose a valid cursor color.');
                return;
            }
            for (const [listener, recipient] of Array.from(group.seekListeners)) {
                if (recipient !== panelId && group.seekListeners.has(listener)) {
                    try {
                        listener(ms, ...args);
                    } catch (error) {
                        let message = 'A seek listener failed.';
                        try { message = String(error); } catch { /* Extensions may throw non-stringifiable objects. */ }
                        toast(message);
                    }
                }
            }
        },
        onSeek(listener: Listener) {
            if (!attached()) return noop;
            if (typeof listener !== 'function') { toast('A seek listener must be a function.'); return noop; }
            const deliver: Listener = (...args) => listener(...args);
            subscriptions.add(deliver);
            group.seekListeners.set(deliver, panelId);
            return () => { subscriptions.delete(deliver); group.seekListeners.delete(deliver); };
        },
    };
    return {
        commands,
        attach() {
            active = true;
            return () => { active = false; };
        },
        clearListeners() {
            subscriptions.forEach(listener => group.seekListeners.delete(listener));
            subscriptions.clear();
        },
    };
}

export function useBoardPanelTime(panelId: string | undefined, preview = false): ExtensionPanelTime | null {
    const groups = useContext(BoardTimeContext);
    const group = preview || panelId === undefined ? undefined : groups.get(panelId)?.channel;
    const endpoint = useMemo(() => group && panelId !== undefined ? connect(group, panelId) : undefined, [group, panelId]);
    const range = useSyncExternalStore(group?.subscribe ?? noSubscription, group?.snapshot ?? noRange);
    // Commit the handle before descendant layout effects can subscribe through a parent.
    // Strict Mode replays layout effects child-first, without removing the committed tree.
    useInsertionEffect(() => endpoint?.attach(), [endpoint]);
    useLayoutEffect(() => endpoint?.clearListeners, [endpoint]);
    return useMemo(() => endpoint ? { ...endpoint.commands, range } : null, [endpoint, range]);
}
