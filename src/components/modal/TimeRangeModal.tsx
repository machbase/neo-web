import { useEffect, useState } from 'react';
import { revisions } from '@/features/tabs/runtime/boardTransaction';
import { useReadTabsTransaction, useSelectedTabId, useTabById, useTabDialog, useTabMetaById } from '@/features/tabs/runtime';
import RangeForm, { type TimeRangeModalProps } from '@/components/dashboard/controls/TimeRangeModal';
import { fetchBlockBaseMinMax } from '@/dashboardRuntime/dashboardBaseMinMax';

// Standalone viewers own their data locally and must never subscribe to tabs.
const TimeRangeModal = (props: TimeRangeModalProps) => props.ownerTabId !== undefined
    ? <OwnedRangeModal {...props} ownerTabId={props.ownerTabId} />
    : <RangeForm {...props} />;

const OwnedRangeModal = (props: TimeRangeModalProps & { ownerTabId: string }) => {
    const { pSetTimeRangeModal } = props;
    const dialog = useTabDialog(props.ownerTabId);
    const read = useReadTabsTransaction();
    const selectedId = useSelectedTabId();
    const board = useTabById(dialog.ownerTabId);
    const tabMeta = useTabMetaById(dialog.ownerTabId);
    const [tableRevision] = useState(() => props.selectedTableRevision ??
        (board?.type === 'DataViewer' ? tabMeta?.selectedTableRevision : undefined));
    const current = selectedId === dialog.ownerTabId && tabMeta?.remountRevision === dialog.remountRevision &&
        (tableRevision === undefined || tabMeta.selectedTableRevision === tableRevision);

    useEffect(() => {
        if (!current) {
            dialog.dismiss();
            pSetTimeRangeModal(false);
        }
    }, [current, dialog, pSetTimeRangeModal]);

    // The tab can change between the last render and a click or Enter key.
    const canApply = () => {
        const { selectedTabId, meta } = read.getStateSnapshot();
        return dialog.isOpen() && selectedTabId === dialog.ownerTabId && dialog.matches(meta) &&
            (tableRevision === undefined || revisions(meta.tabById[dialog.ownerTabId])?.selectedTableRevision === tableRevision);
    };

    if (!current) return null;
    return <RangeForm {...props} fetchBounds={fetchBlockBaseMinMax} board={board} canApply={canApply} update={edit => dialog.update(board => ({ ...board, ...edit(board) }), true)} />;
};

export default TimeRangeModal;
