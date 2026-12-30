import { useEffect, useRef, useState } from 'react';
import { createWorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import { showTranslatedToast } from '@/i18n/LiveText';
import { freeName, withKind } from './documentKinds';
import { FirstSaveModal } from './FirstSaveModal';
import { useShowDocument } from './useDocTab';
import { useLibrary } from './useLibrary';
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

/** Makes a blank document in My workspace, and opens it (#1610). `dialog` is what is said when its table could not be made. */
export const useNewDocument = (aOnMade?: () => void) => {
    const { reload, put, currentWorkspace } = useLibrary();
    const showDocument = useShowDocument();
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
        const sResult = await createWorkspaceDoc(sName, aKind, '', sWorkspace, sStopped && ((steps) => setStopped({ ...sStopped, setup: { ...sStopped.setup, steps } }))).catch(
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
        sFresh = sResult.data.id;
        showDocument(sResult.data.id);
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
