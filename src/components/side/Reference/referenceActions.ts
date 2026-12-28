import { showTranslatedToast } from '@/i18n/LiveText';
import { fileMutationMessage, getFileMutationFailure } from '@/utils/fileMutationFailure';
import { getFileRequestFailureDetails } from '@/utils/fileRequestResult';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { urlFileNameError } from '@/utils/fileNameMessages';
import { getReferenceList, postFileList } from '@/api/repository/api';
import { gSelectedExtension } from '@/recoil/recoil';
import { gFileTree } from '@/recoil/fileTree';
import { TreeFetchDrilling } from '@/utils/UpdateTree';
import { Toast } from '@/design-system/components';
import { useEffect, useRef, useState } from 'react';
import { useRecoilCallback, useRecoilState, useSetRecoilState } from 'recoil';
import { nameFromUrl, type NameFromUrl } from '@/utils/fileName';
import { resolveCloneTarget } from '@/utils/fileExistence';
import { useClonePrompt } from '@/components/modal/useOverwritePrompt';

/**
 * The reference lists (docs, SDKs, cheat sheets ...) the server serves at /api/refs, and what their
 * entries do, shared by the References side panel and the New tab's reference widgets so both open
 * and install the same way.
 */
export type REFERENCE_ITEM = {
    title: string;
    address: string;
    type: string;
    target?: string;
};
export type REFERENCE_GROUP = { label: string; items: REFERENCE_ITEM[] };

const EDUCATION: REFERENCE_ITEM = {
    type: 'url',
    title: 'Education',
    address: 'https://github.com/machbase/education',
};

const BUILTIN_EDUCATION_ITEMS = new WeakSet<REFERENCE_ITEM>();

export const createBuiltinEducationReference = (): REFERENCE_ITEM => {
    const item: REFERENCE_ITEM = { ...EDUCATION };
    BUILTIN_EDUCATION_ITEMS.add(item);
    return item;
};

export const isBuiltinEducationReference = (aItem?: REFERENCE_ITEM): boolean =>
    Boolean(aItem && BUILTIN_EDUCATION_ITEMS.has(aItem));

/** Entries whose repository can be cloned into the server's files ("Quick install"). */
const SUPPORT_QUICK_INSTALL_LIST = ['Tutorials', 'Demo web app', 'Education'];

export const isQuickInstallable = (aTitle?: string) => SUPPORT_QUICK_INSTALL_LIST.some((aItem) => aItem.toUpperCase() === aTitle?.toUpperCase());

/**
 * The folder a quick install creates: the same URL->name rule as Git clone (nameFromUrl kind 'repo' -
 * decoded once, trailing repo suffix stripped, query/fragment ignored, validated). The verdict is returned as is:
 * `{ok:false, reason}` when the address gives no valid name.
 */
export const quickInstallFolder = (aItem: REFERENCE_ITEM): NameFromUrl => nameFromUrl(aItem?.address ?? '', { kind: 'repo' });


/** The server's lists, with Education added to REFERENCES (the server does not list it). */
export const fetchReferences = async (): Promise<REFERENCE_GROUP[]> => {
    const sData: any = await getReferenceList();
    // the request layer resolves a network failure or an HTTP error instead of rejecting; neither is
    // an empty list (issue #1570 F-103)
    const sFailure = getFileRequestFailureDetails(sData);
    if (sFailure) throw new Error(sFailure.fallbackUsed ? undefined : sFailure.reason);
    const sRefs: REFERENCE_GROUP[] = sData?.data?.refs ?? [];
    sRefs.forEach((aRef) => {
        if (aRef?.label?.toUpperCase() === 'REFERENCES' && !aRef.items?.some((aItem) => aItem?.address === EDUCATION.address)) aRef.items?.push(createBuiltinEducationReference());
    });
    return sRefs;
};

/** Opens a `url` entry the way the panel always has: in the window its `target` names. */
export const openReferenceUrl = (aItem: REFERENCE_ITEM) => window.open(aItem.address, aItem.target);

