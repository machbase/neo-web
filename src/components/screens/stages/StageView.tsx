import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Fragment, useEffect, useRef, useState } from 'react';
import { LuFolder, LuFolderSearch, LuRefreshCw, LuTextCursorInput, LuTriangleAlert, LuUserPlus, LuUsers } from 'react-icons/lu';
import { useSetRecoilState } from 'recoil';
import { listStageGrants, listStageLevel, type StageGrant, type StageLevel } from '@/api/repository/stages';
import { Button, Screen } from '@/design-system/components';
import { gStageTarget } from '@/recoil/stages';
import { isCurUserEqualAdmin } from '@/utils';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { answered, useRead, type Read } from '../catalog/useRead';
import { formatSize } from '../history/historyModel';
import { MonitorTabs } from '../monitor/MonitorTabs';
import { Waiting } from '../shared/Waiting';
import { DropStageButton } from './DropStageModal';
import { modeKey, permissionKey, StageDialog, type StageAsk } from './StageDialogs';
import { canManageStage, extensionOf, failureText, stageLabel } from './stageModel';
import { StageUnreadText } from './StageUnreadText';
import { useStages, type StageFolder } from './useStages';
import catalog from '../catalog/Catalog.module.scss';
import shared from '../shared/Shared.module.scss';
import styles from './StageView.module.scss';

// A stage itself (#1610): what it is, whose, what this account may do with it, and what is in it a folder at a time. Drawn
// as the mockup (neo-web-1610-시안소스/v3, stg.js sgPg). SYS and its owner see who else was given it, too.

export interface StageViewProps {
    stage: StageFolder;
    /** The folder of it that is shown: `''`, or one with a slash at its end. */
    path: string;
}

type Tab = 'files' | 'accounts';

/** For one stage: another is another one of these. */
export const StageView = ({ stage: sStage, path }: StageViewProps) => {
    const { t } = useTranslation();
    const { loadedAt, granted } = useStages();
    const { stage } = sStage;
    const [sTab, setTab] = useState<Tab>('files');
    const [sAsk, setAsk] = useState<StageAsk>();
    const sCanManage = canManageStage(stage);
    // read again with the list, and when a permission of the stage was changed
    const sChanged = granted?.stage === stage ? granted.at : 0;
    const grants = useRead(`${loadedAt} ${sChanged}`, () => answered(listStageGrants(stage)));
    const sSeen = useRef(sChanged);
    useEffect(() => {
        if (sChanged && sChanged !== sSeen.current) setTab('accounts');
        sSeen.current = sChanged;
    }, [sChanged]);
    // what was pressed may be gone with the line it was on: the focus goes to the tab the lines are under
    useEffect(() => {
        if (sSeen.current && document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="stage-view-tab-accounts"]')?.focus();
    }, [grants.data]);
    const sAccounts = new Set(grants.data?.map(({ grantee }) => grantee)).size;

    return (
        <Screen.Root className={shared.titled} data-testid="screen-stages">
            <div className={`${catalog.pane} ${styles.view}`}>
                <Screen.Header
                    title={stageLabel(stage)}
                    actions={
                        sCanManage ? (
                            <>
                                <Button
                                    variant="secondary"
                                    className={catalog.button}
                                    icon={<LuTextCursorInput size={15} />}
                                    onClick={() => setAsk({ kind: 'rename', stage: sStage })}
                                    data-testid="stage-rename"
                                >
                                    {t('workspace.stages.rename.label')}
                                </Button>
                                <DropStageButton stage={stage} onClick={() => setAsk({ kind: 'drop', stage: sStage })} />
                            </>
                        ) : undefined
                    }
                />
                <StageInfo stage={sStage} grants={grants.data} onChangeMode={() => setAsk({ kind: 'mode', stage: sStage })} />
                {sCanManage ? (
                    <MonitorTabs
                        label={t('workspace.stages.tab.aria-label')}
                        tabs={[
                            { value: 'files', label: t('workspace.stages.tab.files.label') },
                            { value: 'accounts', label: [t('workspace.stages.tab.accounts.label'), sAccounts || ''].join(' ').trim() },
                        ]}
                        value={sTab}
                        onPick={setTab}
                        testId="stage-view-tab"
                    />
                ) : null}
                <div className={styles.box}>
                    {sCanManage && sTab === 'accounts' ? (
                        <Accounts stage={sStage} grants={grants} onAsk={setAsk} />
                    ) : (
                        <Level key={path} stage={sStage} path={path} readKey={String(loadedAt)} />
                    )}
                </div>
            </div>
            {sAsk ? <StageDialog ask={sAsk} onClose={() => setAsk(undefined)} /> : null}
        </Screen.Root>
    );
};

