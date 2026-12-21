import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { useRef, useState } from 'react';
import { CreatePayloadType, GenKeyResType, KeyItemType, genKey, getKeyList } from '@/api/repository/key';
import { inlineResponseError, type InlineResponseError } from '@/utils/resMessage';
import { gKeyList } from '@/recoil/recoil';
import { useSetRecoilState } from 'recoil';
import { SplitPane, Pane, Page, Alert, Toast } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import moment from 'moment';
import { PiCertificateLight } from 'react-icons/pi';
import { FactRow, detailStyles as styles } from './detailParts';

// `key.generate(name, typ, notBefore, notAfter, store)` returns { id, name, certificate, key } and —
// only when store=true — `serverKey` and `zip`. There is no token: API tokens moved to `token.*`.
// None of certificate / privateKey / zip can be fetched again, hence the warnings before and after issuing.

const KEY_TYPE_LIST: { name: string; data: string }[] = [
    { name: 'ECDSA', data: 'ecdsa' },
    { name: 'RSA', data: 'rsa' },
];
const NAME_MAX = 40;
/**
 * The server's own check is `regexp.MatchString("[a-z][a-z0-9_.@-]+", name)` — unanchored, so it only
 * needs a matching substring: "Has Space!!xy" passes and lands a space inside the certificate URN.
 * Anchor it here so the client never sends a name the server would mangle.
 */
const NAME_RULE = /^[a-z][a-z0-9_.@-]*$/;

