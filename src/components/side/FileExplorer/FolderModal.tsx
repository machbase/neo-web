import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { useTranslation } from 'react-i18next';
import { useRecoilState, useRecoilValue } from 'recoil';
import { gFileTree, gRecentDirectory } from '@/recoil/fileTree';
import { BsGit } from '@/assets/icons/Icon';
import { useState, useEffect, useRef } from 'react';
import { postFileList } from '@/api/repository/api';
import useDebounce from '@/hooks/useDebounce';
import { isTypingPath, nameFromUrl, validatePath, type NameFromUrl, type NameVerdict } from '@/utils/fileName';
import { nameVerdictError, urlFileNameError } from '@/utils/fileNameMessages';
import { resolveCloneTarget, resolveNewFolder, type CloneDecision, type NewFolderDecision } from '@/utils/fileExistence';
import { useClonePrompt } from '@/components/modal/useOverwritePrompt';
import { fileMutationMessage, getFileMutationFailure, type FileMutationFailure } from '@/utils/fileMutationFailure';
import { TreeFetchDrilling } from '@/utils/UpdateTree';
import { Alert, FileListHeader, Input, Modal, Page } from '@/design-system/components';

export interface FolderModalProps {
    setIsOpen: any;
    pIsGit: boolean;
}

type FolderError =
    | { kind: 'name'; verdict: Extract<NameVerdict, { ok: false }> }
    | { kind: 'url'; verdict: Extract<NameFromUrl, { ok: false }> }
    | { kind: 'decision'; decision: Extract<CloneDecision | NewFolderDecision, { reason: string }> }
    | FileMutationFailure;

