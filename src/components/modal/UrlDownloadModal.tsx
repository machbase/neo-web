import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { useRecoilValue } from 'recoil';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import { gRecentDirectory } from '@/recoil/fileTree';
import { Close } from '@/assets/icons/Icon';
import { TextButton } from '../buttons/TextButton';
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from './Modal';
import './UrlDownloadModal.scss';
import { postFileList } from '@/api/repository/api';
import { getFileNameAndExtension } from '@/utils/fileNameUtils';
import { urlFileNameError } from '@/utils/fileNameMessages';
import { nameFromUrl, type NameFromUrl } from '@/utils/fileName';
import { SERVER_SUPPORTED_EXTENSIONS, URL_BINARY_EXTENSIONS, URL_JSON_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';
import { resolveOverwrite, type OverwriteDecision } from '@/utils/fileExistence';
import { toDirPath } from '@/utils/filePath';
import { useOverwritePrompt } from '@/components/modal/useOverwritePrompt';
import { fileMutationMessage, getFileMutationFailure, type FileMutationFailure } from '@/utils/fileMutationFailure';

// How a downloaded body is read, by extension (r18): JSON documents as before, raster images as bytes, everything
// else (sql, md, markdown, py, sh, html, htm, css, js, mjs, svg, ...) as text.
export const readDownloadBody = async (aRes: { json: () => Promise<any>; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }, aExtension: string) => {
    const sExt = aExtension.toLowerCase();
    if (URL_JSON_EXTENSIONS.some(ext => ext === sExt)) return aRes.json();
    if (URL_BINARY_EXTENSIONS.some(ext => ext === sExt)) return aRes.arrayBuffer();
    return aRes.text();
};

type DownloadError =
    | { kind: 'name'; value: Extract<NameFromUrl, { ok: false }> }
    | { kind: 'decision'; value: Extract<OverwriteDecision, { reason: string }> }
    | { kind: 'network'; name: string; reason: string }
    | { kind: 'http'; name: string; status: number }
    | FileMutationFailure;

export interface FolderModalProps {
    setIsOpen: any;
    pCallback: () => void;
}

export const UrlDownloadModal = (props: FolderModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen, pCallback } = props;
    const [sDownloadUrl, setDownloadUrl] = useState<string>('');
    const sRecentDirectory = useRecoilValue(gRecentDirectory);
    const [sFolderPath, setFolderPath] = useState<string>('');
    const [sIsLoad, setIsLoad] = useState<boolean>(false);
    const sInputRef = useRef<HTMLInputElement>(null);
    const [sNameError, setNameError] = useState<DownloadError | undefined>(undefined);
    const { ask: askOverwrite, prompt: sOverwritePrompt } = useOverwritePrompt();
    const captureOverwrite = useExternalOverwrite();
    // const [sValResult, setValResut] = useState<boolean>(true);

    const handleClose = () => {
        setIsOpen(false);
    };

    const handleSave = async () => {
        if (!sFolderPath) return;
        if (!sDownloadUrl) return;
        // one URL->name function: decoded once (the files API builder encodes it again exactly once),
        // name rule incl. supported extension checked inside
        // r17: the extensions the server stores as files (not the editor FileType) — x.py / img.PNG are downloadable,
        // x.pdf (the server would make a folder of it) is not
        const sFile = nameFromUrl(sDownloadUrl, { kind: 'file', extensions: SERVER_SUPPORTED_EXTENSIONS });
        if (!sFile.ok) {
            setNameError({ kind: 'name', value: sFile });
            return;
        }
        const { extension } = getFileNameAndExtension(sFile.name);
        setNameError(undefined);
        setIsLoad(() => true);
        // shared check (same as every save/create dialog): unfiltered re-query, case-insensitive name, ConfirmModal
        const sDecision = await resolveOverwrite(sRecentDirectory as string, sFile.name, askOverwrite);
        if (sDecision.status === 'folder' || sDecision.status === 'failed') {
            setNameError({ kind: 'decision', value: sDecision });
            setIsLoad(() => false);
            return;
        }
        if (sDecision.status === 'cancel') {
            setIsLoad(() => false);
            return;
        }
        const publish = captureOverwrite(toDirPath(sRecentDirectory as string), sFile.name, sDecision.status === 'confirmed');
        let sDownloadRes: Response;
        let sPayload: any = undefined;
        try {
            sDownloadRes = await fetch(sDownloadUrl);
            // body kind by extension (readDownloadBody). The old `default: json()` threw on .py/.sh/.htm/.mjs/.html/
            // .css/.js and on images, and the loading state never ended.
            if (sDownloadRes.status === 200) sPayload = await readDownloadBody(sDownloadRes, extension);
        } catch (aErr: any) {
            setNameError({ kind: 'network', name: sFile.name, reason: aErr?.message ?? '' });
            setIsLoad(() => false);
            return;
        }

        if (sDownloadRes.status !== 200) {
            // r18: a failed download used to end silently (no error, nothing saved)
            setNameError({ kind: 'http', name: sFile.name, status: sDownloadRes.status });
            setIsLoad(() => false);
            return;
        }
        // r20 M1: written under the URL's name; the server's file system decides about a case-only difference
        const sResult: any = await postFileList(sPayload, sRecentDirectory, sFile.name);
        // an image URL makes the interceptor ask for responseType 'arraybuffer' (POST too), so a successful image
        // upload answers with an ArrayBuffer, not {success:true} — judge with the shared helper
        const sFailure = getFileMutationFailure(sResult);
        setIsLoad(() => false);
        if (sFailure) {
            setNameError(sFailure);
            return;
        }
        // r20 M3: a tab open on the overwritten file shows the downloaded text, or is closed for binary content
        publish(sPayload);
        pCallback();
        handleClose();
    };

    const pathHandler = (e: any) => {
        setNameError(undefined);
        setDownloadUrl(e.target.value);
    };

    useEffect(() => {
        if (sInputRef && sInputRef.current) {
            sInputRef.current.focus();
        }
    }, []);

    useEffect(() => {
        if (setIsOpen) {
            setFolderPath(sRecentDirectory as string);
        }
    }, [setIsOpen]);

    const displayError = !sNameError ? undefined
        : sNameError.kind === 'name' ? `* ${urlFileNameError(sNameError.value, t)}`
        : sNameError.kind === 'decision' ? `* ${localizeFileDecision(sNameError.value, t)}`
        : sNameError.kind === 'network' ? t('url-download.network-error.error', { name: sNameError.name, reason: sNameError.reason }).trim()
        : sNameError.kind === 'http' ? t('url-download.http-error.error', { name: sNameError.name, status: sNameError.status })
        : `* ${fileMutationMessage(sNameError, t, t('url-download.save-error.error'))}`;

    return (
        <div className="urldownloadModal">
            <Modal pIsDarkMode onOutSideClose={handleClose}>
                <Modal.Header>
                    <div className="title">
                        <div className="title-content">
                            <span>{t('url-download.header.title')}</span>
                        </div>
                        <Close onClick={handleClose} />
                    </div>
                </Modal.Header>
                <Modal.Body>
                    <div className={`url-download-body`}>
                        <div className={`url-download-body-header`}>{sFolderPath}</div>
                        <div className={`url-download-body-content`}>
                            <div className={`url-download-body-content-name`}>
                                <div className={`url-download-body-content-name-wrap`}>
                                    <span>{t('url-download.url.label')}</span>
                                </div>
                                <div className={`input-wrapper input-wrapper-dark`}>
                                    <input ref={sInputRef} onChange={pathHandler} value={sDownloadUrl} />
                                </div>
                                {displayError ? <div data-testid="url-download-error">{displayError}</div> : null}
                                {/* {sValResult ? null : (
                                    <div className={`folder-${pIsDarkMode ? 'dark-' : ''}val-result-false`}> {`* Please check ${pIsGit ? 'url,' : ''} name and path.`}</div>
                                )} */}
                            </div>
                        </div>
                    </div>
                </Modal.Body>
                <Modal.Footer>
                    <div className="button-group">
                        <TextButton pText={t('url-download.ok.label')} pBackgroundColor="var(--neo-button-primary-bg, #005fb8)" pFontColor="var(--neo-text-on-accent, #ffffff)" pIsDisabled={!sDownloadUrl || sIsLoad} onClick={handleSave} />
                        <div style={{ width: '10px' }}></div>
                        <TextButton pText={t('url-download.cancel.label')} pBackgroundColor="var(--neo-neutral-main, #6f7173)" pIsDisabled={sIsLoad} onClick={handleClose} />
                    </div>
                </Modal.Footer>
            </Modal>
            {/* outside the legacy Modal: its overlay onClick would see the portaled ConfirmModal click as an outside click */}
            {sOverwritePrompt}
        </div>
    );
};