/** @param pInitialName prefilled client id, handed over by the detail view's Reissue action */
export const CreateKey = ({ pInitialName, ownerTabId }: ManagementProps & { pInitialName?: string }) => {
    const { t } = useTranslation();
    const [sGenKeyInfo, setGenKeyInfo] = useState<GenKeyResType | undefined>(undefined);
    const [sResErrMessage, setResErrMessage] = useState<InlineResponseError>();
    const [sIsGenerating, setIsGenerating] = useState<boolean>(false);
    const setCertList = useSetRecoilState<KeyItemType[] | undefined>(gKeyList);
    const { owner, edited, write } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const sBodyRef: any = useRef(null);
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const [sStartTime, setStartTime] = useState<string>('');
    const [sEndTime, setEndTime] = useState<string>('');
    const [sCreatePayload, setCreatePayload] = useState<CreatePayloadType>({
        name: pInitialName ?? '',
        type: 'ecdsa',
        notBefore: 0,
        notAfter: 0,
        store: true,
    });

    const sName = String(sCreatePayload.name ?? '');
    const sNameInvalid = sName.length > 0 && !NAME_RULE.test(sName);
    const sNameError = sNameInvalid ? t('certificate-ui.name-error.label') : undefined;

    /** string date -> unix seconds; empty or unparseable means "let the server decide" (0) */
    const toUnix = (aTxt: string): number => {
        if (!aTxt || Number(aTxt)) return 0;
        const sMoment = moment(`${aTxt} 00:00:00`);
        return sMoment.isValid() ? sMoment.unix() : 0;
    };

    /**
     * The server validates neither the order of the two dates nor whether notAfter is already past —
     * it happily issues a certificate that is dead on arrival. Block both here.
     * An empty notBefore means the server will use `now`, so that is what notAfter is compared against.
     */
    const sNotBefore = toUnix(sStartTime);
    const sNotAfter = toUnix(sEndTime);
    const sNowSec = Math.floor(Date.now() / 1000);
    const sRangeError =
        sNotAfter === 0
            ? undefined
            : sNotBefore > 0 && sNotAfter <= sNotBefore
              ? t('certificate-ui.order-error.label')
              : sNotBefore === 0 && sNotAfter <= sNowSec
                ? t('certificate-ui.future-error.label')
                : undefined;

    const sCanSubmit = sName.length > 0 && !sNameError && !sRangeError;

    /** create certificate — `key.generate(name, typ, notBefore, notAfter, store)` */
    const createKey = () => write(async ({ current, unchanged }) => {
        if (!sCanSubmit) return;
        const startSession = read.getSessionRevision();
        setIsGenerating(true);
        try {
            const sRes = await genKey({
                name: sName,
                type: sCreatePayload.type,
                notBefore: sNotBefore,
                notAfter: sNotAfter,
                store: sCreatePayload.store,
            });
            if (read.getSessionRevision() !== startSession) return;
            if (sRes.success) {
                // the server lowercases the name; keep its value rather than the raw form input
                if (current()) setGenKeyInfo(sRes);
                const sList = await getKeyList();
                if (read.getSessionRevision() !== startSession) return;
                setCertList(sList.success ? sList.data : undefined);
                if (!current()) return;
                if (unchanged()) handleSavedCode(true);
                setResErrMessage(undefined);
                // name only — the private key / zip must never ride in a toast
                showTranslatedToast(Toast.success, t => t('certificate-ui.issued.label', { name: sRes.name ?? sName }), { id: 'cert-create' });
            } else if (current()) {
                setGenKeyInfo(undefined);
                // failure stays inline next to the name and validity fields it refers to
                setResErrMessage(inlineResponseError(sRes));
            }
        } finally {
            if (current()) setIsGenerating(false);
        }
    });
    const handlePayload = (aTarget: string, aValue: string | boolean) => {
        setCreatePayload((prev) => ({ ...prev, [aTarget]: aValue }));
        handleSavedCode(false);
    };
    /** Saved status */
    const handleSavedCode = (aSavedStatus: boolean) => {
        if (!aSavedStatus) edited();
        owner.update(board => ({ ...board, savedCode: aSavedStatus }));
    };
    /** download zip (server.pem, {name}_cert.pem, {name}_key.pem) — store=true only */
    const handleDownloadFile = () => {
        if (!sGenKeyInfo?.zip) return;
        const sBytes = atob(sGenKeyInfo.zip as string);
        const sNumbers = new Array(sBytes.length);
        for (let i = 0; i < sBytes.length; i++) sNumbers[i] = sBytes.charCodeAt(i);
        const sBlob = new Blob([new Uint8Array(sNumbers)], { type: 'application/zip' });
        const sUrl = URL.createObjectURL(sBlob);
        const sLink = document.createElement('a');
        sLink.href = sUrl;
        sLink.setAttribute('download', `${sGenKeyInfo.name}.zip`);
        document.body.appendChild(sLink);
        sLink.click();
        document.body.removeChild(sLink);
        URL.revokeObjectURL(sUrl);
    };
    const handleTime = (aTarget: 'start' | 'end', aValue: string) => {
        if (aTarget === 'start') setStartTime(aValue);
        else setEndTime(aValue);
        handleSavedCode(false);
    };
    const Resizer = () => <SashContent className={`security-key-sash-style`} />;

    return (
        <Page pRef={sBodyRef} data-testid="certificate-create">
            <SplitPane sashRender={() => Resizer()} split={'vertical'} sizes={sGroupWidth} onChange={setGroupWidth}>
                <Pane minSize={400}>
                    <Page.Header />
                    <Page.Body>
                        <Page.ContentBlock>
                            <div className={styles.titleRow}>
                                <PiCertificateLight size={20} className={styles.glyph} />
                                <span className={styles.title}>{t('certificate-ui.new.label')}</span>
                            </div>
                            <span className={styles.subline}>{t('certificate-ui.description.label')}</span>
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('certificate-ui.name.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span className={styles.req}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>{t('certificate-ui.name-help.label', { max: NAME_MAX })}</Page.ContentDesc>
                            <Page.Input
                                pAutoFocus
                                data-testid="certificate-name" pValue={sName}
                                pMaxLen={NAME_MAX}
                                pPlaceholder="edge-gw-02"
                                pCallback={(aEvent: React.FormEvent<HTMLInputElement>) => handlePayload('name', (aEvent.target as HTMLInputElement).value)}
                            />
                            {sNameError && (
                                <>
                                    {/* ContentBlock has no internal gap, so the alert would sit flush on the input */}
                                    <Page.Space pHeight="8px" />
                                    <Page.TextResErr pText={sNameError} />
                                </>
                            )}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('certificate-ui.type.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span className={styles.req}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.Selector pList={KEY_TYPE_LIST} pSelectedItem={String(sCreatePayload.type)} pCallback={(aValue: string) => handlePayload('type', aValue)} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('certificate-ui.before.label')}</Page.ContentTitle>
                            <Page.DatePicker pTime={sStartTime} pPlaceholder={t('certificate-ui.now-placeholder.label')} pSetApply={(aValue: any) => handleTime('start', aValue)} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('certificate-ui.after.label')}</Page.ContentTitle>
                            <Page.DatePicker pTime={sEndTime} pPlaceholder={t('token-ui.expire-placeholder.label')} pSetApply={(aValue: any) => handleTime('end', aValue)} />
                            {sRangeError && (
                                <>
                                    <Page.Space pHeight="8px" />
                                    <Page.TextResErr pText={sRangeError} />
                                </>
                            )}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('certificate-ui.store.label')}</Page.ContentTitle>
                            {/* the shared checkbox wrapper is `justify-content: center`, so it needs a
                                flex row around it to sit on the label's left edge like every other field */}
                            <Page.DpRow>
                                <Page.Checkbox
                                    label={t('certificate-ui.store-help.label')}
                                    pValue={Boolean(sCreatePayload.store)}
                                    pCallback={(aValue: boolean) => handlePayload('store', aValue)}
                                />
                            </Page.DpRow>
                            {!sCreatePayload.store && <Page.ContentDesc>{t('certificate-ui.no-store-help.label')}</Page.ContentDesc>}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.TextButton data-testid="certificate-create-submit" pText={t('certificate-ui.generate.label')} pWidth="150px" pType="CREATE" pIsDisable={!sCanSubmit || sIsGenerating} pLoad={sIsGenerating} pCallback={createKey} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <div className={styles.formNote}>
                                <span>ⓘ</span>
                                <span>{t('certificate-ui.caution.label')}</span>
                            </div>
                        </Page.ContentBlock>

                        {!sGenKeyInfo && sResErrMessage && (
                            <Page.ContentBlock>
                                <Alert variant="error" message={sResErrMessage.kind === 'local' ? t('certificate-ui.issue-error.label') : sResErrMessage.message} />
                            </Page.ContentBlock>
                        )}
                    </Page.Body>
                </Pane>

                <Pane minSize={360}>
                    <Page.Header />
                    {sGenKeyInfo && sGenKeyInfo.success && (
                        <Page.Body>
                            <Page.ContentBlock>
                                <div className={styles.titleRow}>
                                    <span className={styles.title}>{t('certificate-ui.response.label')}</span>
                                </div>
                                <span className={styles.subline}>{t('certificate-ui.response-subtitle.label', { id: sGenKeyInfo.id, store: String(Boolean(sGenKeyInfo.zip)) })}</span>
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <Alert variant="warning" message={t('certificate-ui.caution.label')} />
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <div className={styles.facts}>
                                    <FactRow pLabel={t('security-field.id.label')} pValue={String(sGenKeyInfo.id)} />
                                    <FactRow pLabel={t('security-field.name.label')} pValue={String(sGenKeyInfo.name)} />
                                </div>
                            </Page.ContentBlock>
                            {sGenKeyInfo.zip ? (
                                <Page.ContentBlock>
                                    <Page.TextButton pText={t('certificate-ui.download.label')} pWidth="120px" pType="CREATE" pCallback={handleDownloadFile} />
                                    <Page.ContentDesc>{`zip: server.pem · ${sGenKeyInfo.name}_cert.pem · ${sGenKeyInfo.name}_key.pem`}</Page.ContentDesc>
                                </Page.ContentBlock>
                            ) : (
                                <Page.ContentBlock>
                                    <Page.ContentDesc>{t('certificate-ui.no-zip.label')}</Page.ContentDesc>
                                </Page.ContentBlock>
                            )}
                            <Page.ContentBlock>
                                <Page.CopyBlock pTitle={t('security-field.certificate.label')} pContent={sGenKeyInfo.certificate as string} />
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <Page.CopyBlock pTitle={t('security-field.private-key.label')} pContent={sGenKeyInfo.privateKey as string} />
                            </Page.ContentBlock>
                            <Page.ContentBlock>
                                <Page.CopyBlock pTitle={t('security-field.server-key.label')} pContent={sGenKeyInfo.serverKey as string} />
                            </Page.ContentBlock>
                        </Page.Body>
                    )}
                </Pane>
            </SplitPane>
        </Page>
    );
};
