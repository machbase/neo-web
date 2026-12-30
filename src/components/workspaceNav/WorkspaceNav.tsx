import { useTranslation } from 'react-i18next';
import { useExperimentEnabled } from '@/hooks/useExperiment';
import { LanguageMenuItem, LanguageModal } from '../extension/LanguageModal';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { useNavigate } from 'react-router-dom';
import { Tooltip } from 'react-tooltip';
import { LuChevronDown, LuChevronRight, LuChevronsUpDown, LuCircleUser, LuMoon, LuPanelLeft, LuSearch, LuSun } from 'react-icons/lu';
import { Logout, Key, VscKey, TableHeader } from '@/assets/icons/Icon';
import { RiLockPasswordLine } from 'react-icons/ri';
import { Menu } from '@/design-system/components';
import { chooseScheme, useScheme } from '@/design-system/theme';
import { BADGE_KEYWORD, gLicense } from '@/recoil/recoil';
import { exitTabSession, SessionExitReason, useManagementTabs, useTabTransaction } from '@/features/tabs/runtime';
import { logOut } from '@/api/repository/login';
import { setUserInitiatedLogout } from '@/api/core';
import { useWebSocket } from '@/context/WebSocketContext';
import { getUserName } from '@/utils';
import { BadgeStatus } from '../badge';
import { PasswordModal } from '../password';
import { LicenseModal } from '../modal/LicenseModal';
import { StatzTableModal } from '../modal/StatzTableModal';
import sLogo from '@/assets/image/logo_machbaseNeo_general_a.png';
import { NAV_GROUPS, NAV_ITEMS, groupLabel, itemLabel, type NavItem } from './menu';
import { useNavFolded } from './navState';
import { NavVersion } from './NavVersion';
import type { NeoUpdateStatus } from '@/api/repository/neoUpdate';
import { useNavActions, type NavActionsProps } from './useNavActions';
import { QuickFind } from './QuickFind';
import styles from './WorkspaceNav.module.scss';

// The left menu (#1610): logo, fold button and quick find on top; the menu's groups (the list alone scrolls,
// so the account row stays at 780px); the account at the bottom. Icons only (52px) or with names (216px).
// The current item is the open tab's: a background only (no bar), its icon in the accent. An item with a
// side panel has a small chevron at its right end (names only), in the accent while its panel is open.

const TOOLTIP_ID = 'workspace-nav-tooltip';
/** How far over the list's bottom end the current item comes, in pixels. */
const CURRENT_CLEAR = 48;

interface WorkspaceNavProps extends NavActionsProps {
    pLoginChecked: boolean;
    pMini: boolean;
    pSetMini: (aMini: boolean) => void;
    /** The server's version and whether a newer one is out: the line under the logo. */
    pServerVersion?: string;
    pNeoUpdateStatus?: NeoUpdateStatus;
}

/** Ctrl K (⌘K) belongs to an editor or a terminal that has the key, and to anything that handled it already. */
const isFindKey = (aEvent: KeyboardEvent) => {
    if (aEvent.defaultPrevented || !(aEvent.ctrlKey || aEvent.metaKey) || aEvent.altKey || aEvent.shiftKey || aEvent.key.toLowerCase() !== 'k') return false;
    const sTarget = aEvent.target instanceof Element ? aEvent.target : null;
    return !sTarget?.closest('.monaco-editor, .xterm');
};