const StageInfo = ({ stage: sStage, grants = [], onChangeMode }: { stage: StageFolder; grants?: readonly StageGrant[]; onChangeMode: () => void }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { stage, owner, comment, isWritable, canRead, canWrite, createdAt, folder } = sStage;
    const sIsMine = stageLabel(stage) !== stage;
    const sCanManage = canManageStage(stage);
    const permissions = () => {
        if (sCanManage)
            return (
                <span>
                    {(isWritable ? (['READ', 'WRITE'] as const) : (['READ'] as const)).map((aOne) => t(permissionKey(aOne))).join(', ')}
                    <small>{t(sIsMine ? 'workspace.stages.info.owner.label' : 'workspace.stages.info.sys.label')}</small>
                </span>
            );
        // until it is known who gave them, or when that could not be read: what the list says of them
        if (!grants.length)
            return (
                <span>
                    {[canRead && 'READ', canWrite && 'WRITE']
                        .filter((aOne) => aOne === 'READ' || aOne === 'WRITE')
                        .map((aOne) => t(permissionKey(aOne)))
                        .join(', ')}
                </span>
            );
        return grants.map(({ permission, grantor, at }) => (
            <span key={`${permission} ${grantor}`}>
                {t(permissionKey(permission))}
                <small>
                    {[
                        t('workspace.stages.info.given.label', { account: grantor, time: shortTime(at) }),
                        ...(permission === 'WRITE' && !isWritable ? [t('workspace.stages.info.not-now.label')] : []),
                    ].join(' · ')}
                </small>
            </span>
        ));
    };
    return (
        <section className={styles.info} aria-label={t('workspace.stages.info.aria-label')} data-testid="stage-info">
            <p className={comment ? undefined : styles.quiet}>{comment || t('workspace.stages.info.none.message')}</p>
            <dl>
                <div>
                    <dt>{t('workspace.stages.info.owner.label')}</dt>
                    <dd>{owner}</dd>
                </div>
                <div>
                    <dt>{t('workspace.stages.info.permissions.label')}</dt>
                    <dd className={styles.lines}>{permissions()}</dd>
                </div>
                <div>
                    <dt>{t('workspace.stages.info.mode.label')}</dt>
                    <dd>
                        {t(modeKey(isWritable))}
                        {isCurUserEqualAdmin() ? (
                            <button type="button" className={catalog.link} onClick={onChangeMode} aria-label={t('workspace.stages.mode.label')} data-testid="stage-mode">
                                {t('workspace.stages.mode.change.label')}
                            </button>
                        ) : null}
                    </dd>
                </div>
                <div>
                    <dt>{t('workspace.stages.info.registered.label')}</dt>
                    <dd>{shortTime(createdAt)}</dd>
                </div>
                {folder ? (
                    <div className={styles.folder}>
                        <dt>{t('workspace.stages.info.folder.label')}</dt>
                        <dd>
                            <span className={catalog.mono} title={folder}>
                                {folder}
                            </span>
                        </dd>
                    </div>
                ) : null}
            </dl>
        </section>
    );
};

const countText = (aFolders: number, aFiles: number, t: TFunction) =>
    [aFolders && t('workspace.stages.level.folders.label', { count: aFolders }), aFiles && t('workspace.stages.level.files.label', { count: aFiles })]
        .filter(Boolean)
        .join(', ');

