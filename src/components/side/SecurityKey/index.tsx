import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useActiveKey, useActiveToken } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { KeyItemType, getKeyList } from '@/api/repository/key';
import { ApiTokenItemType, getApiTokens } from '@/api/repository/token';
import { MouseEvent, useEffect, useState } from 'react';
import { MdRefresh } from 'react-icons/md';
import { gKeyList, gTokenList } from '@/recoil/recoil';
import { useRecoilState } from 'recoil';
import { resMessage } from '@/utils/resMessage';
import { GoPlus } from 'react-icons/go';
import moment from 'moment';
import { Button, Side, Toast } from '@/design-system/components';
import { TokenIcon } from '@/components/securityKey/icons';
import { PiCertificateLight } from 'react-icons/pi';
import styles from './index.module.scss';

/** board types owned by this side panel — one tab each, reused rather than duplicated */
const CERT_BOARD = 'key';
const TOKEN_BOARD = 'token';

const DAY = 24 * 60 * 60;

/** expiry bucket from a unix-seconds notAfter — drives the status dot color */
const expiryState = (aNotAfter: number): 'expired' | 'soon' | 'ok' => {
    const sNow = Date.now() / 1000;
    if (aNotAfter <= sNow) return 'expired';
    if (aNotAfter - sNow <= 30 * DAY) return 'soon';
    return 'ok';
};
const asDate = (aUnixSec: number): string => (aUnixSec ? moment.unix(aUnixSec).format('YYYY-MM-DD') : '—');