const WorkspaceNav = ({ pMini, pSetMini, pServerVersion, pNeoUpdateStatus, pLoginChecked, ...pActions }: WorkspaceNavProps) => {
    const { t } = useTranslation();
    const { run, isCurrent, isVisible, isPanelOpen } = useNavActions(pActions);
    const [sFolded, toggleFolded] = useNavFolded();
    const [sFind, setFind] = useState(false);
    const [sMore, setMore] = useState(false);
    const sListRef = useRef<HTMLDivElement>(null);
    const sClickedRef = useRef<Element | null>(null);
    const sFindRef = useRef<HTMLButtonElement>(null);

    // Quick find from anywhere: the window sees the key last (bubbling), after an editor had its chance.
    useEffect(() => {
        const handleKeyDown = (aEvent: KeyboardEvent) => {
            if (!isFindKey(aEvent)) return;
            aEvent.preventDefault();
            setFind(true);
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    // "More below": a fade at the list's bottom while it can scroll further.
    useEffect(() => {
        const sList = sListRef.current;
        if (!sList) return;
        const update = () => setMore(sList.scrollHeight - sList.scrollTop - sList.clientHeight > 4);
        update();
        const sObserver = new ResizeObserver(update);
        sObserver.observe(sList);
        sList.addEventListener('scroll', update, { passive: true });
        return () => {
            sObserver.disconnect();
            sList.removeEventListener('scroll', update);
        };
    }, [pMini, sFolded]);

    // Another screen: its item comes into the list, clear of the fade under it. Only then, so the list stays where the
    // user scrolls it; and by scrollTop, as scrollIntoView would move where the next Tab starts too.
    const sCurrentKey = NAV_ITEMS.find(isCurrent)?.key;
    useEffect(() => {
        const sList = sListRef.current;
        const sItem = sList?.querySelector('[aria-current="page"]');
        if (!sList || !sItem) return;
        const sListBox = sList.getBoundingClientRect();
        const sItemBox = sItem.getBoundingClientRect();
        const sUnder = sItemBox.bottom + CURRENT_CLEAR - sListBox.bottom;
        if (sUnder > 0) sList.scrollTop += sUnder;
        else if (sItemBox.top < sListBox.top) sList.scrollTop -= sListBox.top - sItemBox.top;
    }, [sCurrentKey]);

    // The first click of a double click can scroll the list (above): the second is not for the button that comes under it.
    const handleListClick = (aEvent: React.MouseEvent<HTMLDivElement>) => {
        const sButton = (aEvent.target as Element).closest('button');
        if (aEvent.detail > 1 && sButton !== sClickedRef.current) aEvent.stopPropagation();
        else sClickedRef.current = sButton;
    };

    // Up, down, Home and End move between the list's buttons; Enter is the button's own.
    const handleListKeyDown = (aEvent: React.KeyboardEvent<HTMLDivElement>) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(aEvent.key)) return;
        const sButtons = Array.from(aEvent.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
        if (!sButtons.length) return;
        aEvent.preventDefault();
        const sAt = sButtons.indexOf(document.activeElement as HTMLButtonElement);
        const sNext =
            aEvent.key === 'Home' ? 0 : aEvent.key === 'End' ? sButtons.length - 1 : aEvent.key === 'ArrowDown' ? Math.min(sButtons.length - 1, sAt + 1) : Math.max(0, sAt - 1);
        sButtons[sNext]?.focus();
    };

    const tip = (aLabel: string) => (pMini ? { 'data-tooltip-id': TOOLTIP_ID, 'data-tooltip-content': aLabel } : {});

    const renderItem = (aItem: NavItem) => {
        const Icon = aItem.icon;
        const label = itemLabel(aItem, t);
        const sCurrent = isCurrent(aItem);
        const sOpen = isPanelOpen(aItem.panel);
        const sClass = [styles.item, sCurrent && styles.current, sOpen && styles.open].filter(Boolean).join(' ');
        return (
            <button
                key={aItem.key}
                type="button"
                className={sClass}
                onClick={() => run(aItem)}
                aria-label={label}
                aria-current={sCurrent ? 'page' : undefined}
                aria-expanded={aItem.panel ? sOpen : undefined}
                data-panel={aItem.panel}
                data-testid={aItem.opens === 'panel' ? `gnb-item-${aItem.panel}` : `nav-item-${aItem.key}`}
                {...tip(label)}
            >
                <Icon size={16} aria-hidden="true" />
                {pMini ? null : <span className={styles.label}>{label}</span>}
            </button>
        );
    };

    return (
        <nav className={pMini ? `${styles.nav} ${styles.mini}` : styles.nav} aria-label={t('workspace.menu.main.label')} data-testid="workspace-nav" data-workspace-nav="">
            <div className={styles.brand}>
                {pMini ? null : (
                    // one picture, cut into the wordmark and NEO
                    <span className={styles.logo} role="img" aria-label="Machbase Neo">
                        <i className={styles.logoWord} style={{ backgroundImage: `url(${sLogo})` }} />
                        <i className={styles.logoNeo} style={{ backgroundImage: `url(${sLogo})` }} />
                    </span>
                )}
                <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => pSetMini(!pMini)}
                    aria-label={pMini ? t('workspace.menu.expand.label') : t('workspace.menu.collapse.label')}
                    aria-pressed={pMini}
                    data-testid="workspace-nav-mini"
                    {...tip(pMini ? t('workspace.menu.expand.label') : t('workspace.menu.collapse.label'))}
                >
                    <LuPanelLeft size={16} aria-hidden="true" />
                </button>
            </div>
            <NavVersion pVersion={pServerVersion} pStatus={pNeoUpdateStatus} pMini={pMini} pTooltipId={TOOLTIP_ID} />
            <button
                ref={sFindRef}
                type="button"
                className={styles.find}
                onClick={() => setFind(true)}
                aria-label={t('workspace.menu.find.aria-label')}
                aria-haspopup="dialog"
                data-testid="workspace-nav-find-button"
                {...tip(t('workspace.menu.find.aria-label'))}
            >
                <LuSearch size={16} aria-hidden="true" />
                {pMini ? null : (
                    <>
                        <span className={styles.label}>{t('workspace.menu.find.label')}</span>
                        <kbd className={styles.kbd}>{t('workspace.menu.keys.label')}</kbd>
                    </>
                )}
            </button>
            <div className={sMore ? `${styles.listWrap} ${styles.more}` : styles.listWrap}>
                <div ref={sListRef} className={styles.list} onClickCapture={handleListClick} onKeyDown={handleListKeyDown}>
                    {NAV_GROUPS.map((aGroup, aIdx) => {
                        const sItems = aGroup.items.filter(isVisible);
                        if (!sItems.length) return null;
                        if (pMini)
                            return (
                                <Fragment key={aGroup.title}>
                                    {aIdx ? <hr className={styles.rule} /> : null}
                                    {sItems.map(renderItem)}
                                </Fragment>
                            );
                        const sFoldedNow = sFolded.has(aGroup.title);
                        return (
                            <Fragment key={aGroup.title}>
                                <button type="button" className={styles.group} onClick={() => toggleFolded(aGroup.title)} aria-expanded={!sFoldedNow}>
                                    <span>{groupLabel(aGroup, t)}</span>
                                    {sFoldedNow ? <LuChevronRight size={12} aria-hidden="true" /> : <LuChevronDown size={12} aria-hidden="true" />}
                                </button>
                                {sFoldedNow ? null : sItems.map(renderItem)}
                            </Fragment>
                        );
                    })}
                </div>
            </div>
            <Account pMini={pMini} pLoginChecked={pLoginChecked} />
            {pMini ? <Tooltip id={TOOLTIP_ID} place="right" className="tooltip-div" delayShow={700} /> : null}
            {sFind ? (
                <QuickFind
                    items={NAV_ITEMS.filter(isVisible)}
                    onRun={run}
                    onClose={() => {
                        setFind(false);
                        sFindRef.current?.focus();
                    }}
                />
            ) : null}
        </nav>
    );
};

// A login attempt changes the request session even if it fails. Only another logout restarts this timer.
let sLogoutResetTimer: ReturnType<typeof setTimeout> | undefined;

/** The account row and its menu (what the old icon column's Settings held). */
const Account = ({ pMini, pLoginChecked }: Pick<WorkspaceNavProps, 'pMini' | 'pLoginChecked'>) => {
    const { t } = useTranslation();
    const [sIsLanguageModal, setIsLanguageModal] = useState(false);
    const experiment = useExperimentEnabled();
    // The cached flag can belong to the previous session until /api/check returns.
    const showLanguageSettings = pLoginChecked && experiment;
    const sIsLight = useScheme() === 'light';
    const run = useTabTransaction();
    const sNavigate = useNavigate();
    const sLicense = useRecoilValue(gLicense);
    const { open } = useManagementTabs();
    const { disconnectWebSocket } = useWebSocket();
    const [sLicenseModal, setLicenseModal] = useState(false);
    const [sPasswordModal, setPasswordModal] = useState(false);
    const [sStatzModal, setStatzModal] = useState(false);
    const sUser = getUserName() ?? t('workspace.nav.account.label');
    const sBadge = sLicense?.licenseStatus !== BADGE_KEYWORD;

    useEffect(() => {
        if (showLanguageSettings) return;
        setIsLanguageModal(false);
        run(tx => {
            const { order, tabById } = tx.getState();
            const id = order.find(id => tabById[id]?.payload.kind === 'language');
            if (id) tx.closeTab(id, false);
        });
    }, [showLanguageSettings, run]);

    const logout = async () => {
        if (sLogoutResetTimer !== undefined) clearTimeout(sLogoutResetTimer);
        // Must be set before logOut() so any 401 on inflight requests stays silent
        setUserInitiatedLogout(true);
        sLogoutResetTimer = setTimeout(() => {
            sLogoutResetTimer = undefined;
            setUserInitiatedLogout(false);
        }, 5000);
        exitTabSession(SessionExitReason.Logout);
        logOut({ sessionAlreadyEnded: true }).catch(() => {});
        // Disconnect WebSocket before navigating to prevent "Unable to connect to server." toast
        disconnectWebSocket();
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        sNavigate('/login');
    };

    return (
        <>
            <Menu.Root className={styles.accountMenu}>
                <Menu.Trigger className={styles.accountTrigger}>
                    <button
                        type="button"
                        className={styles.account}
                        aria-haspopup="menu"
                        aria-label={`${sUser}: ${t('settings.menu.label')}`}
                        data-testid="gnb-item-SETTINGS"
                        {...(pMini ? { 'data-tooltip-id': TOOLTIP_ID, 'data-tooltip-content': `${sUser}: ${t('settings.menu.label')}` } : {})}
                    >
                        <span className={styles.accountIcon}>
                            <LuCircleUser size={16} aria-hidden="true" />
                            {sBadge && pMini ? (
                                <span className={styles.badge}>
                                    <BadgeStatus />
                                </span>
                            ) : null}
                        </span>
                        {pMini ? null : (
                            <>
                                <span className={styles.label}>{sUser}</span>
                                {sBadge ? <BadgeStatus /> : null}
                                <LuChevronsUpDown size={14} aria-hidden="true" className={styles.accountChevron} />
                            </>
                        )}
                    </button>
                </Menu.Trigger>
                {/* 8px in from the menu's edge; icons only: 8px out beside it */}
                <Menu.Content align={pMini ? 'beside' : 'left'}>
                    <Menu.Item icon={sIsLight ? <LuMoon size={16} /> : <LuSun size={16} />} onClick={() => chooseScheme(sIsLight ? 'dark' : 'light')}>
                        {sIsLight ? t('settings.theme.to-dark.label') : t('settings.theme.to-light.label')}
                    </Menu.Item>
                    <Menu.Item icon={<Key />} rightIcon={sBadge && <BadgeStatus />} onClick={() => setLicenseModal(true)}>
                        <span>{t('settings.license.label')}</span>
                    </Menu.Item>
                    <Menu.Item icon={<VscKey />} onClick={() => open('ssh-key', { name: 'SSH KEYS', code: '', savedCode: '' })}>
                        {t('settings.ssh-keys.label')}
                    </Menu.Item>
                    <Menu.Item icon={<TableHeader />} onClick={() => setStatzModal(true)}>
                        {t('settings.statz-table.label')}
                    </Menu.Item>
                    <Menu.Item icon={<RiLockPasswordLine />} onClick={() => setPasswordModal(true)}>
                        {t('settings.password.label')}
                    </Menu.Item>
                    {showLanguageSettings && <LanguageMenuItem onOpen={() => setIsLanguageModal(true)} />}
                    <Menu.Item icon={<Logout />} onClick={logout}>
                        {t('settings.logout.label')}
                    </Menu.Item>
                </Menu.Content>
                {showLanguageSettings && sIsLanguageModal && (
                    <LanguageModal
                        onClose={() => setIsLanguageModal(false)}
                        onOpenPage={() => open('language', { name: t('settings.language.label'), code: '', savedCode: '' })}
                    />
                )}
            </Menu.Root>
            {sLicenseModal ? <LicenseModal isOpen={sLicenseModal} onClose={() => setLicenseModal(false)} /> : null}
            {sPasswordModal ? <PasswordModal isOpen={sPasswordModal} onClose={() => setPasswordModal(false)} /> : null}
            {sStatzModal ? <StatzTableModal isOpen={sStatzModal} onClose={() => setStatzModal(false)} /> : null}
        </>
    );
};

export default WorkspaceNav;
