import { commandSubr, delSubr, getSubrItem, type BridgeItemType, type CommandSubrStateType, type SUBR_ITEM_RES_TYPE } from '@/api/repository/bridge';
import { useReadTabsTransaction, useTabTransaction, useManagementWrite, useManagementTabs, type GBoardListType } from '@/features/tabs/runtime';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { gBridgeList } from '@/recoil/recoil';

type Subscriber = SUBR_ITEM_RES_TYPE['data'];
type Target = { bridge: BridgeItemType; subr: Subscriber };
type Change = { type: 'delete' } | { type: 'state'; state: string; stateUnavailable: boolean };

// Only a failed client status lookup can carry this symbol; a server state literally named "UNKNOWN" never has it.
const SUBSCRIBER_STATE_UNAVAILABLE = Symbol('subscriberStateUnavailable');
type AnnotatedSubscriber = Subscriber & { [SUBSCRIBER_STATE_UNAVAILABLE]?: true };

export function isSubscriberStateUnavailable(subr: unknown): boolean {
    return typeof subr === 'object' && subr !== null && (subr as AnnotatedSubscriber)[SUBSCRIBER_STATE_UNAVAILABLE] === true;
}

function withSubscriberState<T extends object>(item: T, state: string, unavailable: boolean): T {
    const next = { ...item, state } as T & AnnotatedSubscriber;
    if (unavailable) {
        next[SUBSCRIBER_STATE_UNAVAILABLE] = true;
    } else {
        delete next[SUBSCRIBER_STATE_UNAVAILABLE];
    }
    return next;
}

export function subscriberFields(bridge: BridgeItemType, subr?: Subscriber) {
    const code = { bridge, subr: subr ?? {} };
    return {
        name: subr ? `SUBR: ${subr.name}` : 'SUBR: create',
        mode: subr ? 'detail' : 'create',
        code,
        savedCode: subr ? code : false,
    };
}

function matches(board: GBoardListType, bridgeName: string, subrId: number) {
    return board.type === 'subscriber' && board.mode !== 'create' &&
        board.code?.bridge?.name === bridgeName && board.code?.subr?.id === subrId;
}

export function useSubscriberTabActions() {
    const run = useTabTransaction();
    const transact = useAtomTransaction();
    const write = useManagementWrite();
    const { open } = useManagementTabs();
    const { getStateSnapshot } = useReadTabsTransaction();

    function openSubscriber(bridge: BridgeItemType, subr?: Subscriber) {
        open('subscriber', subscriberFields(bridge, subr));
    }

    function captureOwner({ bridge, subr }: Target) {
        const { boards, meta } = getStateSnapshot();
        const owner = boards.find(board => matches(board, bridge.name, subr.id));
        return {
            session: meta.sessionRevision, bridge, bridgeName: bridge.name, subrId: subr.id,
            ownerTabId: owner?.id, remountRevision: owner && meta.tabById[owner.id]?.meta.remountRevision,
        };
    }

    function applyChange(owner: ReturnType<typeof captureOwner>, change: Change) {
        const { bridgeName, subrId, ownerTabId, remountRevision } = owner;
        run(tx => {
            if (tx.getSessionRevision() !== owner.session) return;
            const childs = transact(({ get, set }) => {
                const tree: BridgeItemType[] = get(gBridgeList);
                const bridge = tree.find(item => item.name === bridgeName);
                const children = bridge?.childs;
                if (!bridge) return;
                if (!children?.some(child => child.id === subrId)) {
                    return change.type === 'delete' ? (children ?? []) : undefined;
                }

                const next = change.type === 'delete'
                    ? children.filter(child => child.id !== subrId)
                    : children.map(child => child.id === subrId
                        ? withSubscriberState(child, change.state, change.stateUnavailable)
                        : child);
                set(gBridgeList, tree.map(item => item === bridge ? { ...item, childs: next } : item));
                return next;
            });

            // The tree belongs to the server target. Only the captured tab
            // instance owns its body and the sidebar highlight.
            if (!childs || ownerTabId === undefined) return;
            tx.updateTabs((boards, _selected, meta) => {
                const current = boards.find(board => board.id === ownerTabId);
                if (!current || meta.tabById[ownerTabId]?.meta.remountRevision !== remountRevision ||
                    !matches(current, bridgeName, subrId)) return {};

                const subr = change.type === 'delete'
                    ? childs.at(-1)
                    : withSubscriberState(current.code.subr, change.state, change.stateUnavailable);
                const fields = subscriberFields(change.type === 'delete' ? owner.bridge : current.code.bridge, subr);
                return { boards: boards.map(board => board === current ? { ...board, ...fields } : board) };
            }, { intent: 'save' });
        });
    }

    async function deleteSubscriber(target: Target) {
        const owner = captureOwner(target);
        return write('subscriber', owner.subrId, async () => {
            const result = await delSubr(owner.subrId);
            if (result.success) applyChange(owner, { type: 'delete' });
            return result;
        });
    }

    async function updateSubscriberState(target: Target, command: CommandSubrStateType) {
        const owner = captureOwner(target);
        return write('subscriber', owner.subrId, async () => {
            const result = await commandSubr(command, owner.subrId);
            if (getStateSnapshot().meta.sessionRevision !== owner.session) return;
            const info = await getSubrItem(owner.subrId);
            const ok = Boolean(info?.success);
            applyChange(owner, { type: 'state', state: ok ? info.data.state : 'UNKNOWN', stateUnavailable: !ok });
            return result;
        });
    }

    return { openSubscriber, deleteSubscriber, updateSubscriberState };
}