export const SecurityKeySide = () => {
    const { t } = useTranslation();
    const sActiveKey = useActiveKey();
    const sActiveToken = useActiveToken();
    const [sCertList, setCertList] = useRecoilState<KeyItemType[] | undefined>(gKeyList);
    const [sTokenList, setTokenList] = useRecoilState<ApiTokenItemType[] | undefined>(gTokenList);
    const [sCollapseCert, setCollapseCert] = useState(true);
    const [sCollapseToken, setCollapseToken] = useState(true);

    /** Set certificate list — `key.list` only */
    const certList = async (aEvent?: MouseEvent) => {
        if (aEvent) aEvent.stopPropagation();
        const sRes = await getKeyList();
        // keep the current list on failure — clearing it renders "No certificates issued", which
        // claims something about the server that a failed call cannot know
        if (sRes.success) setCertList(sRes.data);
        else showTranslatedToast(Toast.error, t => resMessage(sRes, t('security-side.load-certificates.error'), t), { id: 'cert-list' });
    };
    /** Set token list — `token.list` only */
    const tokenList = async (aEvent?: MouseEvent) => {
        if (aEvent) aEvent.stopPropagation();
        const sRes = await getApiTokens();
        // same as certList: a failed call must not render as "No tokens issued"
        if (sRes.success) setTokenList(sRes.data);
        else showTranslatedToast(Toast.error, t => resMessage(sRes, t('security-side.load-tokens.error'), t), { id: 'token-list' });
    };

    const { open } = useManagementTabs();
    const openCert = (cert: KeyItemType) => open(CERT_BOARD, detailFields('CERT', cert));
    const createCert = (event?: MouseEvent) => {
        event?.stopPropagation();
        open(CERT_BOARD, detailFields('CERT'));
    };
    const openToken = (token: ApiTokenItemType) => open(TOKEN_BOARD, detailFields('TOKEN', token));
    const createToken = (event?: MouseEvent) => {
        event?.stopPropagation();
        open(TOKEN_BOARD, detailFields('TOKEN'));
    };

    useEffect(() => {
        certList();
        tokenList();
    }, []);

    return (
        <Side.Container data-testid="security-side">
            {/* TOKENS — listed first: bearer tokens are the credential most clients actually need */}
            <Side.Section>
                <Side.Collapse pCallback={() => setCollapseToken(!sCollapseToken)} pCollapseState={sCollapseToken}>
                    <span>
                        {t('security-side.tokens.label')}
                        <span className={styles.count}>{sTokenList?.length ?? 0}</span>
                    </span>
                    <Button.Group>
                        <Button size="side" variant="ghost" isToolTip toolTipContent={t('security-side.refresh.label')} icon={<MdRefresh size={16} />} onClick={(aEvent: MouseEvent) => tokenList(aEvent)} data-testid="security-token-refresh" aria-label={t('security-side.refresh-tokens.label')} />
                        <Button size="side" variant="ghost" isToolTip toolTipContent={t('security-side.new-token.label')} icon={<GoPlus size={16} />} onClick={(aEvent: MouseEvent) => createToken(aEvent)} data-testid="security-new-token" aria-label={t('security-side.new-token.label')} />
                    </Button.Group>
                </Side.Collapse>
                {sCollapseToken && (
                    <Side.List>
                        {sTokenList && sTokenList.length > 0 ? (
                            sTokenList.map((aToken) => {
                                const sState = expiryState(aToken.notAfter);
                                return (
                                    <Side.Item
                                        data-testid={`security-token-${encodeURIComponent(aToken.name)}`}
                                        key={aToken.id}
                                        active={sActiveToken === aToken.id}
                                        onClick={() => openToken(aToken)}
                                        // the row shows the hint, not the date, so surface the expiry the dot refers to
                                        tooltip={t('security-side.token.tooltip', { id: aToken.id, user: aToken.user, date: asDate(aToken.notAfter) })}
                                    >
                                        <Side.ItemContent>
                                            <Side.ItemIcon>
                                                <TokenIcon size={14} />
                                            </Side.ItemIcon>
                                            <Side.ItemText><span data-testid={`security-token-id-${aToken.id}`}>{aToken.name}</span></Side.ItemText>
                                        </Side.ItemContent>
                                        <span className={`${styles.meta} ${styles.hint} ${sState !== 'ok' ? styles[`meta--${sState}`] : ''}`}>
                                            <span className={styles.hintText}>{aToken.hint}</span>
                                        </span>
                                    </Side.Item>
                                );
                            })
                        ) : (
                            // the section header's + already issues one, two rows above; a second
                            // affordance here would just be the same button twice
                            <div className={styles.empty}>{t('security-side.no-tokens.label')}</div>
                        )}
                    </Side.List>
                )}
            </Side.Section>

            {/* CERTIFICATES */}
            <Side.Section>
                <Side.Collapse pCallback={() => setCollapseCert(!sCollapseCert)} pCollapseState={sCollapseCert}>
                    <span>
                        {t('security-side.certificates.label')}
                        <span className={styles.count}>{sCertList?.length ?? 0}</span>
                    </span>
                    <Button.Group>
                        <Button size="side" variant="ghost" isToolTip toolTipContent={t('security-side.refresh.label')} icon={<MdRefresh size={16} />} onClick={(aEvent: MouseEvent) => certList(aEvent)} aria-label={t('security-side.refresh-certificates.label')} />
                        <Button size="side" variant="ghost" isToolTip toolTipContent={t('security-side.new-certificate.label')} icon={<GoPlus size={16} />} onClick={(aEvent: MouseEvent) => createCert(aEvent)} data-testid="security-new-certificate" aria-label={t('security-side.new-certificate.label')} />
                    </Button.Group>
                </Side.Collapse>
                {sCollapseCert && (
                    <Side.List>
                        {sCertList && sCertList.length > 0 ? (
                            sCertList.map((aCert) => {
                                const sState = expiryState(aCert.notAfter);
                                return (
                                    <Side.Item key={aCert.id} active={sActiveKey === aCert.id} onClick={() => openCert(aCert)} tooltip={`${t('security-field.id.label')} ${aCert.id}`}>
                                        <Side.ItemContent>
                                            <Side.ItemIcon>
                                                <PiCertificateLight size={14} />
                                            </Side.ItemIcon>
                                            <Side.ItemText>{aCert.name}</Side.ItemText>
                                        </Side.ItemContent>
                                        <span className={`${styles.meta} ${sState !== 'ok' ? styles[`meta--${sState}`] : ''}`}>
                                            {asDate(aCert.notAfter)}
                                        </span>
                                    </Side.Item>
                                );
                            })
                        ) : (
                            <div className={styles.empty}>{t('security-side.no-certificates.label')}</div>
                        )}
                    </Side.List>
                )}
            </Side.Section>
        </Side.Container>
    );
};
