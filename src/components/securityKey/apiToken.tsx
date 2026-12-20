import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { ApiTokenItemType, delApiToken, getApiTokens } from '@/api/repository/token';
import { Page, SplitPane, Pane, Alert, Toast } from '@/design-system/components';
import { CreateToken } from '@/components/securityKey/createToken';
import { useRecoilState } from 'recoil';
import { gTokenList } from '@/recoil/recoil';
import { SashContent } from 'split-pane-react';
import { useState } from 'react';
import { ConfirmModal } from '../modal/ConfirmModal';
import { resMessage } from '@/utils/resMessage';
import { TokenIcon } from './icons';
import { StatusBadge, ValidityBar, FactRow, UsageBlock, expiryState, asDateTime, humanizeSpan, detailStyles as styles } from './detailParts';

export const ApiToken = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: ApiTokenItemType & { reissueName?: string } }) => {
    const [sTokenList, setTokenList] = useRecoilState<ApiTokenItemType[] | undefined>(gTokenList);
    const { owner, write } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);

    /** delete token — `token.delete(id)` */
    const deleteToken = () => write(async ({ current }) => {
        const startSession = read.getSessionRevision();
        const sRes = await delApiToken(pCode.id);
        if (read.getSessionRevision() !== startSession) return;
        if (!sRes.success) {
            if (current()) {
                // toast, not inline — same below-the-fold problem the certificate page had
                Toast.error(resMessage(sRes, `Failed to delete token '${pCode.name}'`), { id: 'token-delete', testId: 'token-delete-error-toast' });
                setIsDeleteModal(false);
            }
            return;
        }
        if (current()) Toast.success(`Token '${pCode.name}' deleted`, { id: 'token-delete' });
        const sList = await getApiTokens();
        if (read.getSessionRevision() !== startSession) return;
        const remaining = (sList.success ? sList.data : sTokenList)?.filter(item => item.id !== pCode.id) ?? [];
        setTokenList(sList.success ? remaining : prev => prev?.filter(item => item.id !== pCode.id) ?? []);
        if (!current()) return;
        owner.commitSave(board => ({ ...board, ...detailFields('TOKEN', remaining[0]) }));
        setIsDeleteModal(false);
    });
    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsDeleteModal(true);
    };
    const Resizer = () => <SashContent className={`security-key-sash-style security-key-sash-style-none`} />;

    const sHasSelection = mode !== 'create' && pCode?.id != null;
    const sState = sHasSelection ? expiryState(pCode.notAfter) : 'ok';

    return (
        <>
            {sHasSelection && (
                <Page data-testid="token-detail">
                    <SplitPane sashRender={() => Resizer()} split={'vertical'} sizes={sGroupWidth} onChange={setGroupWidth}>
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <div className={styles.head}>
                                        <div className={styles.headMain}>
                                            <div className={styles.titleRow}>
                                                <TokenIcon size={20} className={styles.glyph} />
                                                <span className={styles.title}>{pCode.name}</span>
                                                <StatusBadge pState={sState} pNotAfter={pCode.notAfter} />
                                            </div>
                                            <span className={styles.subline}>{`API bearer token · id ${pCode.id} · user ${pCode.user}`}</span>
                                        </div>
                                        <div className={styles.actions}>
                                            {/* <Page.TextButton pText="Reissue" pWidth="80px" pType="CREATE" mr="0px" mb="0px" pCallback={handleReissue} /> */}
                                            <Page.TextButton data-testid="token-delete" pText="Delete" pWidth="70px" pType="DELETE" mr="0px" mb="0px" pCallback={handleDelete} />
                                        </div>
                                    </div>
                                </Page.ContentBlock>

                                {sState !== 'ok' && (
                                    <Page.ContentBlock>
                                        <Alert
                                            variant={sState === 'expired' ? 'error' : 'warning'}
                                            message={
                                                sState === 'expired'
                                                    ? 'This token has expired. Clients presenting it can no longer authenticate — issue a replacement and deploy it.'
                                                    : `Expires in ${humanizeSpan(pCode.notAfter - Date.now() / 1000)}. Issue a replacement, deploy it to the client, then delete this one.`
                                            }
                                        />
                                    </Page.ContentBlock>
                                )}

                                <Page.ContentBlock>
                                    <ValidityBar pFrom={pCode.createdAt} pTo={pCode.notAfter} pState={sState} />
                                </Page.ContentBlock>

                                <Page.ContentBlock>
                                    <div className={styles.facts}>
                                        <FactRow pLabel="id" pValue={String(pCode.id)} />
                                        <FactRow pLabel="user" pValue={pCode.user} />
                                        <FactRow pLabel="hint" pValue={pCode.hint} pMono />
                                        <FactRow pLabel="createdAt" pValue={asDateTime(pCode.createdAt)} />
                                        <FactRow pLabel="notAfter" pValue={asDateTime(pCode.notAfter)} pTone={sState} />
                                        {/* omitempty on the server — absent means never used, not epoch 0 */}
                                        <FactRow pLabel="lastUsedAt" pValue={pCode.lastUsedAt ? asDateTime(pCode.lastUsedAt) : '— never used'} />
                                    </div>
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                        <Pane minSize={360}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <UsageBlock
                                        pWhere="HTTP API · MQTT client auth"
                                        pCode={`curl -H "Authorization: Bearer $TOKEN" \\\n  http://127.0.0.1:5654/db/query?q=select+1\n\nmosquitto_pub -u "$TOKEN" \\\n  -h 127.0.0.1 -p 5653 -t db/append/EXAMPLE`}
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentDesc>The plaintext token exists only in the issue response. The list keeps just the hint, so if lost, reissue.</Page.ContentDesc>
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                    </SplitPane>
                </Page>
            )}
            {!sHasSelection && <CreateToken ownerTabId={ownerTabId} pInitialName={pCode?.reissueName} />}
            {/* deleting the last token turns pCode into undefined while the dialog is still open (issue #1570 F-187) */}
            {sIsDeleteModal && pCode && (
                <ConfirmModal data-testid="token-delete-dialog"
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteToken}
                    pContents={
                        <div className="body-content">
                            {/* names are not unique — show the id that actually identifies the row */}
                            <span>{pCode.name}</span>
                            <span>(id {pCode.id})</span>
                            <span>{`Do you want to delete this token?`}</span>
                        </div>
                    }
                />
            )}
        </>
    );
};
