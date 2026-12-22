import { useTranslation } from 'react-i18next';
import { useActiveKey, useActiveToken } from '@/features/tabs/runtime';
import { useManagementTabs, detailFields } from '@/features/tabs/runtime/managementTabs';
import { KeyItemType, getKeyList } from '@/api/repository/key';
import { ApiTokenItemType, getApiTokens } from '@/api/repository/token';
import { useEffect, useState } from 'react';
import { gKeyList, gTokenList } from '@/recoil/recoil';
import { useRecoilState } from 'recoil';
import { useSideRead } from '@/hooks/useSideRead';
import { LuPlus } from 'react-icons/lu';
import moment from 'moment';
import { Button, Menu, Side } from '@/design-system/components';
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

    // A failed read keeps the current list and says so over it — clearing it renders "No certificates issued",
    // which claims something about the server that a failed call cannot know
    const sTokens = useSideRead('tokens', getApiTokens, setTokenList, t('security-side.load-tokens.error'));
    const sCerts = useSideRead('certificates', getKeyList, setCertList, t('security-side.load-certificates.error'));
    const reload = () => {
        sTokens.reload();
        sCerts.reload();
    };

    const { open } = useManagementTabs();
    const openCert = (cert: KeyItemType) => open(CERT_BOARD, detailFields('CERT', cert));
    const createCert = () => open(CERT_BOARD, detailFields('CERT'));
    const openToken = (token: ApiTokenItemType) => open(TOKEN_BOARD, detailFields('TOKEN', token));
    const createToken = () => open(TOKEN_BOARD, detailFields('TOKEN'));

    useEffect(() => {
        reload();
    }, []);

    return (
        <Side.Container data-testid="security-side">
            {/* TOKENS — listed first: bearer tokens are the credential most clients actually need */}
            <Side.Section folded={!sCollapseToken}>
                <Side.HeaderActions>
                    <Button.Group>
                        <Menu.Root>
                            <Menu.Trigger>
                                {(isOpen) => (
                                    <Button
                                        size="side"
                                        variant="ghost"
                                        icon={<LuPlus size={16} />}
                                        isToolTip
                                        toolTipContent={t('workspace.controls.new.label')}
                                        aria-haspopup="true"
                                        aria-expanded={isOpen}
                                        data-testid="security-new"
                                    />
                                )}
                            </Menu.Trigger>
                            <Menu.Content align="right" keyboard>
                                <Menu.Item icon={<TokenIcon size={16} />} onClick={createToken} data-testid="security-new-token">
                                    {t('security-side.new-token.label')}
                                </Menu.Item>
                                <Menu.Item icon={<PiCertificateLight size={16} />} onClick={createCert} data-testid="security-new-certificate">
                                    {t('security-side.new-certificate.label')}
                                </Menu.Item>
                            </Menu.Content>
                        </Menu.Root>
                        <Side.Refresh aria-label={t('security-side.refresh.label')} data-testid="security-token-refresh" pLoading={sTokens.loading || sCerts.loading} onClick={reload} />
                    </Button.Group>
                </Side.HeaderActions>
                <Side.Collapse pCallback={() => setCollapseToken(!sCollapseToken)} pCollapseState={sCollapseToken}>
                    <span>
                        {t('security-side.tokens.label')}
                        {(sTokens.loadedAt !== undefined || !!sTokenList?.length) && <span className={styles.count}>{sTokenList?.length ?? 0}</span>}
                    </span>
                </Side.Collapse>
                {sCollapseToken && (
                    <Side.List>
                        <Side.State
                            data-testid="security-token-load-error"
                            pLoading={sTokens.loading}
                            pError={sTokens.error}
                            pLoadedAt={sTokens.loadedAt}
                            pIsEmpty={!sTokenList?.length}
                            pEmpty={t('security-side.no-tokens.label')}
                            pOnRetry={sTokens.reload}
                        />
                        {sTokenList?.map((aToken) => {
                            const sState = expiryState(aToken.notAfter);
                            return (
                                <Side.Item
                                    data-testid={`security-token-${encodeURIComponent(aToken.name)}`}
                                    key={aToken.id}
                                    active={sActiveToken === aToken.id}
                                    onClick={() => openToken(aToken)}
                                    // the name in full, and what the row has no room for: whose it is and when it expires
                                    tooltip={`${aToken.name}\n${t('security-side.token.tooltip', { id: aToken.id, user: aToken.user, date: asDate(aToken.notAfter) })}`}
                                >
                                    <Side.ItemContent>
                                        <Side.ItemIcon>
                                            <TokenIcon size={16} />
                                        </Side.ItemIcon>
                                        <Side.ItemText><span data-testid={`security-token-id-${aToken.id}`}>{aToken.name}</span></Side.ItemText>
                                    </Side.ItemContent>
                                    <Side.ItemMeta className={`${styles.hint} ${sState !== 'ok' ? styles[sState] : ''}`}>{aToken.hint}</Side.ItemMeta>
                                </Side.Item>
                            );
                        })}
                    </Side.List>
                )}
            </Side.Section>

            {/* CERTIFICATES */}
            <Side.Section folded={!sCollapseCert}>
                <Side.Collapse pCallback={() => setCollapseCert(!sCollapseCert)} pCollapseState={sCollapseCert}>
                    <span>
                        {t('security-side.certificates.label')}
                        {(sCerts.loadedAt !== undefined || !!sCertList?.length) && <span className={styles.count}>{sCertList?.length ?? 0}</span>}
                    </span>
                </Side.Collapse>
                {sCollapseCert && (
                    <Side.List>
                        <Side.State
                            data-testid="security-certificate-load-error"
                            pLoading={sCerts.loading}
                            pError={sCerts.error}
                            pLoadedAt={sCerts.loadedAt}
                            pIsEmpty={!sCertList?.length}
                            pEmpty={t('security-side.no-certificates.label')}
                            pOnRetry={sCerts.reload}
                        />
                        {sCertList?.map((aCert) => {
                            const sState = expiryState(aCert.notAfter);
                            return (
                                <Side.Item key={aCert.id} active={sActiveKey === aCert.id} onClick={() => openCert(aCert)} tooltip={`${aCert.name}\n${t('security-field.id.label')} ${aCert.id}`}>
                                    <Side.ItemContent>
                                        <Side.ItemIcon>
                                            <PiCertificateLight size={16} />
                                        </Side.ItemIcon>
                                        <Side.ItemText>{aCert.name}</Side.ItemText>
                                    </Side.ItemContent>
                                    <Side.ItemMeta className={sState !== 'ok' ? styles[sState] : undefined}>{asDate(aCert.notAfter)}</Side.ItemMeta>
                                </Side.Item>
                            );
                        })}
                    </Side.List>
                )}
            </Side.Section>
        </Side.Container>
    );
};
