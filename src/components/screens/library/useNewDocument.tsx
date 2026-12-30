import { useEffect, useRef, useState } from 'react';
import { useSetRecoilState } from 'recoil';
import { createWorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { Toast } from '@/design-system/components';
import type { GBoardListType } from '@/features/tabs/runtime';
import i18n from '@/i18n';
import { showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryDocId } from '@/recoil/library';
import { freeName, isDrawn, tabContent, withKind } from './documentKinds';
import { FirstSaveModal } from './FirstSaveModal';
import { useShowDocument } from './useDocTab';
import { useLibrary } from './useLibrary';
import { useOpenDocument } from './useOpenDocument';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';

/** The blank document just made: its editor takes the focus, to be typed in at once. */
let sFresh = '';
export const useIsFresh = (aId: string) => {
    const [sIsFresh] = useState(() => sFresh === aId);
    useEffect(() => {
        if (sFresh === aId) sFresh = '';
    }, [aId]);
    return sIsFresh;
};

/** What a new tab of the kind's editor starts with, as its file would hold it; a text starts empty. */
const blankContent = (aKind: string) => (isDrawn(aKind) ? tabContent({ ...newBoardFields({ type: aKind, label: '' }), code: '' } as unknown as GBoardListType) : '');

/** Makes a blank document in My workspace, and opens it where it is edited: here, or in a tab of its editor (#1610). `dialog` is what is said when its table could not be made. */
export const useNewDocument = (aOnMade?: () => void) => {
    const { reload, put, currentWorkspace } = useLibrary();
    const showDocument = useShowDocument();
    const openDocument = useOpenDocument();
    const pick = useSetRecoilState(gLibraryDocId);
    const [sIsBusy, setIsBusy] = useState(false);
    const sWorking = useRef(false);
    const [sStopped, setStopped] = useState<{ kind: string; workspace?: string; setup: NonNullable<WorkspaceFailure['setup']> }>();

    const make = async (aKind: string, aWorkspace?: string) => {
        const fail = (aFailure: WorkspaceFailure) =>
            showTranslatedToast(Toast.error, (t) => t('workspace.library.new.create.error', { reason: workspaceFailureText(aFailure, t) }), { id: 'library-new' });
        // the names that are taken, as they are now
        const sList = await reload();
        if (!sList) return;
        if (!sList.ok) return fail(sList);
        const { docs, workspaces } = sList.data;
        const sWorkspace = [aWorkspace, currentWorkspace].find((aId) => workspaces.some(({ id }) => id === aId)) ?? workspaces[0].id;
        const sName = freeName(
            withKind(i18n.t('workspace.library.new.name.label'), aKind),
            docs.filter(({ workspace }) => workspace === sWorkspace),
        );
        const sContent = blankContent(aKind);
        const sResult = await createWorkspaceDoc(sName, aKind, sContent, sWorkspace, sStopped && ((steps) => setStopped({ ...sStopped, setup: { ...sStopped.setup, steps } }))).catch(
            () => undefined,
        );
        if (!sResult) return;
        if (!sResult.ok) {
            if (sResult.setup) return setStopped({ kind: aKind, workspace: aWorkspace, setup: sResult.setup });
            setStopped(undefined);
            // it may be there after all
            void reload();
            return fail(sResult);
        }
        setStopped(undefined);
        put(sResult.data);
        if (isDrawn(aKind)) {
            // My workspace shows it too, for when its tab is left
            pick(sResult.data.id);
            openDocument(sResult.data, sResult.data.version, sContent);
        } else {
            sFresh = sResult.data.id;
            showDocument(sResult.data.id);
        }
        aOnMade?.();
    };
    /** Twice pressed makes one. */
    const create = async (aKind: string, aWorkspace?: string) => {
        if (sWorking.current) return;
        sWorking.current = true;
        setIsBusy(true);
        await make(aKind, aWorkspace);
        sWorking.current = false;
        setIsBusy(false);
    };

    return {
        create,
        isBusy: sIsBusy,
        dialog: sStopped ? (
            <FirstSaveModal
                setup={sStopped.setup}
                running={sIsBusy}
                onClose={() => setStopped(undefined)}
                onRetry={() => void create(sStopped.kind, sStopped.workspace)}
                className={dialog.ground}
            />
        ) : null,
    };
};
