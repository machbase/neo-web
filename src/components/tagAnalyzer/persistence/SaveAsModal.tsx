import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import {
    ArrowLeft,
    ArrowRight,
    Home,
    Play,
    SaveAs,
    TreeFolder,
} from '@/assets/icons/Icon';
import {
    Alert,
    Button,
    FileListHeader,
    Input,
    Modal,
    Toast,
} from '@/design-system/components';
import {
    elapsedSize,
    elapsedTime,
    extractionExtension,
} from '@/utils';
import { validateName } from '@/utils/fileName';
import type {OverwriteDecision} from '@/utils/fileExistence';
import {resolveTrackedOverwrite} from '@/utils/fileTargetInspection';
import { useOverwritePrompt } from '@/components/modal/useOverwritePrompt';
import icons from '@/utils/icons';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import type { BoardInfo } from '../board/boardModel';
import { tazFileApi, type FileListItem } from './tazFileApi';
import { Inline, Stack, Text } from '../ui/Presentation';
import controls from '../ui/Controls.module.scss';
import './SaveAsModal.scss';

export function SaveAsModal({
    initialDirectoryPath,
    initialFileName,
    onClose,
    onSaveAs,
    getSaveBoards,
}: {
    initialDirectoryPath: string;
    initialFileName: string;
    onClose: () => void;
    onSaveAs: (directoryPath: string, fileName: string, overwritten?: boolean, before?: ReadonlyMap<string, BoardInfo>, prepare?: (canWrite: () => boolean) => Promise<OverwriteDecision>, canWrite?: () => boolean) => Promise<boolean>;
    getSaveBoards?: () => BoardInfo[];
}) {
    const { t } = useTranslation();
    // A move of the original file must not silently retarget an open dialog.
    // Browsing and editing the destination leave this source link alone.
    const source = useRef({ path: initialDirectoryPath, name: initialFileName }).current;
    const sourceChanged = source.path !== initialDirectoryPath || source.name !== initialFileName;
    const sInitialDirectory = useRef(
        normalizeDirectoryPath(source.path || '/')
            .split('/')
            .filter(Boolean),
    ).current;
    const [sSelectedDir, setSelectedDir] = useState(sInitialDirectory);
    const [sForwardDirStack, setForwardDirStack] = useState<string[]>([]);
    const [sSelectedFileName, setSelectedFileName] = useState('');
    const [sFileList, setFileList] = useState<FileListItem[]>();
    const [sSaveFileName, setSaveFileName] = useState(() =>
        resolveInitialFileName(source.name),
    );
    const [sIsDirectoryLoading, setIsDirectoryLoading] = useState(true);
    const [sIsSaving, setIsSaving] = useState(false);
    const sDirectoryRequestIdRef = useRef(0);
    const sOpen = useRef(true);
    const handleClose = useCallback(() => {
        if (!sOpen.current) return;
        sOpen.current = false;
        onClose();
    }, [onClose]);
    const { ask: askOverwrite, prompt: sOverwritePrompt } = useOverwritePrompt();
    const [sSaveError, setSaveError] = useState<Extract<OverwriteDecision, { reason: string }> | undefined>(undefined);

    const openDirectory = useCallback(async (
        directorySegments: string[],
        forwardDirStack: string[],
        closeOnError = false,
    ): Promise<void> => {
        const sRequestId = ++sDirectoryRequestIdRef.current;
        const canRead = () => sOpen.current && sDirectoryRequestIdRef.current === sRequestId;
        setIsDirectoryLoading(true);

        try {
            const sNextFileList = await tazFileApi.fetchTazFileList(directorySegments, canRead);
            if (!canRead()) return;

            setSelectedDir(directorySegments);
            setSelectedFileName('');
            setForwardDirStack(forwardDirStack);
            setFileList(sNextFileList);
            setIsDirectoryLoading(false);
        } catch {
            if (!canRead()) return;
            setIsDirectoryLoading(false);
            showTranslatedToast(Toast.error, t => t('taz-save.open-error.error'));
            if (closeOnError) handleClose();
        }
    }, [handleClose]);

    useEffect(() => {
        sOpen.current = true;
        void openDirectory(sInitialDirectory, [], true);
        return () => {
            sOpen.current = false;
            sDirectoryRequestIdRef.current += 1;
        };
    }, [openDirectory, sInitialDirectory]);

    function handleBackPath() {
        if (sSelectedDir.length === 0) return;
        const sRemovedSegment = sSelectedDir[sSelectedDir.length - 1];
        void openDirectory(
            sSelectedDir.slice(0, -1),
            sRemovedSegment
                ? [...sForwardDirStack, sRemovedSegment]
                : sForwardDirStack,
        );
    }

    function handleForwardPath() {
        const sNextDirectoryName = sForwardDirStack[sForwardDirStack.length - 1];
        if (!sNextDirectoryName) {
            return;
        }

        void openDirectory(
            [...sSelectedDir, sNextDirectoryName],
            sForwardDirStack.slice(0, -1),
        );
    }

    function handleSelectFile(
        event: MouseEvent<HTMLElement>,
        fileItem: FileListItem,
    ) {
        setSelectedFileName(fileItem.name);

        if (fileItem.type !== 'dir') {
            setSaveFileName(fileItem.name);
        }

        if (event.detail === 2 && fileItem.type === 'dir') {
            void openDirectory([...sSelectedDir, fileItem.name], []);
        }
    }

    async function handleSave() {
        if (
            !sOpen.current ||
            sourceChanged ||
            sIsSaving ||
            sIsDirectoryLoading ||
            !sFileList ||
            !isValidTazFileName(sSaveFileName)
        ) {
            return;
        }

        const sDirectoryPath = buildDirectoryPath(sSelectedDir);
        const before = getSaveBoards ? new Map(getSaveBoards().map(board => [board.id, board])) : undefined;

        // Busy BEFORE the re-query: a second click while the lookup/confirm is pending must not start a second save.
        setIsSaving(true);
        try {
            setSaveError(undefined);
            const canSave = () => sOpen.current;
            // The common file queue calls this when the write's turn arrives.
            const prepare = async (canWrite: () => boolean): Promise<OverwriteDecision> => {
                const canPrepare = () => canSave() && canWrite();
                if (!canPrepare()) return {status: 'cancel'};
                const decision = await resolveTrackedOverwrite(sDirectoryPath, sSaveFileName, name =>
                    canPrepare() ? askOverwrite(name) : Promise.resolve(false), canPrepare);
                if (!canPrepare()) return {status: 'cancel'};
                if (decision.status === 'folder' || decision.status === 'failed') setSaveError(decision);
                return decision;
            };
            const sDidSave = await onSaveAs(sDirectoryPath, sSaveFileName, false, before, prepare, canSave);

            if (!sDidSave || !sOpen.current) {
                return;
            }

            handleClose();
        } finally {
            setIsSaving(false);
        }
    }

    if (sFileList === undefined) return null;

    return (
        <Modal.Root
            isOpen
            onClose={handleClose}
            size="md"
            data-testid="tag-analyzer-save-as-dialog"
        >
            <Modal.Header>
                <Modal.Title>
                    <SaveAs />
                    <span data-testid="tag-analyzer-save-as-title">
                        {t('taz-save.header.title')}
                    </span>
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Inline className="taz-save-as-modal__nav">
                <Button
                    data-testid="tag-analyzer-save-as-back-button"
                    size="sm"
                    variant="ghost"
                    active={sSelectedDir.length > 0}
                    isToolTip
                    toolTipContent={t('file-picker.back.label')}
                    aria-label={t('file-picker.back.label')}
                    icon={<ArrowLeft size={16} />}
                    onClick={handleBackPath}
                />
                <Button
                    data-testid="tag-analyzer-save-as-forward-button"
                    size="sm"
                    variant="ghost"
                    active={sForwardDirStack.length > 0}
                    isToolTip
                    toolTipContent={t('file-picker.forward.label')}
                    aria-label={t('file-picker.forward.label')}
                    icon={<ArrowRight size={16} />}
                    onClick={handleForwardPath}
                />
                <Input
                    data-testid="tag-analyzer-save-as-directory-path"
                    leftIcon={
                        <>
                            <Home size={14} />
                            <Play size={14} />
                        </>
                    }
                    fullWidth
                    value={sSelectedDir.join(' / ')}
                    readOnly
                />
            </Inline>
            <FileListHeader />
            <Modal.Body style={{ padding: 0 }}>
                <Stack gap={0} className="taz-save-as-modal__file-list">
                    {sFileList.map((fileItem) => (
                        <Inline
                            key={fileItem.name}
                            data-testid={`tag-analyzer-save-as-item-${encodeURIComponent(fileItem.name)}`}
                            className={`${controls.control} ${controls.selectable}`}
                            data-selected={sSelectedFileName === fileItem.name}
                            onClick={(event) => handleSelectFile(event, fileItem)}
                        >
                            <Inline className="taz-save-as-modal__column">
                                <Button
                                    forceOpacity
                                    disabled
                                    size="sm"
                                    variant="none"
                                    icon={fileItem.type === 'dir'
                                        ? fileItem.gitClone
                                            ? icons('gitClosedDirectory')
                                            : <TreeFolder />
                                        : icons(fileItem.type.replace('.', ''))}
                                />
                                <Text truncate>{fileItem.name}</Text>
                            </Inline>
                            <Text truncate tone="secondary" className="taz-save-as-modal__column">
                                {elapsedTime(fileItem.lastModifiedUnixMillis, t)}
                            </Text>
                            <Text truncate tone="secondary" className="taz-save-as-modal__column">
                                {elapsedSize(fileItem.size)}
                            </Text>
                        </Inline>
                    ))}
                </Stack>
            </Modal.Body>
            {sSaveError ? (
                <div data-testid="tag-analyzer-save-as-error">
                    <Alert variant="error" message={localizeFileDecision(sSaveError, t)} />
                </div>
            ) : null}
            <Modal.Footer style={{ justifyContent: 'space-between' }}>
                <Inline className="taz-save-as-modal__column">
                    <Input
                        data-testid="tag-analyzer-save-as-file-name-input"
                        label={t('taz-save.filename.label')}
                        labelPosition="left"
                        value={sSaveFileName}
                        onChange={(event) => setSaveFileName(event.target.value)}
                    />
                </Inline>
                <Button.Group>
                    <Modal.Cancel data-testid="tag-analyzer-save-as-cancel-button">
                        {t('taz-save.cancel.label')}
                    </Modal.Cancel>
                    <Modal.Confirm
                        data-testid="tag-analyzer-save-as-submit-button"
                        disabled={
                            sourceChanged ||
                            sIsDirectoryLoading ||
                            !isValidTazFileName(sSaveFileName) ||
                            sIsSaving
                        }
                        onClick={() => void handleSave()}
                    >
                        {t('taz-save.save.label')}
                    </Modal.Confirm>
                </Button.Group>
            </Modal.Footer>
            {sOverwritePrompt}
        </Modal.Root>
    );
}

// -------------------- Local --------------------

function buildDirectoryPath(directorySegments: string[]): string {
    return directorySegments.length === 0
        ? '/'
        : `/${directorySegments.join('/')}/`;
}

function isValidTazFileName(fileName: string): boolean {
    return validateName(fileName, { kind: 'file', type: 'taz' }).ok;
}

function normalizeDirectoryPath(directoryPath: string): string {
    const sTrimmedPath = directoryPath.trim();
    if (sTrimmedPath === '') return '/';

    const sLeadingSlashPath = sTrimmedPath.startsWith('/')
        ? sTrimmedPath
        : `/${sTrimmedPath}`;

    return sLeadingSlashPath.endsWith('/')
        ? sLeadingSlashPath
        : `${sLeadingSlashPath}/`;
}

function resolveInitialFileName(initialFileName: string): string {
    if (initialFileName === '') return 'new.taz';

    return extractionExtension(initialFileName) === 'taz'
        ? initialFileName
        : `${initialFileName}.taz`;
}
