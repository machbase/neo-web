import { createContext } from 'react';
import { runExtensionAction } from '@/extensions/host/extensionAction';
import type { ExtensionPanelSync, ExtensionSyncPanel } from '@/extensions/base/types';
import type { DashboardSyncGroup } from '@/utils/dashboardSyncGroups';
import type { BoardRange as Range, SeekListener as Listener } from './boardHost';

// An edited source invalidates the old board window until its extent arrives.
export const BoardTimeSourcePending = createContext(false);
export const BoardRangeContext = createContext<Range | null>(null);
export const BoardActiveContext = createContext(true);
export const BoardActiveProvider = BoardActiveContext.Provider;

export class BoardRefreshChannel {
    private readonly listeners = new Set<() => void>();

    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    emit() {
        for (const listener of Array.from(this.listeners)) {
            if (!this.listeners.has(listener)) continue;
            runExtensionAction(listener, 'A board refresh listener failed.');
        }
    }
}

export const BoardRefreshContext = createContext<BoardRefreshChannel | null>(null);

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
// Time subscribers need the live panel ID only. A title edit must not invalidate their context.
export const PanelTimeIdContext = createContext<string | undefined>(undefined);

export type SyncResult = void | 'unsupportedFormat' | 'readOnly' | 'invalidPeer';
export type SyncActions = {
    [K in 'link' | 'unlink' | 'leave' | 'setColor']: (...args: Parameters<ExtensionPanelSync[K]>) => SyncResult;
};
export type BoardSyncBinding = {
    readonly panels: readonly Omit<ExtensionSyncPanel, 'linked'>[];
    readonly groups: readonly DashboardSyncGroup[];
    readonly pendingColor?: string;
    readonly unsupportedFormat?: boolean;
} & ({ readonly canEdit: false } | ({ readonly canEdit: true } & SyncActions));

// Membership and labels have a different lifetime from range and seek subscriptions.
export const BoardSyncContext = createContext<BoardSyncBinding | null>(null);
