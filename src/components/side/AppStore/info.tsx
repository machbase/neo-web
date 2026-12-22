import { formatRelativeTime } from '@/utils/relativeTime';
import { useTranslation } from 'react-i18next';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import './info.scss';
import { LuFlipVertical, LuScale } from 'react-icons/lu';
import { Page, SplitPane, Pane, Button } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { SlStar } from 'react-icons/sl';
import { VscBook, VscHome, VscInfo, VscRepoForked } from 'react-icons/vsc';
import moment from 'moment';
import { getPkgMarkdown } from '@/api/repository/appStore';
import { useEffect, useMemo, useState } from 'react';
import { Markdown } from '@/components/worksheet/Markdown';
import { BiLink } from '@/assets/icons/Icon';
import { Tooltip } from 'react-tooltip';
import { comparePkgVersions, stripVPrefix } from '@/utils/version/utils';
import { PkgIcon } from './PkgIcon';
import { PkgDetailActions, PkgDetailChecks } from './PkgDetailChecks';
import { typeKeysOf } from './pkgTypes';
import { pkgLogText, pkgTypeNames } from './pkgPlanText';
import type { PackageLog } from './pkgLifecycle/types';
import { defaultTarget } from './pkgPlan';
import { useCardNow, usePlanState } from './usePlanState';
import type { APP_INFO } from '@/api/repository/appStore';
import { readLocalReadme } from '@/api/repository/onpremCatalog';
import { openExternalUrl } from '@/utils/externalUrl';

