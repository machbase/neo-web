import { useContext, useEffect, useInsertionEffect, useMemo, useSyncExternalStore } from 'react';
import { runExtensionAction } from './extensionAction';
import toast from 'react-hot-toast';
import { readCursorColor } from '@/utils/dashboardSyncGroups';
import { isJsonObject, type ExtensionSeekOptions, type ExtensionPanelTime } from '@/extensions/types';
import { BoardTimeContext, type TimeGroup } from '@/dashboardRuntime/boardContext';
import type { BoardRange as Range, SeekListener as Listener } from '@/dashboardRuntime/boardHost';
export { BoardRangeContext, BoardTimeContext, TimeGroup } from '@/dashboardRuntime/boardContext';

const noop = () => {};
const noSubscription = () => noop;
const noRange = () => null;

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

    const clearListeners = () => {
        subscriptions.forEach(listener => group.seekListeners.delete(listener));
        subscriptions.clear();
    };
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
                    runExtensionAction(() => listener(ms, ...args), 'A seek listener failed.');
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
            return () => {
                active = false;
                clearListeners();
            };
        },
        clearListeners,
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
    // Suspense disconnects layout effects while retaining passive subscriptions.
    // Match their lifetime, including Strict Mode's cleanup and resubscription.
    useEffect(() => endpoint?.clearListeners, [endpoint]);
    return useMemo(() => endpoint ? { ...endpoint.commands, range } : null, [endpoint, range]);
}
