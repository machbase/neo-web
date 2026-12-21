import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { useState } from 'react';
import { ApiTokenItemType, GenApiTokenResType, genApiToken, getApiTokens } from '@/api/repository/token';
import { inlineResponseError, type InlineResponseError } from '@/utils/resMessage';
import { gTokenList } from '@/recoil/recoil';
import { useSetRecoilState } from 'recoil';
import { SplitPane, Pane, Page, Alert, Toast } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import moment from 'moment';
import { TokenIcon } from './icons';
import { FactRow, UsageBlock, asDateTime, detailStyles as styles } from './detailParts';

// `token.generate(name, notAfter)` — two params only. There is deliberately NO notBefore control:
// the server pins the start to `now`, so offering one would be a field the API cannot honor.
// The plaintext token comes back on this response alone; `token.list` afterwards only carries a hint.

/** @param pInitialName prefilled name, handed over by the detail view's Reissue action */
export const CreateToken = ({ pInitialName, ownerTabId }: ManagementProps & { pInitialName?: string }) => {
    const { t } = useTranslation();
    const [sGenInfo, setGenInfo] = useState<GenApiTokenResType | undefined>(undefined);
    const [sResErrMessage, setResErrMessage] = useState<InlineResponseError>();
    const [sIsIssuing, setIsIssuing] = useState<boolean>(false);
    const setTokenList = useSetRecoilState<ApiTokenItemType[] | undefined>(gTokenList);
    const { owner, edited, write } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const [sName, setName] = useState<string>(pInitialName ?? '');
    const [sExpireMode, setExpireMode] = useState<string>('default');
    const [sEndDate, setEndDate] = useState<string>('');

    const sIsCustomExpire = sExpireMode === 'custom';

    /** chosen expiry as unix seconds; 0 hands the decision to the server (now + 10y) */
    const notAfterUnix = (): number => {
        if (!sIsCustomExpire || !sEndDate) return 0;
        const sMoment = moment(`${sEndDate} 00:00:00`);
        return sMoment.isValid() ? sMoment.unix() : 0;
    };
    /** what the server will land on, shown before issuing so the default is not a mystery */
    const sExpirePreview = sIsCustomExpire ? asDateTime(notAfterUnix()) : moment().add(10, 'y').format('YYYY-MM-DD HH:mm:ss');

    /**
     * The server accepts a notAfter that is already past and issues a token nobody can use — the
     * existing `tesaaaa` token is exactly that. The start is pinned to `now` server-side, so the
     * only meaningful check is that the expiry lies ahead of now.
     */
    const sExpireError = sIsCustomExpire && notAfterUnix() > 0 && notAfterUnix() <= Math.floor(Date.now() / 1000) ? t('token-ui.expire-error.label') : undefined;
    // the server only rejects blank/whitespace-only names — mirror exactly that, nothing stricter
    const sCanSubmit = sName.trim().length > 0 && !sExpireError;

    const handleSavedCode = (aSavedStatus: boolean) => {
        if (!aSavedStatus) edited();
        owner.update(board => ({ ...board, savedCode: aSavedStatus }));
    };

    /** issue token — `token.generate(name, notAfter)` */
    const issueToken = () => write(async ({ current, unchanged }) => {
        if (!sCanSubmit) return;
        const startSession = read.getSessionRevision();
        setIsIssuing(true);
        try {
            const sRes = await genApiToken(sName, notAfterUnix());
            if (read.getSessionRevision() !== startSession) return;
            if (sRes.success && sRes.data) {
                if (current()) setGenInfo(sRes.data);
                const sList = await getApiTokens();
                if (read.getSessionRevision() !== startSession) return;
                setTokenList(sList.success ? sList.data : undefined);
                if (!current()) return;
                if (unchanged()) handleSavedCode(true);
                setResErrMessage(undefined);
                // name only — the plaintext token stays in the panel below, never in a toast
                const name = sRes.data.name || sName.trim();
                showTranslatedToast(Toast.success, t => t('token-ui.issued.label', { name }), { id: 'token-create' });
            } else if (current()) {
                setGenInfo(undefined);
                // failure stays inline next to the name / expiry fields
                setResErrMessage(inlineResponseError(sRes));
            }
        } finally {
            if (current()) setIsIssuing(false);
        }
    });

    const Resizer = () => <SashContent className={`security-key-sash-style`} />;

    return (
        <Page data-testid="token-create">
            <SplitPane sashRender={() => Resizer()} split={'vertical'} sizes={sGroupWidth} onChange={setGroupWidth}>
                <Pane minSize={400}>
                    <Page.Header />
                    <Page.Body>
                        <Page.ContentBlock>
                            <div className={styles.titleRow}>
                                <TokenIcon size={20} className={styles.glyph} />
                                <span className={styles.title}>{t('token-ui.new.label')}</span>
                            </div>
                            <span className={styles.subline}>{t('token-ui.description.label')}</span>
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('token-ui.name.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span className={styles.req}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>{t('token-ui.name-help.label')}</Page.ContentDesc>
                            <Page.Input
                                pAutoFocus
                                data-testid="token-name" pValue={sName}
                                pPlaceholder="dashboard"
                                pCallback={(aEvent: React.FormEvent<HTMLInputElement>) => {
                                    setName((aEvent.target as HTMLInputElement).value);
                                    handleSavedCode(false);
                                }}
                            />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('security-field.not-after.label')}</Page.ContentTitle>
                            <Page.Selector
                                data-testid="token-expiration-mode"
                                pList={[{ name: t('token-ui.expire-default-option.label'), data: 'default' }, { name: t('token-ui.expire-custom-option.label'), data: 'custom' }]}
                                pSelectedItem={t(sIsCustomExpire ? 'token-ui.expire-custom.label' : 'token-ui.expire-default.label')}
                                pCallback={(aValue: string) => {
                                    setExpireMode(aValue);
                                    handleSavedCode(false);
                                }}
                            />
                            {sIsCustomExpire && (
                                <>
                                    {/* ContentBlock has no internal gap, so stacked controls sit flush */}
                                    <Page.Space pHeight="8px" />
                                    <Page.DatePicker
                                        pTime={sEndDate}
                                        pPlaceholder={t('token-ui.expire-placeholder.label')}
                                        pSetApply={(aValue: any) => {
                                            setEndDate(aValue);
                                            handleSavedCode(false);
                                        }}
                                    />
                                </>
                            )}
                            <Page.ContentDesc>{sExpirePreview ? t('token-ui.expire-preview.label', { date: sExpirePreview }) : t('token-ui.expire-server.label')}</Page.ContentDesc>
                            {sExpireError && (
                                <>
                                    <Page.Space pHeight="8px" />
                                    <Page.TextResErr pText={sExpireError} />
                                </>
                            )}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.TextButton data-testid="token-create-submit" pText={t('token-ui.issue.label')} pWidth="110px" pType="CREATE" pIsDisable={!sCanSubmit || sIsIssuing} pLoad={sIsIssuing} pCallback={issueToken} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <div className={styles.formNote}>
                                <span>ⓘ</span>
                                <span>{t('token-ui.caution.label')} {t('token-ui.certificate-not-required.label')}</span>
                            </div>
                        </Page.ContentBlock>

                        {!sGenInfo && sResErrMessage && (
                            <Page.ContentBlock>
                                <Alert variant="error" message={sResErrMessage.kind === 'local' ? t('token-ui.issue-error.label') : sResErrMessage.message} />
                            </Page.ContentBlock>
                        )}
                    </Page.Body>
                </Pane>

                <Pane minSize={360}>
                    <Page.Header />
                    {sGenInfo && (
                        <Page.Body>
                            <Page.ContentBlock>
                                <div className={styles.titleRow}>
                                    <span className={styles.title}>{t('token-ui.response.label')}</span>
                                </div>
                                <span className={styles.subline}>{t('token-ui.response-user.label', { id: sGenInfo.id, user: sGenInfo.user })}</span>
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <Alert variant="warning" message={t('token-ui.caution.label')} />
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <Page.CopyBlock pTitle={t('security-field.token.label')} pContent={sGenInfo.token} pAccent />
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <div className={styles.facts}>
                                    <FactRow pLabel={t('security-field.id.label')} pValue={String(sGenInfo.id)} />
                                    <FactRow pLabel={t('security-field.name.label')} pValue={sGenInfo.name} />
                                    <FactRow pLabel={t('security-field.help.hint')} pValue={sGenInfo.hint} pMono />
                                    <FactRow pLabel={t('security-field.created-at.label')} pValue={asDateTime(sGenInfo.createdAt)} />
                                    <FactRow pLabel={t('security-field.not-after.label')} pValue={asDateTime(sGenInfo.notAfter)} />
                                    {/* omitempty on the server — undefined means "never used", not epoch 0 */}
                                    <FactRow pLabel={t('security-field.last-used-at.label')} pValue={sGenInfo.lastUsedAt ? asDateTime(sGenInfo.lastUsedAt) : t('token-ui.never-used.label')} />
                                </div>
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <UsageBlock pWhere={t('token-ui.usage.label')} pCode={`curl -H "Authorization: Bearer $TOKEN" \\\n  http://127.0.0.1:5654/db/query?q=select+1`} />
                            </Page.ContentBlock>
                        </Page.Body>
                    )}
                </Pane>
            </SplitPane>
        </Page>
    );
};
