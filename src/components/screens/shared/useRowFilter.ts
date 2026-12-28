import { useCallback, useMemo, useState } from 'react';
import { filterRows, type FilterOp, type RowCondition } from './rowFilter';

export interface FilterDraft {
    column: number;
    op: FilterOp;
    value: string;
}

const EMPTY_DRAFT: FilterDraft = { column: 0, op: 'has', value: '' };
const isReady = (aDraft: FilterDraft) => aDraft.op === 'nul' || aDraft.value.trim() !== '';

/** The filter over rows already received: the conditions kept as chips, and the one being written, which counts too. */
export const useRowFilter = () => {
    const [sDraft, setDraft] = useState<FilterDraft | null>(null);
    const [sKept, setKept] = useState<readonly RowCondition[]>([]);
    const conditions = useMemo(() => (sDraft && isReady(sDraft) ? [...sKept, sDraft] : sKept), [sDraft, sKept]);

    const clear = useCallback(() => {
        setDraft(null);
        setKept([]);
    }, []);
    const apply = useCallback(<T extends readonly unknown[]>(aRows: readonly T[]) => filterRows(aRows, conditions), [conditions]);

    return {
        draft: sDraft,
        kept: sKept,
        conditions,
        /** The row is on screen: being written, or with conditions. */
        open: sDraft !== null || sKept.length > 0,
        apply,
        clear,
        /** The one being written is ready to be kept. */
        canKeep: !!sDraft && isReady(sDraft),
        toggle: () => (sDraft !== null || sKept.length > 0 ? clear() : setDraft(EMPTY_DRAFT)),
        write: (aChange: Partial<FilterDraft>) => setDraft((aDraft) => ({ ...(aDraft ?? EMPTY_DRAFT), ...aChange })),
        keep: () => {
            if (!sDraft || !isReady(sDraft)) return;
            setKept([...sKept, { ...sDraft, value: sDraft.value.trim() }]);
            setDraft({ ...EMPTY_DRAFT, column: sDraft.column });
        },
        drop: (aIndex: number) => setKept(sKept.filter((_, i) => i !== aIndex)),
        /** A bar of the distribution: in place of what the column was filtered by. */
        only: (aCondition: RowCondition) => setKept([...sKept.filter(({ column }) => column !== aCondition.column), aCondition]),
    };
};

export type RowFilter = ReturnType<typeof useRowFilter>;