/** What is right in one folder of the stage. */
const Level = ({ stage: sStage, path, readKey }: StageViewProps & { readKey: string }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const setTarget = useSetRecoilState(gStageTarget);
    const { reload, recheck, recheckOnRefusal } = useStages();
    const { stage, owner, canRead, folder } = sStage;
    const read = useRead(canRead ? readKey : null, () => recheckOnRefusal({ stage, path }, answered(listStageLevel(stage, path))));
    const { error, reason, loading } = read;
    /** What was listed after the first part, for as long as that is on screen. */
    const [sNext, setNext] = useState<{ first?: StageLevel; level?: StageLevel; isReading?: boolean; failure?: string }>({});
    const sRest = sNext.first === read.data ? sNext : {};
    const data = sRest.level ?? read.data;
    const showMore = async () => {
        const first = read.data;
        if (!first || !data || sRest.isReading) return;
        setNext({ first, level: data, isReading: true });
        const sResult = await listStageLevel(stage, path, data.folders.length + data.files.length).catch(() => undefined);
        if (sResult && !sResult.ok && !sResult.unanswered) await recheck({ stage, path });
        setNext((aNow) => {
            // read again meanwhile, or cancelled with its session
            if (aNow.first !== first) return aNow;
            if (!sResult?.ok) return { first, level: data, failure: sResult && failureText(sResult, t) };
            const { folders, files, isCut } = sResult.data;
            const sSeen = new Set([...data.folders, ...data.files.map((aFile) => aFile.path)]);
            return {
                first,
                level: {
                    folders: [...data.folders, ...folders.filter((aPath) => !sSeen.has(aPath))],
                    files: [...data.files, ...files.filter((aFile) => !sSeen.has(aFile.path))],
                    isCut,
                },
            };
        });
    };
    const show = (aPath: string) => setTarget({ stage, path: aPath });

    if (!canRead)
        return (
            <Screen.State variant="denied" title={t('workspace.stages.level.write-only.title')}>
                {owner === 'SYS' ? t('workspace.stages.level.write-only-sys.body') : t('workspace.stages.level.write-only.body', { owner })}
            </Screen.State>
        );
    if (error)
        return (
            <Screen.State
                variant="error"
                icon={<LuTriangleAlert size={22} />}
                title={t('workspace.stages.level.unread.title')}
                actions={
                    <Button loading={loading} icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                        {t('new-board.try-again.label')}
                    </Button>
                }
            >
                <StageUnreadText folder={{ stage, reason, unanswered: !reason }} />
            </Screen.State>
        );
    if (!data) return <Waiting label={t('workspace.controls.loading.label')} />;
    const { folders, files, isCut, isMissing } = data;
    if (isMissing)
        return (
            <Screen.State
                variant="empty"
                icon={<LuFolderSearch size={22} />}
                title={t('workspace.stages.level.missing.title')}
                actions={<Button onClick={() => show('')}>{t('workspace.stages.level.back.label')}</Button>}
            >
                {t('workspace.stages.level.missing.body', { folder: path })}
            </Screen.State>
        );
    const sParts = path.split('/').filter(Boolean);
    const sCrumbs = sParts.length ? (
        <nav className={styles.crumbs} aria-label={t('workspace.stages.level.aria-label')}>
            <button type="button" className={catalog.link} onClick={() => show('')}>
                {stageLabel(stage)}
            </button>
            {sParts.map((aPart, i) => (
                <Fragment key={i}>
                    <i aria-hidden>/</i>
                    {i < sParts.length - 1 ? (
                        <button type="button" className={catalog.link} onClick={() => show(`${sParts.slice(0, i + 1).join('/')}/`)}>
                            {aPart}
                        </button>
                    ) : (
                        <b aria-current="true">{aPart}</b>
                    )}
                </Fragment>
            ))}
        </nav>
    ) : null;
    if (!folders.length && !files.length)
        return (
            <>
                {sCrumbs}
                <Screen.State
                    variant="empty"
                    icon={<LuFolder size={22} />}
                    title={t('workspace.stages.folder-empty.title')}
                    actions={
                        <Button loading={loading} icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                            {t('dashboard-controls.refresh.label')}
                        </Button>
                    }
                >
                    {folder ? t('workspace.stages.folder-empty.body', { folder: `${folder.replace(/\/$/, '')}/${path}`.replace(/\/$/, '') }) : t('workspace.stages.level.empty.body')}
                </Screen.State>
            </>
        );
    const nameOf = (aPath: string) => aPath.slice(path.length).replace(/\/$/, '');
    const row = (aPath: string, aIcon: string, aFormat: string, aSize?: string, aTime?: string) => (
        <tr key={aPath}>
            <td>
                <button type="button" className={styles.name} onClick={() => show(aPath)} data-testid={`stage-level-${aPath}`}>
                    <i aria-hidden>{icons(aIcon)}</i>
                    <span title={nameOf(aPath)}>{nameOf(aPath)}</span>
                </button>
            </td>
            <td>{aFormat}</td>
            <td className={catalog.number}>{aSize ?? <span className={styles.quiet}>–</span>}</td>
            <td>{aTime ?? <span className={styles.quiet}>–</span>}</td>
        </tr>
    );
    return (
        <>
            {sCrumbs}
            <div className={`${catalog.flow} ${styles.table} ${styles.level}`} data-testid="stage-level">
                <table>
                    <thead>
                        <tr>
                            <th>{t('common.name.label')}</th>
                            <th>{t('workspace.stages.fact.format.label')}</th>
                            <th className={catalog.number}>{t('workspace.stages.fact.size.label')}</th>
                            <th>{t('workspace.stages.level.modified.label')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {folders.map((aPath) => row(aPath, 'closedDirectory', t('workspace.stages.level.folder.label')))}
                        {files.map(({ path: aPath, format, size, modified }) =>
                            row(aPath, extensionOf(aPath), format ?? (extensionOf(aPath).toUpperCase() || '–'), formatSize(size), shortTime(modified)),
                        )}
                    </tbody>
                </table>
            </div>
            <footer className={catalog.foot}>
                <span>{countText(folders.length, files.length, t)}</span>
                {isCut ? (
                    <Button variant="secondary" size="sm" className={catalog.button} loading={sRest.isReading} onClick={() => void showMore()} data-testid="stage-level-more">
                        {t('workspace.stages.level.more.label')}
                    </Button>
                ) : null}
                {sRest.failure ? (
                    <span className={styles.more} role="alert">
                        {t('workspace.stages.level.more.error')} {sRest.failure}
                    </span>
                ) : null}
            </footer>
        </>
    );
};

/** Who was given what on the stage: a line for each permission, an account's lines together. */
const Accounts = ({ stage: sStage, grants, onAsk }: { stage: StageFolder; grants: Read<StageGrant[]>; onAsk: (aAsk: StageAsk) => void }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { owner, isWritable } = sStage;
    const { data, error, reason, loading, reload } = grants;
    if (error)
        return (
            <Screen.State
                variant="error"
                icon={<LuTriangleAlert size={22} />}
                title={t('workspace.stages.grants.error')}
                actions={
                    <Button loading={loading} icon={<LuRefreshCw size={15} />} onClick={reload}>
                        {t('new-board.try-again.label')}
                    </Button>
                }
            >
                {reason ?? t('workspace.stages.no-answer.hint')}
            </Screen.State>
        );
    if (!data) return <Waiting label={t('workspace.controls.loading.label')} />;
    const sGive = (
        <Button
            variant="secondary"
            className={catalog.button}
            icon={<LuUserPlus size={15} />}
            onClick={() => onAsk({ kind: 'give', stage: sStage })}
            data-testid="stage-give"
        >
            {t('workspace.stages.give.label')}
        </Button>
    );
    if (!data.length)
        return (
            <Screen.State variant="empty" icon={<LuUsers size={22} />} title={t('workspace.stages.grants.empty.title')} actions={sGive}>
                {owner === 'SYS' ? t('workspace.stages.grants.empty-sys.body') : t('workspace.stages.grants.empty.body', { owner })}
            </Screen.State>
        );
    return (
        <>
            <div className={styles.bar}>
                <span>{t('workspace.stages.grants.scope.message')}</span>
                {sGive}
            </div>
            <div className={`${catalog.flow} ${styles.table} ${styles.accounts}`} data-testid="stage-grants">
                <table>
                    <thead>
                        <tr>
                            <th>{t('workspace.stages.grants.account.label')}</th>
                            <th>{t('workspace.stages.grants.permission.label')}</th>
                            <th>{t('workspace.stages.grants.grantor.label')}</th>
                            <th>{t('workspace.stages.grants.at.label')}</th>
                            <th aria-label={t('workspace.stages.revoke.label')} />
                        </tr>
                    </thead>
                    <tbody>
                        {data.map((aGrant, i) => {
                            const { grantee, permission, grantor, at } = aGrant;
                            const sIsSecond = data[i - 1]?.grantee === grantee;
                            const sHasSecond = data[i + 1]?.grantee === grantee;
                            return (
                                <tr key={`${grantee} ${permission} ${grantor}`} className={sHasSecond ? styles.joined : undefined}>
                                    <td>{sIsSecond ? <span className={styles.unseen}>{grantee}</span> : <b>{grantee}</b>}</td>
                                    <td>
                                        {t(permissionKey(permission))}
                                        {permission === 'WRITE' && !isWritable ? <small>{t('workspace.stages.info.not-now.label')}</small> : null}
                                    </td>
                                    <td>{grantor}</td>
                                    <td>{shortTime(at)}</td>
                                    <td className={catalog.number}>
                                        <button
                                            type="button"
                                            className={catalog.link}
                                            aria-label={t(permission === 'READ' ? 'workspace.stages.revoke.read.aria-label' : 'workspace.stages.revoke.write.aria-label', {
                                                account: grantee,
                                            })}
                                            onClick={() => onAsk({ kind: 'revoke', stage: sStage, grant: aGrant, keepsOther: sIsSecond || sHasSecond })}
                                            data-testid={`stage-revoke-${grantee}-${permission}`}
                                        >
                                            {t('workspace.stages.revoke.label')}
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </>
    );
};