export const FolderModal = (props: FolderModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen, pIsGit } = props;
    const [sGitUrl, setGitUrl] = useState<string>('');
    const [sIsLoad, setIsLoad] = useState<boolean>(false);
    const sRecentDirectory = useRecoilValue(gRecentDirectory);
    const [sFolderPath, setFolderPath] = useState<string>(sRecentDirectory ?? '/');
    const sGitUrlRef: any = useRef(null);
    const sInputRef = useRef<HTMLInputElement>(null);
    const [sValResult, setValResut] = useState<boolean>(true);
    const [sErrorMessage, setErrorMessage] = useState<FolderError | undefined>(undefined);
    const [sFileTree, setFileTree] = useRecoilState(gFileTree);
    const { ask: askClone, prompt: sClonePrompt } = useClonePrompt();

    const errorMessage = () => {
        if (!sErrorMessage) return t(pIsGit ? 'file-create.check-url-path.label' : 'file-create.check-folder-path.label');
        switch (sErrorMessage.kind) {
            case 'name': return nameVerdictError(sErrorMessage.verdict, t);
            case 'url': return `* ${urlFileNameError(sErrorMessage.verdict, t, 'folder')}`;
            case 'decision': return localizeFileDecision(sErrorMessage.decision, t);
            default: return fileMutationMessage(sErrorMessage, t, t(pIsGit ? 'file-create.clone-failed.error' : 'file-create.folder-failed.error'));
        }
    };

    const handleClose = () => {
        setIsOpen(false);
    };

    const handleSave = async () => {
        if (sIsLoad) return;
        if (!sFolderPath) return;
        let sPayload: any = {};
        const sVerdict = validatePath(sFolderPath, { kind: 'folder' });
        if (!sVerdict.ok) {
            setErrorMessage({ kind: 'name', verdict: sVerdict });
            setValResut(false);
            return;
        }
        const sSegments = sFolderPath.split('/').filter((aSeg) => aSeg !== '');
        const sTargetName = sSegments[sSegments.length - 1];
        const sParentDir = '/' + sSegments.slice(0, -1).join('/') + (sSegments.length > 1 ? '/' : '');
        // r20: POSTed under the typed path; the server's file system decides about a case-only difference
        const sTargetPath = sFolderPath;
        setIsLoad(true);
        if (pIsGit) {
            // the shared clone check of every clone entry point (r20 M2): a same-name folder (case-insensitive) asks
            // the clone-replaces question, a same-name file / failed lookup is shown here. A missing parent is fine:
            // the clone POST creates it (measured).
            const sDecision = await resolveCloneTarget(sParentDir, sTargetName, askClone);
            if (sDecision.status === 'file' || sDecision.status === 'failed') {
                setErrorMessage({ kind: 'decision', decision: sDecision });
                setValResut(false);
                setIsLoad(false);
                return;
            }
            if (sDecision.status === 'cancel') {
                setIsLoad(false);
                return;
            }
            sPayload = sGitUrl ? { url: sGitUrl, command: 'clone' } : undefined;
        } else {
            // plain New folder (r20): blocked only on the EXACT same name; a case-only difference goes to the server,
            // whose refusal (macOS/Windows 500 `mkdir ...: file exists`) is shown below. Missing parent → error (mkdir
            // does not create intermediate folders, measured).
            const sDecision = await resolveNewFolder(sParentDir, sTargetName);
            if (sDecision.status !== 'none') {
                setErrorMessage({ kind: 'decision', decision: sDecision });
                setValResut(false);
                setIsLoad(false);
                return;
            }
            sPayload = undefined;
        }
        const sResult: any = await postFileList(sPayload, sTargetPath, '');
        if (sResult && sResult.success) {
            setValResut(true);
            const sDrillRes = await TreeFetchDrilling(sFileTree, sTargetPath);
            setFileTree(JSON.parse(JSON.stringify(sDrillRes.tree)));
            setValResut(true);
            handleClose();
        } else {
            // the server's reason (a failed clone, mkdir refused ...) instead of the generic "check name and path"
            const failure = getFileMutationFailure(sResult);
            setErrorMessage(failure ?? undefined);
            setValResut(false);
        }
        setIsLoad(false);
    };

    const handleFoldername = () => {
        if (!sGitUrl) return;
        // one URL→name function (also used by Reference quick install): decode once, '.git' stripped, validated
        const sRepo = nameFromUrl(sGitUrl, { kind: 'repo' });
        if (!sRepo.ok) {
            // '%2F' decodes to '/', '%23' to '#': never turn them into a nested or truncated path
            setFolderPath('/');
            setErrorMessage({ kind: 'url', verdict: sRepo });
            setValResut(false);
            return;
        }
        setErrorMessage(undefined);
        setValResut(true);
        setFolderPath('/' + sRepo.name);
    };

    const pathHandler = (e: any) => {
        if (e.target.value === '') return setFolderPath('/');
        if (!e.nativeEvent.data && sFolderPath === '/') return;
        if (!isTypingPath(e.target.value)) return;
        setErrorMessage(undefined);
        setValResut(true);
        setFolderPath(e.target.value);
    };

    const handleEnter = (e: any) => {
        if (!sFolderPath) return;
        if (e.code === 'Enter') {
            handleSave();
            e.stopPropagation();
        }
    };

    useEffect(() => {
        if (pIsGit) {
            if (sGitUrlRef && sGitUrlRef.current) {
                sGitUrlRef.current.focus();
            }
        } else {
            if (sInputRef && sInputRef.current) {
                sInputRef.current.focus();
            }
        }
    }, []);

    const isFormDisabled = (): boolean => {
        if (pIsGit && !sGitUrl) return true;
        if (!sFolderPath) return true;
        if (sFolderPath === '/') return true;
        return false;
    };

    useDebounce([sGitUrl], handleFoldername);

    return (
        <Modal.Root isOpen={true} onClose={handleClose} size="md" style={{ height: 'auto' }} data-testid="folder-new-dialog">
            <Modal.Header>
                <Modal.Title>{t(pIsGit ? 'file-explorer.git-clone.title' : 'file-explorer.new-folder.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Page>
                <Page.Divi spacing={'0'} />
                <FileListHeader columns={[sFolderPath]} />
            </Page>
            <Modal.Body>
                {pIsGit ? (
                    <Input
                        label={
                            <div style={{ display: 'flex', flexDirection: 'row', gap: '4px' }}>
                                <BsGit size={16} />
                                {t('file-explorer.url.label')}
                            </div>
                        }
                        ref={sGitUrlRef}
                        data-testid="folder-new-git-url-input"
                        onChange={(e: any) => setGitUrl(e.target.value)}
                        value={sGitUrl}
                    />
                ) : null}
                <Input label={t('common.name.label')} data-testid="folder-new-path-input" onChange={pathHandler} value={sFolderPath} onKeyDown={handleEnter} />
                {sValResult ? null : (
                    <div data-testid="folder-new-error">
                        <Alert variant="error" message={errorMessage()} />
                    </div>
                )}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm data-testid="folder-new-confirm" onClick={handleSave} disabled={isFormDisabled()} loading={sIsLoad}>
                    {t('common.ok.label')}
                </Modal.Confirm>
                <Modal.Cancel onClick={handleClose}>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
            {sClonePrompt}
        </Modal.Root>
    );
};
