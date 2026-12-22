import { useTranslation } from 'react-i18next';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { nameVerdictError } from '@/utils/fileNameMessages';
import { useRecoilState, useRecoilValue } from 'recoil';
import { gFileTree, gRecentDirectory } from '@/recoil/fileTree';
import { useState, useEffect, useRef } from 'react';
import { postFileList } from '@/api/repository/api';
import useDebounce from '@/hooks/useDebounce';
import { FileDshDfltVal, FileWrkDfltVal } from '@/utils/FileExtansion';
import { createEmptyTazDocument, encodeTaz } from '@/features/tabs/codecs/tazCodec';
import { isTypingPath, validatePath, type NameVerdict } from '@/utils/fileName';
import { TreeFetchDrilling } from '@/utils/UpdateTree';
import { extractionExtension } from '@/utils';
import { Alert, FileListHeader, Input, Modal, Page } from '@/design-system/components';
import { resolveOverwrite, type OverwriteDecision } from '@/utils/fileExistence';
import { useOverwritePrompt } from '@/components/modal/useOverwritePrompt';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import { fileMutationMessage, getFileMutationFailure, type FileMutationFailure } from '@/utils/fileMutationFailure';

type FileError =
    | { kind: 'name'; verdict: Extract<NameVerdict, { ok: false }> }
    | { kind: 'decision'; decision: Extract<OverwriteDecision, { reason: string }> }
    | FileMutationFailure;

export interface FileModalProps {
    setIsOpen: any;
}

export const FileModal = (props: FileModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen } = props;
    const sRecentDirectory = useRecoilValue(gRecentDirectory);
    const [sFilePath, setFilePath] = useState<string>('');
    const [sValResult, setValResut] = useState<boolean>(true);
    const [sFileTree, setFileTree] = useRecoilState(gFileTree);
    const sInputRef = useRef<HTMLInputElement>(null);
    const [sErrorMessage, setErrorMessage] = useState<FileError>();
    const captureOverwrite = useExternalOverwrite();
    const { ask: askOverwrite, prompt: sOverwritePrompt } = useOverwritePrompt();
    const [sIsSaving, setIsSaving] = useState<boolean>(false);

    const errorMessage = () => {
        if (!sErrorMessage) return t('file-create.check-path.message');
        switch (sErrorMessage.kind) {
            case 'name': return nameVerdictError(sErrorMessage.verdict, t);
            case 'decision': return localizeFileDecision(sErrorMessage.decision, t);
            default: return fileMutationMessage(sErrorMessage, t, t('file-create.failed.error'));
        }
    };

    const handleClose = () => {
        setIsOpen(false);
    };

    const handleSave = async () => {
        if (!sFilePath || sFilePath === '') return;
        // Re-validate synchronously: during the 200ms debounce sValResult is still the initial true.
        const sVerdict = validatePath(sFilePath, { kind: 'file' });
        if (!sVerdict.ok) {
            setErrorMessage({ kind: 'name', verdict: sVerdict });
            setValResut(false);
            return;
        }
        // extractionExtension is already lower-case: `X.DSH` gets the dashboard default like `x.dsh`
        const sExt = extractionExtension(sFilePath.split('/').at(-1) as string);
        let sPayload: any = undefined;

        if (sExt === 'wrk') sPayload = FileWrkDfltVal;
        if (sExt === 'taz') sPayload = JSON.parse(encodeTaz(createEmptyTazDocument()));
        if (sExt === 'dsh') sPayload = FileDshDfltVal;

        // Split into directory and file name to avoid backend routing/validation issues
        const lastSlashIdx = sFilePath.lastIndexOf('/');
        const sDirRaw = lastSlashIdx > 0 ? sFilePath.slice(0, lastSlashIdx) : '/';
        // Backend expects directory without leading slash (consistent with other callers)
        const sDir = sDirRaw === '/' ? '/' : sDirRaw.replace(/^\/+/, '');
        const sName = sFilePath.slice(lastSlashIdx + 1);
        const sDirPath = sDir === '/' ? '/' : `/${sDir}/`;
        if (sIsSaving) return;
        setIsSaving(true);
        try {
            // the shared check of every save/create dialog (r20 M2): unfiltered re-query, missing / non-folder parent,
            // case-insensitive name → overwrite ConfirmModal; problems shown in this modal
            const sDecision = await resolveOverwrite(sDirPath, sName, askOverwrite);
            if (sDecision.status === 'folder' || sDecision.status === 'failed') {
                setErrorMessage({ kind: 'decision', decision: sDecision });
                setValResut(false);
                return;
            }
            if (sDecision.status === 'cancel') return;
            const publish = captureOverwrite(sDirPath, sName, sDecision.status === 'confirmed');
            // r20 M1: written under the name the user typed (the server's file system decides the case)
            const sResult: any = await postFileList(sPayload, sDir, sName);
            const sFailure = getFileMutationFailure(sResult);
            if (sFailure) {
                // the server's reason instead of the generic "check name and path"
                setErrorMessage(sFailure);
                setValResut(false);
                return;
            }
            // r20 M3: a tab open on the overwritten file shows what was written (or is closed) — same helper as every dialog
            publish(sPayload);
            const sDrillRes = await TreeFetchDrilling(sFileTree, sDirPath + sName, true);
            setFileTree(JSON.parse(JSON.stringify(sDrillRes.tree)));
            handleClose();
        } finally {
            setIsSaving(false);
        }
    };

    const handlefileName = () => {
        const sVerdict = validatePath(sFilePath, { kind: 'file' });
        setErrorMessage(sVerdict.ok ? undefined : { kind: 'name', verdict: sVerdict });
        setValResut(sVerdict.ok);
    };

    const handleEnter = (e: any) => {
        if (!sValResult) return;
        if (e.code === 'Enter') {
            handleSave();
            e.stopPropagation();
        }
    };

    const pathHandler = (e: any) => {
        if (e.target.value === '') return setFilePath('/');
        if (!e.nativeEvent.data && sFilePath === '/') return;
        if (!isTypingPath(e.target.value)) return;

        setFilePath(e.target.value);
    };

    useDebounce([sFilePath], handlefileName);

    useEffect(() => {
        if (setIsOpen) {
            setFilePath(sRecentDirectory as string);
        }
    }, [setIsOpen]);

    useEffect(() => {
        if (sInputRef && sInputRef.current) {
            sInputRef.current.focus();
        }
    }, []);

    return (
        <Modal.Root isOpen={true} onClose={handleClose} size="md" style={{ height: 'auto' }} data-testid="file-new-dialog">
            <Modal.Header>
                <Modal.Title>{t('file-explorer.new-file.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Page>
                <Page.Divi spacing={'0'} />
                <FileListHeader columns={[sFilePath]} />
            </Page>
            <Modal.Body>
                <Input label={t('common.name.label')} data-testid="file-new-path-input" onChange={pathHandler} value={sFilePath} onKeyDown={handleEnter} />
                {sValResult ? null : (
                    <div data-testid="file-new-error">
                        <Alert variant="error" message={errorMessage()} />
                    </div>
                )}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm data-testid="file-new-confirm" onClick={handleSave} disabled={!sValResult} loading={false}>
                    {t('common.ok.label')}
                </Modal.Confirm>
                <Modal.Cancel data-testid="file-new-cancel" onClick={handleClose}>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
            {sOverwritePrompt}
        </Modal.Root>
    );
};
