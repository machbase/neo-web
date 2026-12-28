import { useTranslation } from 'react-i18next';
import { useState, Dispatch, SetStateAction } from 'react';
import type { EditableTextKind } from '@/features/tabs/core/fileCapabilities';
import { useFileEditor } from '@/components/monaco/useFileEditor';
import { MonacoEditor } from '@/components/monaco/MonacoEditor';
import { Save, SaveAs, BiSolidEdit, Play, MdLink } from '@/assets/icons/Icon';
import { Markdown } from '@/components/worksheet/Markdown';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { Button, Page, ErrorBoundary } from '@/design-system/components';
import { useShareAvailability } from '@/hooks/useShareAvailability';

type EditorLangType = 'json' | 'go' | 'typescript' | 'markdown' | 'css' | 'html' | 'javascript' | 'jsh';

export const textEditorLanguages = {
    json: 'json', csv: 'go', md: 'markdown', txt: 'go', html: 'html', css: 'css', js: 'jsh',
} as const satisfies Record<Exclude<EditableTextKind, 'sql' | 'tql'>, EditorLangType>;

export interface TextExtensionProps {
    ownerTabId?: string;
    pIsActiveTab: boolean;
    pLang: EditorLangType;
    pCode: string | object;
    pHandleSaveModalOpen: () => void;
    setIsOpenModal: Dispatch<SetStateAction<boolean>>;
}

export const TextExtension = (props: TextExtensionProps) => {
    const { t } = useTranslation();
    const { pIsActiveTab, pLang, pCode, pHandleSaveModalOpen, setIsOpenModal } = props;
    const sText = typeof pCode === 'object' ? JSON.stringify(pCode, null, 4) : pCode;
    const { owner, markdownProps, packagePage, handleChangeText, handleCopyLink, handleWindowOpen } = useFileEditor(props.ownerTabId, pIsActiveTab);
    // The copied /db/tql link answers 401 on a server with HTTP token auth on (#1576): no Copy link there.
    const sShareAvailable = useShareAvailability();
    const [sIsPreview, setIsPreView] = useState<boolean>(pLang === 'markdown' ? true : false);

    // A package page opens from /web/apps/...; any other file runs from /db/tql/<path>, which a server with
    // HTTP token auth on answers with 401 (#1576), so Run is off there and says why.
    const sRunUnavailable = pLang === 'html' && sShareAvailable === false && !packagePage;

    return (
        <Page>
            <Page.Header>
                <div>
                    {pLang === 'html' && (
                        <Button
                            size="icon"
                            variant="ghost"
                            isToolTip
                            toolTipContent={sRunUnavailable ? t('text-editor.run-unavailable.error') : t('worksheet-page.run-code.label')}
                            aria-label={t('worksheet-page.run-code.label')}
                            disabled={sRunUnavailable}
                            icon={<Play size={16} />}
                            onClick={handleWindowOpen}
                            data-testid="html-run"
                        />
                    )}
                </div>
                <Button.Group>
                    {pLang === 'markdown' ? (
                        <Button
                            size="icon"
                            variant="ghost"
                            active={!sIsPreview}
                            isToolTip
                            toolTipContent={t('text-editor.edit.label')}
                            icon={<BiSolidEdit size={16} />}
                            onClick={() => setIsPreView(!sIsPreview)}
                        />
                    ) : null}
                    <DocumentVersion tabId={owner.ownerTabId} />
                    <Button size="icon" variant="ghost" isToolTip toolTipContent={t('taz-board.save.label')} icon={<Save size={16} />} onClick={pHandleSaveModalOpen} />
                    <Button size="icon" variant="ghost" isToolTip toolTipContent={t('taz-board.save-as.label')} icon={<SaveAs size={16} />} onClick={() => setIsOpenModal(true)} />
                    {pLang === 'html' && sShareAvailable ? <Button size="icon" variant="ghost" isToolTip toolTipContent={t('text-editor.copy-link.label')} onClick={handleCopyLink} icon={<MdLink size={16} />} data-testid="html-copy-link" /> : null}
                </Button.Group>
            </Page.Header>
            <Page.Body>
                {!sIsPreview ? (
                    <MonacoEditor owner={owner} pIsActiveTab={pIsActiveTab} pText={sText} pLang={pLang} onSelectLine={() => null} onChange={handleChangeText} onRunCode={() => null} />
                ) : null}
                {pLang === 'markdown' && sIsPreview ? (
                    // A preview that cannot be shown keeps the header, so the editor is one click away.
                    <ErrorBoundary name="tab-result:md-preview" variant="region" resetKeys={[sText]}>
                        <Markdown {...markdownProps} pIdx={1} pContents={sText} pType="mrk" />
                    </ErrorBoundary>
                ) : null}
            </Page.Body>
        </Page>
    );
};
