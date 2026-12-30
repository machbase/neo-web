import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import { BoardSyncContext, type SyncActions, type SyncResult } from '@/dashboardRuntime/boardContext';
import { readCursorColor } from '@/utils/dashboardSyncGroups';
import type { ExtensionPanelSync } from '../types';
import { runExtensionAction } from './extensionAction';
import { ExtensionPanelContext } from './panelContext';

export function usePanelSync(): ExtensionPanelSync | null {
    const binding = useContext(ExtensionPanelContext);
    const sync = useContext(BoardSyncContext);
    const mounted = useRef(true);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    return useMemo(() => {
        if (!binding) return null;
        const selfId = binding.info.panel.id;
        const group = sync?.groups.find(item => item.panelIds.includes(selfId));
        const members = new Set(group?.panelIds);
        const panels = Object.freeze((sync?.panels ?? []).filter(panel => panel.id.trim() !== '' && panel.id !== selfId)
            .map(({ id, title, type }) => Object.freeze({ id, title, type, linked: members.has(id) })));
        const linkedPanelIds = Object.freeze(panels.filter(panel => panel.linked).map(panel => panel.id));
        const validPeer = (id: string) => typeof id === 'string' && id.trim() !== '' && id !== selfId;
        const edit = (action: (editor: SyncActions) => SyncResult, peerAction?: 'link' | 'unlink') => {
            runExtensionAction(() => {
                const result = sync?.unsupportedFormat ? 'unsupportedFormat'
                    : !mounted.current || !sync?.canEdit || binding.isSuspended?.() ? 'readOnly'
                    : action(sync);
                if (result === 'unsupportedFormat') toast('Existing sync groups use an unsupported format.');
                if (result === 'readOnly') toast('Sync groups can only be edited in the panel editor.');
                if (result === 'invalidPeer') toast(peerAction === 'unlink' ? 'Choose a valid panel to unlink.' : 'Choose a valid panel to link.');
            }, 'Could not update panel sync.');
        };
        return Object.freeze({
            panels, linkedPanelIds, color: group?.color ?? sync?.pendingColor, canEdit: Boolean(sync?.canEdit),
            link: (id: string) => edit(editor => validPeer(id) ? editor.link(id) : 'invalidPeer', 'link'),
            unlink: (id: string) => edit(editor => validPeer(id) ? editor.unlink(id) : 'invalidPeer', 'unlink'),
            leave: () => edit(editor => editor.leave()),
            setColor: (color?: string) => edit(editor => {
                if (color === undefined || color === '') return editor.setColor(undefined);
                const valid = readCursorColor(color);
                if (!valid) {
                    toast('Choose a valid cursor color.');
                    return;
                }
                return editor.setColor(valid);
            }),
        });
    }, [binding, sync]);
}