export const AppInfo = ({ pCode, pIsActiveTab = true }: { pCode: any; pIsActiveTab?: boolean }) => {
    // What the page says, all of it, is about the package as the catalog has it now.
    const { t, i18n } = useTranslation();
    const appName: string = pCode?.app?.name ?? '';
    const app: APP_INFO | undefined = useCardNow(pCode?.app);

    // Scoped
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout('appStore');
    const [sReadme, setReadme] = useState<string | undefined>(undefined);
    const [sReadmeError, setReadmeError] = useState<{ key?: string; value?: string } | undefined>(undefined);
    const [sCommandResLog, setCommandResLog] = useState<PackageLog>();
    const showLog = ({ log, entries }: PackageLog) => setCommandResLog(log || entries?.length ? { log, entries } : undefined);
    // issue #1587 — the detail's version picker: the header actions and the check box both read it.
    const [sPickedVersion, setPickedVersion] = useState<string | undefined>(undefined);
    // The detail tab is reused for the next package opened: what was picked for the
    // last one must not stay picked for this one.
    useEffect(() => setPickedVersion(undefined), [appName]);

    // The version the page's button and the card go to — not just the newest there is, which
    // may not run here or may break a package that uses it (issue #1587).
    const planState = usePlanState(app);
    const target = useMemo(() => (app?.name ? defaultTarget(planState, app.installed_frontend ? 'update' : 'install', app.name) : undefined), [planState, app?.name, app?.installed_frontend]);
    const hasUpdate = !!app?.installed_frontend && !!target;

    // Surfaces a small info icon when both versions exist but cannot be SemVer-compared
    // (e.g. calendar-style "2024.01.15" vs "1.0.0"). There is no "Update available" then.
    const isUncomparable = useMemo(() => {
        if (!app?.installed_frontend) return false;
        if (!app?.installed_version || !app?.latest_version) return false;
        return comparePkgVersions(app.installed_version, app.latest_version) === null;
    }, [app?.installed_frontend, app?.installed_version, app?.latest_version]);

    const tzTimeConverter = (time?: string) => {
        if (!time) return '';
        const m = moment(time);
        if (!m.isValid()) return '';
        return formatRelativeTime(time, i18n.language);
    };
    const tzTimeFormatter = (time?: string) => {
        if (!time) return '';
        const m = moment(time);
        if (!m.isValid()) return '';
        return m.format('YYYY-MM-DD HH:mm:ss');
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };
    const getReadme = async (isCurrent: () => boolean) => {
        setReadme(undefined);
        setReadmeError(undefined);

        // issue #1452 — LOCAL FIRST, and specifically BEFORE the github guard below.
        //
        // An installed package ships its own README at /public/{name}/README.md, on
        // the same origin as the console, so on an air-gapped server that is the only
        // copy that can ever load. It is also the copy that matches the *installed*
        // version rather than the repo's default branch.
        //
        // ORDERING IS LOAD-BEARING: a package installed from a local archive may have
        // no `github` block at all, and the `!sFullName || !sBranch` guard below is an
        // early return. Moving this read after it means those packages permanently
        // show "No repository information available." instead of the README sitting
        // right there on disk.
        if (app?.installed_frontend && appName) {
            const local = await readLocalReadme(appName);
            if (!isCurrent()) return;
            if (local) {
                // NO rewriting here: the rewrite below points images at
                // raw.githubusercontent, and `readLocalReadme` has already pointed a local
                // README's own pictures at /public/{name}/ (#1577).
                setReadme(local);
                return;
            }
            // AN INSTALLED PACKAGE NEVER FETCHES A REMOTE README — the same rule as
            // its icon (`pkgIconSources`). Falling through to GitHub made this pane
            // follow the network rather than what is installed, and showed the
            // default branch's README instead of the installed version's.
            // An installed package can legitimately omit README.md. There is no remote fetch to retry.
            setReadmeError({ key: 'app-info.no-local-readme.label' });
            return;
        }

        const sFullName = app?.github?.full_name;
        const sBranch = app?.github?.default_branch;
        if (!sFullName || !sBranch) {
            setReadmeError({ key: 'app-info.no-repository.label' });
            return;
        }
        const sFullPath = `${sFullName}/${sBranch}/README.md`;
        try {
            const res: any = await getPkgMarkdown(sFullPath);
            if (!isCurrent()) return;
            if (res && String(res)) {
                const regex = new RegExp(/([/|\w||-])*\.(?:jpg|gif|png)/, 'gm');
                const ImgNameRegex = new RegExp(/(!\[\w*\])/, 'gm');
                const parsedArr = String(res).split('\n');
                // TODO - res type text | json
                const gitRawUrl = `https://raw.githubusercontent.com`;
                const updateTxt = parsedArr.map((aRow: string) => {
                    if (aRow.match(regex)) {
                        // Absolute path
                        if (aRow.toUpperCase().includes('HTTP')) return aRow;
                        const sImgRelativePath = aRow.match(regex);
                        const sImgName = aRow.match(ImgNameRegex);
                        // Relative path
                        if (sImgRelativePath && sImgName) return `${sImgName[0]}(${gitRawUrl}/${sFullName}/${sBranch}/${sImgRelativePath[0]})`;
                        // Encode BASE-64 or etc..
                        else aRow;
                    } else return aRow;
                });
                setReadme(updateTxt.join('\n'));
            } else {
                const reason = res?.data?.reason ?? res?.statusText;
                setReadmeError(reason != null ? { value: reason } : { key: 'app-info.empty-readme.label' });
            }
        } catch (e: any) {
            if (!isCurrent()) return;
            setReadmeError(e?.message ? { value: e.message } : { key: 'app-info.readme-failed.error' });
        }
    };
    useEffect(() => {
        let active = true;
        getReadme(() => active);
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pCode, app?.installed_frontend, app?.installed_version, app?.github?.full_name, app?.github?.default_branch]);
    // The log of a run stays until another package is shown: the refresh that follows the run
    // writes a new `pCode` for the same one (issue #1587).
    useEffect(() => setCommandResLog(undefined), [appName]);

    if (!app) {
        return (
            <Page>
                <Page.Header />
                <Page.Body>
                    <Page.ContentBlock pHoverNone>
                        <Page.ContentDesc>{t('pkg-version.none.label')}</Page.ContentDesc>
                    </Page.ContentBlock>
                </Page.Body>
            </Page>
        );
    }

    return (
        <>
            <Page data-testid="package-detail">
                <SplitPane sashRender={() => Resizer()} split={isVertical ? 'vertical' : 'horizontal'} sizes={sGroupWidth} onChange={setGroupWidth}>
                    <Pane minSize={400}>
                        <Page.Header />
                        <Page.Body>
                            <Page.ContentBlock pHoverNone pSticky>
                                <Page.DpRow>
                                    <div className="app-store-item-info">
                                        <PkgIcon
                                            className="app-store-item-info-thumb"
                                            pName={app?.name}
                                            pIcon={app?.icon}
                                            pInstalled={!!app?.installed_frontend}
                                            pInstalledIcon={app?.installed_icon}
                                            pInstalledVersion={app?.installed_version}
                                        />
                                        <div className="app-store-item-info-contents">
                                            {/* TITLE & VERSION */}
                                            <Page.DpRow>
                                                <Page.ContentTitle>{app?.name ?? ''}</Page.ContentTitle>
                                                <div className="app-store-item-info-contents-top-version">
                                                    <span>
                                                        {app?.installed_frontend && app?.installed_version
                                                            ? `v${stripVPrefix(app.installed_version)}`
                                                            : target ?? app?.latest_version
                                                            ? `v${stripVPrefix(target ?? app?.latest_version ?? '')}`
                                                            : t('common.unavailable.label')}
                                                    </span>
                                                </div>
                                                {isUncomparable && (
                                                    <>
                                                        <VscInfo
                                                            className="app-store-version-uncomparable-icon"
                                                            data-tooltip-id="pkg-version-uncomparable"
                                                            style={{ marginLeft: 4, fontSize: 12, opacity: 0.7, cursor: 'help' }}
                                                        />
                                                        <Tooltip id="pkg-version-uncomparable" content={t('app-info.version-not-comparable.label')} />
                                                    </>
                                                )}
                                                {hasUpdate && (
                                                    <div className="app-store-item-info-contents-top-update">
                                                        <span>{t('pkg-version.update-available.label')}</span>
                                                    </div>
                                                )}
                                            </Page.DpRow>
                                            {/* DESC */}
                                            <Page.ContentDesc>{app?.github?.description ?? ''}</Page.ContentDesc>
                                            {/* issue #1587 — what the package is (neoTypes) */}
                                            {app && (
                                                <Page.ContentDesc>
                                                    <span data-testid="package-types">
                                                        {t('pkg-type.detail.label', { types: pkgTypeNames(typeKeysOf(app), t) })}
                                                    </span>
                                                </Page.ContentDesc>
                                            )}
                                            {/* ORGANIZ & PUBS TIME */}
                                            <div style={{ display: 'flex', alignItems: 'center', marginRight: '8px' }}>
                                                <Page.ContentDesc>
                                                    <div className="pkg-published-time-tooltip">
                                                        {t('app-info.published.label', { time: app?.published_at ? tzTimeConverter(app?.published_at) : '' })}
                                                    </div>
                                                    <Tooltip anchorSelect={`.pkg-published-time-tooltip`} content={tzTimeFormatter(app?.published_at)} />
                                                </Page.ContentDesc>
                                            </div>
                                            {/* DOCS */}
                                            {app?.docs && (
                                                <div style={{ display: 'flex', alignItems: 'center', marginTop: '4px', lineHeight: 1 }}>
                                                    <VscBook style={{ marginRight: '4px', minWidth: '14px', minHeight: '14px', flexShrink: 0 }} />
                                                    <a
                                                        onClick={() =>
                                                            openExternalUrl(
                                                                (app.docs ?? '').replace(
                                                                    /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(.+)$/,
                                                                    'https://github.com/$1/$2/blob/$3'
                                                                )
                                                            )
                                                        }
                                                        style={{ fontSize: '13px', cursor: 'pointer' }}
                                                    >
                                                        {t('app-info.documentation.label')}
                                                    </a>
                                                </div>
                                            )}
                                        </div>
                                        {/* issue #1587 — the version picker and its action, at the header's right end */}
                                        {app && (
                                            <PkgDetailActions
                                                app={app}
                                                picked={sPickedVersion}
                                                onPick={setPickedVersion}
                                                onFinished={showLog}
                                            />
                                        )}
                                    </div>
                                </Page.DpRow>
                                <div style={{ display: 'flex', flexDirection: 'row', marginTop: '8px', width: '100%', overflow: 'hidden' }}>
                                    {/* PUBLISHED BY */}
                                    {app?.github?.organization && (
                                        <div style={{ display: 'flex', alignItems: 'center', marginRight: '8px', overflow: 'hidden', minWidth: 0 }}>
                                            <Page.ContentText pContent={t('app-info.published-by.label', { name: app.github.organization })} pWrap />
                                        </div>
                                    )}
                                    {/* HOMEPAGE */}
                                    {app?.github?.homepage && (
                                        <div style={{ display: 'flex', alignItems: 'center', marginRight: '8px', overflow: 'hidden', minWidth: 0, flex: 1 }}>
                                            <VscHome style={{ marginRight: '4px', minWidth: '14px', minHeight: '14px', flexShrink: 0 }} />
                                            <a
                                                onClick={() => openExternalUrl(app.github.homepage)}
                                                style={{
                                                    fontSize: '13px',
                                                    overflow: 'hidden',
                                                    whiteSpace: 'nowrap',
                                                    textOverflow: 'ellipsis',
                                                    cursor: 'pointer',
                                                    minWidth: 0,
                                                }}
                                            >
                                                {app.github.homepage}
                                            </a>
                                        </div>
                                    )}
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'row', marginTop: '8px', width: '100%', flexWrap: 'wrap', gap: '8px' }}>
                                    {/* GIT PAGE */}
                                    {app?.github?.full_name && app?.github?.full_name !== '' && (
                                        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'hidden', minWidth: 0 }}>
                                            <BiLink style={{ marginRight: '4px', minWidth: '14px', minHeight: '14px', flexShrink: 0 }} />
                                            <a
                                                onClick={() => openExternalUrl('https://github.com/' + app?.github?.full_name)}
                                                style={{
                                                    fontSize: '13px',
                                                    overflow: 'hidden',
                                                    whiteSpace: 'nowrap',
                                                    textOverflow: 'ellipsis',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {'https://github.com/' + app?.github?.full_name}
                                            </a>
                                        </div>
                                    )}
                                    {/* LICENSE */}
                                    {app?.github?.license?.name && app?.github?.license?.name !== '' && (
                                        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'hidden', minWidth: 0 }}>
                                            <LuScale style={{ marginRight: '4px', minWidth: '14px', minHeight: '14px', flexShrink: 0 }} />
                                            <a
                                                onClick={() => openExternalUrl(app?.github?.license?.url)}
                                                style={{
                                                    fontSize: '13px',
                                                    overflow: 'hidden',
                                                    whiteSpace: 'nowrap',
                                                    textOverflow: 'ellipsis',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {app?.github?.license?.name}
                                            </a>
                                        </div>
                                    )}
                                    {/* STAR */}
                                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexShrink: 0 }}>
                                        <SlStar style={{ marginRight: '4px', minWidth: '14px', minHeight: '14px' }} />
                                        <Page.ContentText pContent={String(app?.github?.stargazers_count ?? 0)} />
                                    </div>
                                    {/* FORKS COUNT */}
                                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexShrink: 0 }}>
                                        <VscRepoForked style={{ marginRight: '4px', minWidth: '14px', minHeight: '14px' }} />
                                        <Page.ContentText pContent={t('app-info.forks.label', { count: String(app?.github?.forks_count) })} />
                                    </div>
                                </div>
                                {/* issue #1587 — the checks for the version in the picker */}
                                {app && (
                                    <PkgDetailChecks app={app} picked={sPickedVersion} onFinished={showLog} />
                                )}
                                <Page.Space />
                                <Page.Hr />
                            </Page.ContentBlock>
                            {sReadmeError && (sReadmeError.key || sReadmeError.value) ? (
                                <Page.ContentBlock pHoverNone>
                                    <Page.ContentDesc>{sReadmeError.key ? t(sReadmeError.key) : sReadmeError.value}</Page.ContentDesc>
                                </Page.ContentBlock>
                            ) : (
                                <Markdown pIdx={1} pContents={sReadme ?? ''} pType="mrk" isActiveTab={pIsActiveTab} />
                            )}
                        </Page.Body>
                    </Pane>
                    <Pane>
                        <Page.Header>
                            <div />
                            <Button.Group>
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    active={isVertical}
                                    isToolTip
                                    toolTipContent={t('backup-ui.vertical.label')}
                                    icon={<LuFlipVertical size={16} style={{ transform: 'rotate(90deg)' }} />}
                                    onClick={() => setIsVertical(true)}
                                />
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    active={!isVertical}
                                    isToolTip
                                    toolTipContent={t('backup-ui.horizontal.label')}
                                    icon={<LuFlipVertical size={16} />}
                                    onClick={() => setIsVertical(false)}
                                />
                            </Button.Group>
                        </Page.Header>
                        <Page.Body>
                            {sCommandResLog && (
                                <Page.ContentBlock>
                                    <div style={{ display: 'flex' }}>
                                        <pre style={{ width: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            {pkgLogText(sCommandResLog, t)}
                                        </pre>
                                    </div>
                                </Page.ContentBlock>
                            )}
                        </Page.Body>
                    </Pane>
                </SplitPane>
            </Page>
        </>
    );
};
