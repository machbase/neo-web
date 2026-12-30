import { useRef, useState } from 'react';
import { saveWorkspaceDoc, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { dropDraft, readDraft, settleDraft } from './drafts';
import { workspaceFailureText } from './workspaceFailure';

export interface UseSaveDraftParams {
    /** Takes what the server answered. */
    onSaved: (aDoc: WorkspaceDocView) => void;
    /** It is in, and could not be read back: the list brings it. */
    onUnread: () => void;
    /** Reads the document again, as it has moved on; answers what it is at now. */
    follow: (aId: string) => Promise<WorkspaceDocView | undefined>;
}

/** Saves what was changed in a document as its next version (#1610), and asks first when that is not the one after the version it was made from. */
export const useSaveDraft = ({ onSaved, onUnread, follow }: UseSaveDraftParams) => {
    const [sNewer, setNewer] = useState<{ id: string; base: number; latest?: number }>();
    const sSaving = useRef(new Set<string>());
    const [, redraw] = useState(0);
    const setSaving = (aId: string, aIsSaving: boolean) => {
        sSaving.current[aIsSaving ? 'add' : 'delete'](aId);
        redraw((aCount) => aCount + 1);
    };

    /** `aOver` is a newer version to save after. */
    const save = async (aDoc: WorkspaceDocView, aOver?: number): Promise<void> => {
        const { id, name, kind } = aDoc;
        const sDraft = readDraft(id);
        if (!sDraft || sSaving.current.has(id)) return;
        const version = aOver ?? sDraft.base;
        setSaving(id, true);
        const sResult = await saveWorkspaceDoc({ id, name, kind, version }, sDraft.text).catch(() => undefined);
        if (sResult?.ok) {
            settleDraft(id, sResult.data.version, sDraft.text);
            setNewer(undefined);
            onSaved(sResult.data);
            showTranslatedToast(Toast.success, (t) => t('workspace.library.tab.saved.success', { version: sResult.data.version }), { id: 'library-save' });
        } else if (sResult?.cause === 'unread') {
            settleDraft(id, version + 1, sDraft.text);
            setNewer(undefined);
            onUnread();
            showTranslatedToast(Toast.error, (t) => t('workspace.library.save-unread.error', { name: `v${version + 1}`, reason: workspaceFailureText(sResult, t) }), { id: 'library-save' });
        } else if (sResult?.cause === 'conflict') {
            const sNow = await follow(id);
            setNewer({ id, base: sDraft.base, latest: sNow?.version });
        } else if (sResult) {
            // deleted elsewhere: the screen is to say so
            if (sResult.cause === 'missing') onUnread();
            showTranslatedToast(Toast.error, (t) => t('workspace.library.tab.save-failed.error', { name, reason: workspaceFailureText(sResult, t) }), {
                id: 'library-save',
                duration: 8000,
                action: sResult.cause === 'missing' ? undefined : { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void save(aDoc, aOver) },
            });
        }
        setSaving(id, false);
    };

    return {
        save,
        isSaving: (aId: string) => sSaving.current.has(aId),
        /** A version came in between: what to do with the changes is asked. */
        newer: sNewer,
        closeNewer: () => setNewer(undefined),
        discard: (aId: string) => {
            dropDraft(aId);
            setNewer(undefined);
        },
    };
};
