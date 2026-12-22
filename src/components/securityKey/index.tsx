import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { KeyItemType, delKey, getKeyList } from '@/api/repository/key';
import { Page, SplitPane, Pane, Alert, Toast } from '@/design-system/components';
import { CreateKey } from '@/components/securityKey/createKey';
import { useRecoilState } from 'recoil';
import { gKeyList } from '@/recoil/recoil';
import { SashContent } from 'split-pane-react';
import { useState } from 'react';
import { ConfirmModal } from '../modal/ConfirmModal';
import { resMessage } from '@/utils/resMessage';
import { PiCertificateLight } from 'react-icons/pi';
import { StatusBadge, ValidityBar, FactRow, UsageBlock, expiryState, asDate, humanizeSpan, detailStyles as styles } from './detailParts';

export const SecurityKey = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: KeyItemType & { reissueName?: string } }) => {
    const { t } = useTranslation();
    const [sCertList, setCertList] = useRecoilState<KeyItemType[] | undefined>(gKeyList);
    const { owner, write } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);

    /** delete certificate — `key.delete(id)` takes the numeric management id */
    const deleteKey = () => write(async ({ current }) => {
        const startSession = read.getSessionRevision();
        const sRes = await delKey(pCode.id);
        if (read.getSessionRevision() !== startSession) return;
        if (!sRes.success) {
            if (current()) {
                // toast, not inline: the old Alert sat at the bottom of this pane, below the fold on a
                // long certificate page, while the confirm modal had already closed
                showTranslatedToast(Toast.error, t => resMessage(sRes, t('certificate-ui.delete-error.label', { name: pCode.name }), t), { id: 'cert-delete' });
                setIsDeleteModal(false);
            }
            return;
        }
        if (current()) showTranslatedToast(Toast.success, t => t('certificate-ui.deleted.label', { name: pCode.name }), { id: 'cert-delete' });
        const sList = await getKeyList();
        if (read.getSessionRevision() !== startSession) return;
        const remaining = (sList.success ? sList.data : sCertList)?.filter(item => item.id !== pCode.id) ?? [];
        setCertList(sList.success ? remaining : prev => prev?.filter(item => item.id !== pCode.id) ?? []);
        if (!current()) return;
        owner.commitSave(board => ({ ...board, ...detailFields('CERT', remaining[0]) }));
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
                <Page data-testid="certificate-detail">
                    <SplitPane sashRender={() => Resizer()} split={'vertical'} sizes={sGroupWidth} onChange={setGroupWidth}>
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <div className={styles.head}>
                                        <div className={styles.headMain}>
                                            <div className={styles.titleRow}>
                                                <PiCertificateLight size={20} className={styles.glyph} />
                                                <span className={styles.title}>{pCode.name}</span>
                                                <StatusBadge pState={sState} pNotAfter={pCode.notAfter} />
                                            </div>
                                            <span className={styles.subline}>{t('certificate-ui.detail-subtitle.label', { id: pCode.id, name: pCode.name })}</span>
                                        </div>
                                        <div className={styles.actions}>
                                            {/* <Page.TextButton pText="Reissue" pWidth="80px" pType="CREATE" mr="0px" mb="0px" pCallback={handleReissue} /> */}
                                            <Page.TextButton data-testid="certificate-delete" pText={t('save-dialog.delete.label')} pWidth="70px" pType="DELETE" mr="0px" mb="0px" pCallback={handleDelete} />
                                        </div>
                                    </div>
                                </Page.ContentBlock>

                                {sState !== 'ok' && (
                                    <Page.ContentBlock>
                                        <Alert
                                            variant={sState === 'expired' ? 'error' : 'warning'}
                                            message={
                                                sState === 'expired'
                                                    ? t('certificate-ui.expired.label')
                                                    : t('certificate-ui.expiring.label', { duration: humanizeSpan(pCode.notAfter - Date.now() / 1000, t) })
                                            }
                                        />
                                    </Page.ContentBlock>
                                )}

                                <Page.ContentBlock>
                                    <ValidityBar pFrom={pCode.notBefore} pTo={pCode.notAfter} pState={sState} />
                                </Page.ContentBlock>

                                <Page.ContentBlock>
                                    <div className={styles.facts}>
                                        <FactRow pLabel={t('security-field.id.label')} pValue={String(pCode.id)} />
                                        <FactRow pLabel={t('security-field.not-before.label')} pValue={asDate(pCode.notBefore)} />
                                        <FactRow pLabel={t('security-field.not-after.label')} pValue={asDate(pCode.notAfter)} pTone={sState} />
                                        {/*
                                          * The certificate's SAN URI (`urn:machbase:neo:client:<name>`) is deliberately NOT shown here.
                                          * `key.list` does not return it — it would have to be reassembled client-side from the server's
                                          * formatting rule, so it would sit in this table looking like API data while actually being a guess
                                          * that goes stale the moment the server changes the format. It also carries nothing the name above
                                          * does not already say.
                                          */}
                                    </div>
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                        <Pane minSize={360}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <UsageBlock
                                        pWhere={t('certificate-ui.usage.label')}
                                        pCode={`mosquitto_pub --cafile server.pem \\\n  --cert ${pCode.name}_cert.pem --key ${pCode.name}_key.pem \\\n  -h 127.0.0.1 -p 5653 -t db/append/EXAMPLE`}
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentDesc>
                                        {t('certificate-ui.reissue-help.label')}
                                    </Page.ContentDesc>
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                    </SplitPane>
                </Page>
            )}
            {!sHasSelection && <CreateKey ownerTabId={ownerTabId} pInitialName={pCode?.reissueName} />}
            {sIsDeleteModal && (
                <ConfirmModal data-testid="certificate-delete-dialog"
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteKey}
                    pContents={
                        <div className="body-content">
                            {/* names are not unique — show the id that actually identifies the row */}
                            <span>{pCode.name}</span>
                            <span>({t('security-field.id.label')} {pCode.id})</span>
                            <span>{t('certificate-ui.delete-question.label')}</span>
                        </div>
                    }
                />
            )}
        </>
    );
};