/**
 * Clones an entry's repository into a folder of the server's files, then shows it in the explorer - unless the
 * side panel was switched or closed meanwhile: a clone takes a while, and what was opened since stays.
 * Installs run one after another so their file tree refreshes do not overwrite each other.
 * An existing same-name folder is replaced by the clone (server behaviour), so it is asked about first (r14):
 * callers render the returned `prompt` (the clone ConfirmModal) and nothing else.
 */
export const useQuickInstall = () => {
    const [sFileTree, setFileTree] = useRecoilState(gFileTree);
    const setSelectedExtension = useSetRecoilState<string>(gSelectedExtension);
    // read when an install starts, without redrawing on every panel change
    const openPanel = useRecoilCallback(({ snapshot }) => () => snapshot.getLoadable(gSelectedExtension).getValue(), []);
    const [sProcessingList, setProcessingList] = useState<string[]>([]);
    const quickInstallQueueRef = useRef<Promise<void>>(Promise.resolve());
    const fileTreeRef = useRef(sFileTree);
    const { ask: askClone, prompt } = useClonePrompt();

    useEffect(() => {
        fileTreeRef.current = sFileTree;
    }, [sFileTree]);

    const install = async (aItem: REFERENCE_ITEM) => {
        const sRepo = quickInstallFolder(aItem);
        if (!sRepo.ok) {
            showTranslatedToast(Toast.error, t => t('reference-install.failed.message', { reason: urlFileNameError(sRepo, t, 'folder') }));
            return;
        }
        const sFolder = sRepo.name;
        if (sProcessingList.includes(sFolder)) return;
        setProcessingList((prev) => [...prev, sFolder]);
        const sPanelAtStart = openPanel();
        try {
            // shared clone check (unfiltered re-query, case-insensitive): an existing folder is asked about, a file blocks
            const sDecision = await resolveCloneTarget('/', sFolder, askClone);
            if (sDecision.status === 'cancel') return;
            if (sDecision.status === 'file' || sDecision.status === 'failed') {
                showTranslatedToast(Toast.error, t => t('reference-install.failed.message', { reason: localizeFileDecision(sDecision, t) }));
                return;
            }
            // r20 M1: cloned under the name derived from the URL, even after a case-insensitive match was confirmed
            const sTarget = sFolder;
            const sResult: any = await postFileList({ url: aItem?.address, command: 'clone' }, `/${sTarget}`, '');
            if (sResult && sResult?.success) {
                quickInstallQueueRef.current = quickInstallQueueRef.current.then(async () => {
                    const sDrillRes = await TreeFetchDrilling(fileTreeRef.current, `/${sTarget}`);
                    if (sDrillRes?.tree) {
                        setFileTree(sDrillRes.tree);
                        fileTreeRef.current = sDrillRes.tree;
                    }
                });
                await quickInstallQueueRef.current;
                setSelectedExtension((aPanel) => (aPanel === sPanelAtStart ? 'EXPLORER' : aPanel));
                showTranslatedToast(Toast.success, t => t('reference-install.creating.message', { name: sTarget }));
            } else {
                // the server answers a failed clone (no such repository, auth, network) with
                // success:false and its reason — say so instead of nothing (issue #1570 F-103)
                const failure = getFileMutationFailure(sResult) ?? { kind: 'fallback' };
                showTranslatedToast(Toast.error, t => t('reference-install.failed.message', {
                    reason: fileMutationMessage(failure, t, t('file-create.clone-failed.error')),
                }));
            }
        } catch (error) {
            showTranslatedToast(Toast.error, t => t('reference-install.failed.message', { reason: String(error) }));
        } finally {
            setProcessingList((prev) => prev.filter((item) => item !== sFolder));
        }
    };

    const isInstalling = (aItem: REFERENCE_ITEM) => {
        const sRepo = quickInstallFolder(aItem);
        return sRepo.ok && sProcessingList.includes(sRepo.name);
    };

    return { install, isInstalling, prompt };
};
