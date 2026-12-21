import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { Page, Toast } from '@/design-system/components';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { getLogin as getShellList } from '@/api/repository/login';
import { editableShells, gShellList, gShowShellList } from '@/recoil/recoil';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { useEffect, useState } from 'react';
import { addShell, copyShell, postShell, removeShell } from '@/api/repository/api';
import icons from '@/utils/icons';
import { ConfirmModal } from '../modal/ConfirmModal';
import { SHELL_ICON_LIST } from './constants';
import { inlineResponseError, resMessage, type InlineResponseError } from '@/utils/resMessage';

type ShellError = InlineResponseError | { kind: 'validation'; key: 'name-required' | 'command-required' };

interface ShellAttrType {
    [key: number]: any;
}
interface ShellItemType {
    attributes: ShellAttrType[];
    command: string;
    icon: string;
    id: string;
    label: string;
    theme: string;
    type: string;
}

export const ShellManage = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: ShellItemType }) => {
    const { t } = useTranslation();
    const setShellList = useSetRecoilState<any>(gShellList);
    const { owner, edited, write, close } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const getShowShellList = useRecoilValue<any>(gShowShellList);
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const [sPayload, setPayload] = useState<any>(pCode);
    const [sResMessage, setResMessage] = useState<ShellError>();
    const sIconList = SHELL_ICON_LIST;
    const sThemeList = ['default', 'white', 'dark', 'indigo', 'gray', 'galaxy'];
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);
    const sIsCreateMode = mode === 'create' || sPayload?.id == null;

    const errorText = (error: ShellError) => {
        if (error.kind === 'server') return error.message;
        if (error.kind === 'validation') return t(`shell-ui.${error.key}.label`);
        return t(sIsCreateMode ? 'shell-ui.create-error.label' : 'shell-ui.save-error.label');
    };

    const deleteShell = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        const sRes = await removeShell(sPayload.id);
        if (read.getSessionRevision() !== startSession) return;
        if (sRes.success) {
            const refreshed = await shellList(startSession);
            if (!current()) return;
            const remaining = refreshed ? editableShells(refreshed) : getShowShellList;
            const next = remaining.find((item: ShellItemType) => item.id !== sPayload.id);
            if (unchanged()) {
                if (next) owner.commitSave(board => ({ ...board, ...detailFields('SHELL', next) }));
                else close(false);
            }
            setResMessage(undefined);
            showTranslatedToast(Toast.success, t => t('shell-ui.delete-success.label', { name: sPayload.label }), { id: 'shell-delete' });
        } else if (current()) {
            // toast, not inline: the delete happens from a confirm modal, and on success this board
            // is torn down entirely — there is no reliable place left to render an inline error
            showTranslatedToast(Toast.error, t => resMessage(sRes, t('shell-ui.delete-error.label', { name: sPayload.label })), { id: 'shell-delete', testId: 'shell-delete-error-toast' });
        }
        if (current()) setIsDeleteModal(false);
    });
    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsDeleteModal(true);
    };
    /** edit shell */
    const editShell = (e: React.MouseEvent) => write(async ({ current }) => {
        e.stopPropagation();
        const startSession = read.getSessionRevision();
        const sResult = await postShell(sPayload);
        if (read.getSessionRevision() !== startSession) return;
        if (sResult.success) {
            // The server confirmed the submitted value. The draft may already be newer.
            if (current()) owner.commitSave(board => ({ ...board, name: 'SHELL: ' + sPayload.label, savedCode: sPayload }));
            await shellList(startSession);
            if (!current()) return;
            setResMessage(undefined);
            showTranslatedToast(Toast.success, t => t('shell-ui.save-success.label', { name: sPayload.label }), { id: 'shell-save' });
        } else if (current()) {
            // failure stays inline under the form — name/command are what have to change
            setResMessage(inlineResponseError(sResult));
        }
    });
    const shellList = async (session = owner.sessionRevision) => {
        const sResShellList: any = await getShellList();
        if (read.getSessionRevision() !== session) return;
        if (sResShellList.success) {
            const sTermTypeList = sResShellList.shells.filter(
                (aShell: any) => aShell.type === 'term',
            );
            setShellList(sTermTypeList);
            return sTermTypeList;
        } else {
            // keep the current list rather than blanking the side tree on a transport failure
            showTranslatedToast(Toast.error, t => resMessage(sResShellList, t('shell-ui.list-error.label')), { id: 'shell-list' });
            return undefined;
        }
    };
    /** handle payload */
    const handlePayload = (aKey: string, aEvent: React.FormEvent<HTMLInputElement>) => {
        const sTarget = aEvent.target as HTMLInputElement;
        const next = { ...sPayload, [aKey]: sTarget.value };
        edited();
        setPayload(next);
        owner.update(board => ({ ...board, code: next }));
    };
    /** create shell — `shell.add(name, command)` first; theme/icon are not part of shell.add, so a
     *  follow-up `shell.update` persists them when set. The create template preselects the first
     *  icon (SHELL_ICON_LIST[0]), so the update effectively always fires — keeping what the form
     *  shows consistent with what the server stores. */
    const createShell = () => write(async ({ current, unchanged }) => {
        // the server validates command (non-empty) and label length (≤16) but accepts an empty label
        if (!sPayload.label || sPayload.label.trim() === '') {
            setResMessage({ kind: 'validation', key: 'name-required' });
            return;
        }
        if (!sPayload.command || sPayload.command.trim() === '') {
            setResMessage({ kind: 'validation', key: 'command-required' });
            return;
        }
        // The icon/theme write belongs to the submitted shell, even if its form has gone away.
        const startSession = read.getSessionRevision();
        const sAddRes: any = await addShell(sPayload.label, sPayload.command);
        if (read.getSessionRevision() !== startSession) return;
        if (!sAddRes.success) {
            // failure stays inline next to the form fields
            if (current()) setResMessage(inlineResponseError(sAddRes));
            return;
        }
        const sNewId = String(sAddRes.data ?? '');
        let sTermList = await shellList(startSession);
        if (read.getSessionRevision() !== startSession) return;
        let sNewShell = sTermList?.find(
            (aShell: any) => String(aShell.id).toLowerCase() === sNewId.toLowerCase(),
        );
        const sStyleChanged =
            sPayload.icon !== '' || (sPayload.theme && sPayload.theme !== 'default');
        let sStyleFailed = false;
        if (sNewShell && sStyleChanged) {
            const sUpdateRes: any = await postShell({
                ...sNewShell,
                icon: sPayload.icon,
                theme: sPayload.theme,
            });
            if (read.getSessionRevision() !== startSession) return;
            if (sUpdateRes.success) {
                sTermList = await shellList(startSession);
                sNewShell =
                    sTermList?.find(
                        (aShell: any) => String(aShell.id).toLowerCase() === sNewId.toLowerCase(),
                    ) ?? sNewShell;
            } else {
                // keep going — the shell itself was created; the edit page opens with icon/theme
                // unset and the user can re-apply them with Save. Warning rather than error, and it
                // has to be said: silently dropping the icon looked like the form ignored the input.
                showTranslatedToast(Toast.warning, t => t('shell-ui.style-warning.label', { name: sPayload.label, reason: resMessage(sUpdateRes, t('shell-ui.style-error.label')) }), { id: 'shell-create' });
                sStyleFailed = true;
            }
        }
        const sTargetItem = sNewShell ?? {
            ...sPayload,
            id: sNewId,
            type: 'term',
            attributes: [{ removable: true }, { cloneable: true }, { editable: true }],
        };
        if (!current()) return;
        // Bind the new server id to the form, never to the tab. Keep later
        // edits as an unsaved draft on the newly created shell.
        const apply = unchanged();
        owner.commitSave(board => ({
            ...board, ...detailFields('SHELL', sTargetItem),
            code: apply ? sTargetItem : { ...sTargetItem, ...board.code, id: sTargetItem.id },
        }));
        setResMessage(undefined);
        // the style-failure warning above already reported the create; don't stack a second toast
        if (!sStyleFailed) showTranslatedToast(Toast.success, t => t('shell-ui.create-success.label', { name: sTargetItem.label }), { id: 'shell-create' });
    });
    /** Handle create shell */
    const handleCreateShell = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        const sTempTarget = pCode;
        const sCopyRes: any = await copyShell(sTempTarget.id);

        // NOTE: shellRpcEnvelope leaves top-level `reason` unset on error, so the failure message
        // below only exists under data.reason / statusText — resMessage covers both.
        if (read.getSessionRevision() !== startSession) return;
        if (sCopyRes.success) {
            const sTargetItem = {
                ...sCopyRes.data, id: String(sCopyRes.data.id).toUpperCase(),
                icon: sTempTarget.icon === 'console' ? 'console-network-outline' : sTempTarget.icon,
            };
            await shellList(startSession);
            if (!current()) return;
            if (unchanged()) owner.commitSave(board => ({ ...board, ...detailFields('SHELL', sTargetItem) }));
            showTranslatedToast(Toast.success, t => t('shell-ui.copy-success.label', { name: sTargetItem.label }), { id: 'shell-copy' });
            return;
        } else if (current()) {
            // was entirely silent: the copy button simply did nothing on failure
            showTranslatedToast(Toast.error, t => resMessage(sCopyRes, t('shell-ui.copy-error.label', { name: sTempTarget.label })), { id: 'shell-copy' });
        }
    });
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style security-key-sash-style-none`} />;
    };

    useEffect(() => {
        setPayload(pCode);
    }, [pCode]);

    return (
        <>
            {sPayload && (
                <Page data-testid="shell-form">
                    <SplitPane
                        sashRender={() => Resizer()}
                        split={'vertical'}
                        sizes={sGroupWidth}
                        onChange={setGroupWidth}
                    >
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <Page.DpRow>
                                        <Page.ContentTitle>{t('shell-ui.name.label')}</Page.ContentTitle>
                                        {sIsCreateMode && (
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        )}
                                    </Page.DpRow>
                                    <Page.ContentDesc>
                                        {t('shell-ui.name-help.label')}
                                    </Page.ContentDesc>
                                    <Page.ContentDesc>{t('shell-ui.reserved.label')}</Page.ContentDesc>
                                    <Page.Input
                                        pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                            handlePayload('label', event)
                                        }
                                        data-testid="shell-name" pValue={sPayload.label}
                                        pMaxLen={16}
                                        pAutoFocus
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.DpRow>
                                        <Page.ContentTitle>{t('shell-ui.command.label')}</Page.ContentTitle>
                                        {sIsCreateMode && (
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        )}
                                    </Page.DpRow>
                                    <Page.ContentDesc>
                                        {t('shell-ui.command-help.label')}
                                    </Page.ContentDesc>
                                    <Page.ContentDesc>
                                        cmd.exe · /bin/bash · psql postgres
                                    </Page.ContentDesc>
                                    <Page.Input
                                        pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                            handlePayload('command', event)
                                        }
                                        data-testid="shell-command" pValue={sPayload.command}
                                        pWidth={'400px'}
                                        pPlaceholder="/bin/bash"
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('shell-ui.theme.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{t('shell-ui.theme-help.label')}</Page.ContentDesc>
                                    <Page.Selector
                                        pList={sThemeList.map((theme) => {
                                            return { name: t(`shell-edit-theme.${theme}.label`), data: theme };
                                        })}
                                        pSelectedItem={sThemeList.includes(sPayload.theme || 'default') ? t(`shell-edit-theme.${sPayload.theme || 'default'}.label`) : sPayload.theme}
                                        pCallback={(eTarget: string) =>
                                            handlePayload('theme', {
                                                target: { value: eTarget },
                                            } as any)
                                        }
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('shell-ui.icon.label')}</Page.ContentTitle>
                                    <Page.DpRow>
                                        {sIconList.map((aItem: any, aIdx: number) => {
                                            return (
                                                <Page.IconBtn
                                                    key={aIdx}
                                                    pActive={sPayload.icon === aItem}
                                                    pCallback={() => {
                                                        handlePayload('icon', {
                                                            target: { value: aItem },
                                                        } as any);
                                                    }}
                                                >
                                                    {icons(aItem)}
                                                </Page.IconBtn>
                                            );
                                        })}
                                    </Page.DpRow>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <div>
                                        {sIsCreateMode ? (
                                            <>
                                                <Page.DpRow>
                                                    <Page.TextButton
                                                        data-testid="shell-create-submit" pText={t('shell-ui.create.label')}
                                                        pType="CREATE"
                                                        pCallback={createShell}
                                                    />
                                                </Page.DpRow>
                                                {sResMessage && (
                                                    <Page.TextResErr pText={errorText(sResMessage)} />
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                <Page.DpRowBetween>
                                                    <Page.DpRow>
                                                        <Page.TextButton
                                                            data-testid="shell-delete" pText={t('shell-ui.delete.label')}
                                                            pType="DELETE"
                                                            pCallback={handleDelete}
                                                        />
                                                        <Page.TextButton
                                                            pText={t('shell-ui.save.label')}
                                                            pType="CREATE"
                                                            pCallback={editShell}
                                                        />
                                                    </Page.DpRow>
                                                    <Page.TextButton
                                                        pText={t('shell-ui.copy.label')}
                                                        pType="COPY"
                                                        pCallback={handleCreateShell}
                                                        pWidth={'120px'}
                                                    />
                                                </Page.DpRowBetween>
                                                {sResMessage && (
                                                    <Page.TextResErr pText={errorText(sResMessage)} />
                                                )}
                                            </>
                                        )}
                                    </div>
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                        <Pane minSize={0}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('shell-ui.custom.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>
                                        {t('shell-ui.custom-help.label')}
                                    </Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('shell-ui.name.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>
                                        {t('shell-ui.name-long-help.label')}
                                    </Page.ContentDesc>
                                    <Page.ContentDesc>{t('shell-ui.reserved.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('shell-ui.command.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>
                                        {t('shell-ui.command-long-help.label')}
                                    </Page.ContentDesc>
                                    <Page.ContentDesc>
                                        cmd.exe · /bin/bash · psql postgres
                                    </Page.ContentDesc>
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                    </SplitPane>
                </Page>
            )}
            {sIsDeleteModal && (
                <ConfirmModal data-testid="shell-delete-dialog"
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteShell}
                    pContents={
                        <div className="body-content">{t('shell-ui.delete-question.label')}</div>
                    }
                />
            )}
        </>
    );
};
