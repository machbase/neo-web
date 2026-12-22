import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { Button, Page, CommonTable, Toast } from '@/design-system/components';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmModal } from '../modal/ConfirmModal';
import { LuFlipVertical } from 'react-icons/lu';
import { EXEC_SSH_KEY, GEN_SSH_KEY } from './contents';
import { SSHKEY_ITEM_TYPE, addSSHKey, delSSHKey, getSSHKeys } from '@/api/repository/sshKey';
import { VscKey } from 'react-icons/vsc';
import { resMessage, inlineResponseError, inlineErrorText, type InlineResponseError } from '@/utils/resMessage';

export const SSHKey = () => {
    const { t } = useTranslation();
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);
    const [isVertical, setIsVertical] = useState<boolean>(true);
    const [sGroupWidth, setGroupWidth] = useState<number[]>([50, 50]);
    const [sAddSSHKeyInfo, setAddSSHKeyInfo] = useState<string>('');
    const [sAddSSHKeyState, setAddSSHKeyState] = useState<boolean>(false);
    const [sSSHKeyList, setSSHKeyList] = useState<SSHKEY_ITEM_TYPE[] | []>([]);
    const [sDeleteSSHKey, setDeleteSSHKey] = useState<SSHKEY_ITEM_TYPE | undefined>(undefined);
    const [sAddState, setAddState] = useState<InlineResponseError | undefined>(undefined);
    const [sAlias, setAlias] = useState<string>('');

    /** Get ssh key list */
    const getSSHKeyList = useCallback(async () => {
        const sResSSHKeyList = await getSSHKeys();
        // keep the current list on failure — blanking it reads as "every key was removed"
        if (sResSSHKeyList.success)
            setSSHKeyList(
                sResSSHKeyList.data && sResSSHKeyList.data?.length > 0
                    ? sResSSHKeyList.data.sort((a, b) => a.comment.localeCompare(b.comment))
                    : [],
            );
        else showTranslatedToast(Toast.error, t => resMessage(sResSSHKeyList, t('ssh-key.load-failed.error'), t), { id: 'sshkey-list' });
    }, []);
    /** Gen ssh key */
    const genSSHKey = async () => {
        if (sAddSSHKeyInfo.trim().length <= 0) return;
        if (sAlias.length <= 0) return;
        setAddState(undefined);
        // a pasted key may carry leading blanks or tabs between its fields — split on any
        // whitespace, as addSSHKey does, so the alias replaces the key's own comment (issue #1570 F-151)
        const sSplitKeyInfo = sAddSSHKeyInfo.trim().split(/\s+/);
        const sParsedKeyInfo: string = `${sSplitKeyInfo[0]} ${sSplitKeyInfo[1]} ${sAlias}`;
        const sRes: any = await addSSHKey(sParsedKeyInfo);
        if (sRes?.success) {
            getSSHKeyList();
            setAddState(undefined);
            setAddSSHKeyState(false);
            showTranslatedToast(Toast.success, t => t('ssh-key.add-success.success', { name: sAlias }), { id: 'sshkey-add' });
        } else {
            // failure stays inline: the pasted key or the alias is what has to change
            setAddState(inlineResponseError(sRes));
        }
    };
    /** Del ssh key */
    const deleteKey = async () => {
        const sRes: any = await delSSHKey(sDeleteSSHKey?.fingerprint as string);
        if (sRes.success) {
            getSSHKeyList();
            // the alias lives in `comment`; a key registered without one still has a fingerprint
            const sLabel = sDeleteSSHKey?.comment || sDeleteSSHKey?.fingerprint || '';
            showTranslatedToast(Toast.success, t => sLabel ? t('ssh-key.delete-success-name.label', { name: sLabel }) : t('ssh-key.delete-success.success'), { id: 'sshkey-delete' });
        } else {
            showTranslatedToast(Toast.error, t => resMessage(sRes, t('ssh-key.delete-failed.error'), t), { id: 'sshkey-delete' });
        }
        setIsDeleteModal(false);
    };
    /** Open confirm modal */
    const handleDelete = (e: React.MouseEvent, aTargetInfo: SSHKEY_ITEM_TYPE) => {
        e.stopPropagation();
        setDeleteSSHKey(aTargetInfo);
        setIsDeleteModal(true);
    };
    /** Apply pub key info */
    const handleAddSSHKeyInfo = (e: React.FormEvent<HTMLTextAreaElement>) => {
        setAddSSHKeyInfo((e.target as HTMLTextAreaElement).value);
    };
    /** Open create ssh key form */
    const handleCreate = (e: React.MouseEvent) => {
        e.stopPropagation();
        setAddState(undefined);
        setAddSSHKeyInfo('');
        setAlias('');
        setAddSSHKeyState(!sAddSSHKeyState);
    };
    /** Apply ssh key alias */
    const handleAlias = (e: React.FormEvent<HTMLInputElement>) => {
        if ((e.target as HTMLInputElement).value.includes(' ')) return;
        setAlias((e.target as HTMLInputElement).value);
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };

    useEffect(() => {
        getSSHKeyList();
    }, [getSSHKeyList]);

    return (
        <>
            {/* Show info */}
            <Page>
                <SplitPane
                    sashRender={() => Resizer()}
                    split={isVertical ? 'vertical' : 'horizontal'}
                    sizes={sGroupWidth}
                    onChange={setGroupWidth}
                >
                    <Pane minSize={400}>
                        <Page.Header />
                        <Page.Body>
                            <Page.ContentBlock>
                                <div
                                    style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    <Page.SubTitle>{t('ssh-key.header.title')}</Page.SubTitle>
                                    {!sAddSSHKeyState && (
                                        <Page.TextButton
                                            pText={t('ssh-key.new.label')}
                                            pWidth="100px"
                                            pType="CREATE"
                                            pCallback={handleCreate}
                                            mr="0px"
                                        />
                                    )}
                                </div>
                                <Page.Space pHeight="4px" />
                                <Page.Hr />
                            </Page.ContentBlock>
                            {sAddSSHKeyState && (
                                <>
                                    <Page.ContentBlock>
                                        <Page.DpRow>
                                            <Page.ContentTitle>
                                                {t('ssh-key.alias.label')}
                                            </Page.ContentTitle>
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        </Page.DpRow>
                                        <Page.Input
                                            pAutoFocus
                                            pValue={sAlias}
                                            pWidth="100%"
                                            pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                                handleAlias(event)
                                            }
                                        />
                                    </Page.ContentBlock>
                                    <Page.ContentBlock>
                                        <Page.DpRow>
                                            <Page.ContentTitle>
                                                {t('ssh-key.public-key.label')}
                                            </Page.ContentTitle>
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        </Page.DpRow>
                                        <Page.TextArea
                                            pContent={sAddSSHKeyInfo}
                                            pHeight={80}
                                            pCallback={handleAddSSHKeyInfo}
                                            pPlaceHolder={t('ssh-key.paste.label')}
                                        />
                                        <Page.ContentDesc>
                                            {t('ssh-key.supported.label')}
                                        </Page.ContentDesc>
                                        <Page.Space pHeight="16px" />
                                        <Button.Group>
                                            <Page.TextButton
                                                pText={t('ssh-key.add.label')}
                                                pWidth="100px"
                                                pType="CREATE"
                                                pCallback={genSSHKey}
                                                mr="8px"
                                            />
                                            <Page.TextButton
                                                pText={t('ssh-key.cancel.label')}
                                                pWidth="80px"
                                                pType="DELETE"
                                                pCallback={() => setAddSSHKeyState(false)}
                                                mr="0px"
                                            />
                                        </Button.Group>
                                        {/* AddState */}
                                        {sAddState && (
                                            <Page.ContentDesc>
                                                <Page.TextResErr pText={inlineErrorText(sAddState, t('ssh-key.add-failed.error'), t)} />
                                            </Page.ContentDesc>
                                        )}
                                    </Page.ContentBlock>
                                </>
                            )}

                            <Page.ContentBlock>
                                <Page.ContentTitle>{t('ssh-key.auth.title')}</Page.ContentTitle>
                                <Page.ContentDesc>{t('ssh-key.auth-desc.description')}</Page.ContentDesc>
                                <Page.Space pHeight="12px" />
                                <div style={{ border: 'solid 1px var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', borderRadius: 'calc(3px * var(--neo-radius-scale, 1))' }}>
                                    {sSSHKeyList &&
                                        sSSHKeyList.map((aSSHKey, aIdx) => {
                                            return (
                                                <div key={aIdx}>
                                                    <Page.HoverBg>
                                                        <div
                                                            style={{
                                                                display: 'flex',
                                                                flexDirection: 'row',
                                                                justifyContent: 'space-between',
                                                                alignItems: 'center',
                                                                padding: '4px 16px',
                                                            }}
                                                        >
                                                            <Page.DpRow>
                                                                <div
                                                                    style={{ marginRight: '16px' }}
                                                                >
                                                                    <VscKey
                                                                        style={{
                                                                            width: '30px',
                                                                            height: '30px',
                                                                        }}
                                                                    />
                                                                </div>
                                                                <div>
                                                                    <Page.ContentText
                                                                        pContent={aSSHKey.comment}
                                                                    ></Page.ContentText>
                                                                    <Page.ContentDesc>
                                                                        {aSSHKey.keyType}
                                                                    </Page.ContentDesc>
                                                                    <Page.ContentDesc>
                                                                        {aSSHKey.fingerprint}
                                                                    </Page.ContentDesc>
                                                                </div>
                                                            </Page.DpRow>
                                                            <Page.TextButton
                                                                pText={t('ssh-key.delete.label')}
                                                                pWidth="60px"
                                                                pType="DELETE"
                                                                pCallback={(e) =>
                                                                    handleDelete(e, aSSHKey)
                                                                }
                                                                mr="0px"
                                                            />
                                                        </div>
                                                    </Page.HoverBg>
                                                    <Page.Hr />
                                                </div>
                                            );
                                        })}
                                </div>
                            </Page.ContentBlock>
                        </Page.Body>
                    </Pane>
                    <Pane minSize={400}>
                        <Page.Header>
                            <div />
                            <Button.Group>
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('backup-ui.vertical.label')}
                                    icon={
                                        <LuFlipVertical
                                            size={16}
                                            style={{ transform: 'rotate(90deg)' }}
                                        />
                                    }
                                    active={isVertical}
                                    onClick={() => setIsVertical(true)}
                                />
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('backup-ui.horizontal.label')}
                                    icon={<LuFlipVertical size={16} />}
                                    active={!isVertical}
                                    onClick={() => setIsVertical(false)}
                                />
                            </Button.Group>
                        </Page.Header>
                        <Page.Body>
                            {/* GEN */}
                            <Page.ContentBlock pHoverNone>
                                <Page.ContentTitle>{t('ssh-key.gen.title')}</Page.ContentTitle>
                                <Page.ContentDesc>{t('ssh-key.gen-desc.description')}</Page.ContentDesc>
                                {/* GEN step 1 */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('ssh-key.step1.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* GEN step 2 */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('ssh-key.step2.label')}</Page.ContentDesc>
                                    <Page.Space pHeight="12px" />
                                    <Page.ContentDesc>{t('ssh-key.rsa-example.label')}</Page.ContentDesc>
                                    <Page.CopyBlock pContent={GEN_SSH_KEY.no2_content_2} />
                                    <Page.Space pHeight="12px" />
                                    <Page.ContentDesc>{t('ssh-key.ecdsa-example.label')}</Page.ContentDesc>
                                    <Page.CopyBlock pContent={GEN_SSH_KEY.no2_content_1} />
                                </Page.ContentBlock>
                                {/* GEN step 3 */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('ssh-key.step3.label')}</Page.ContentDesc>
                                    <Page.Space pHeight="12px" />
                                    <Page.CopyBlock pContent={GEN_SSH_KEY.no3_content} />
                                </Page.ContentBlock>
                                {/* GEN step 4 */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('ssh-key.step4.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* GEN step 5 */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('ssh-key.step5.label')}</Page.ContentDesc>
                                    <Page.CopyBlock pContent={GEN_SSH_KEY.no5_content} />
                                </Page.ContentBlock>
                                {/* GEN step 6 */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('ssh-key.step6.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* GEN security warning */}
                                <Page.ContentBlock>
                                    <Page.ContentDesc>
                                        {t('ssh-key.security.label')}
                                    </Page.ContentDesc>
                                </Page.ContentBlock>
                            </Page.ContentBlock>
                            {/* Use */}
                            <Page.ContentBlock>
                                <Page.ContentTitle>{t('ssh-key.use.title')}</Page.ContentTitle>
                                <Page.ContentDesc>{t('ssh-key.use-desc.description')}</Page.ContentDesc>
                            </Page.ContentBlock>
                            {/* Execute */}
                            <Page.ContentBlock>
                                <Page.ContentTitle>{t('ssh-key.exec.title')}</Page.ContentTitle>
                                <Page.ContentDesc>{t('ssh-key.exec-desc.description')}</Page.ContentDesc>
                                <Page.ContentBlock pHoverNone>
                                    <Page.CopyBlock pContent={EXEC_SSH_KEY.content} />
                                    <Page.Space pHeight="8px" />
                                    <Page.Hr />
                                    <Page.Space pHeight="12px" />
                                    <CommonTable
                                        data={{
                                            columns: EXEC_SSH_KEY.table.columns,
                                            rows: EXEC_SSH_KEY.table.rows,
                                        }}
                                    />
                                </Page.ContentBlock>
                            </Page.ContentBlock>
                        </Page.Body>
                    </Pane>
                </SplitPane>
            </Page>
            {sIsDeleteModal && (
                <ConfirmModal
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteKey}
                    pContents={
                        <div className="body-content">
                            <span>{sDeleteSSHKey?.comment}</span>
                            <span>({sDeleteSSHKey?.fingerprint})</span>
                            <span>{t('ssh-key.delete-confirm.body')}</span>
                        </div>
                    }
                />
            )}
        </>
    );
};
