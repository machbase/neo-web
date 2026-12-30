import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuEllipsis, LuPlus, LuSlidersHorizontal, LuTextCursorInput, LuTrash2, LuUserPlus } from 'react-icons/lu';
import { useRecoilState } from 'recoil';
import { formatSize } from '@/components/screens/history/historyModel';
import { StageModal } from '@/components/screens/shared/StageModal';
import { StageDialog, type StageAsk } from '@/components/screens/stages/StageDialogs';
import { canManageStage, extensionOf, failureText, isSameFile, stageLabel } from '@/components/screens/stages/stageModel';
import { firstFile, useStages, type StageFolder } from '@/components/screens/stages/useStages';
import { searchNote, useStageSearch, withFound } from '@/components/screens/stages/useStageSearch';
import { Button, ContextMenu, Side } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useActiveTabKind, useManagementTabs } from '@/features/tabs/runtime';
import { gStageTarget, isStageFolder, type StageFileRef } from '@/recoil/stages';
import { isCurUserEqualAdmin } from '@/utils';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { ListSearch } from '../Catalog/ListSearch';
import { useFolds } from '../Catalog/useFolds';
import styles from '../Catalog/index.module.scss';

/** The stages this account sees, each with its files (#1610). The picked stage or file opens in the screen; the arrow folds a stage. */
export const StagesSide = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { folders, loading, loadedAt, error, reading, dropped, reload, reloadFolder } = useStages();
    const [sTarget, setTarget] = useRecoilState(gStageTarget);
    const { open } = useManagementTabs();
    const sIsScreenOpen = useActiveTabKind() === 'stages';
    const [sQuery, setQuery] = useState('');
    const [sIsRegistering, setIsRegistering] = useState(false);
    const [sMenu, setMenu] = useState<{ stage: StageFolder; from: HTMLElement; x: number; y: number }>();
    const [sAsk, setAsk] = useState<StageAsk>();

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    const { isFolded, toggle, unfold } = useFolds(sText);
    const search = useStageSearch(folders.filter(({ isCut }) => isCut).map(({ stage }) => stage), sText, loadedAt);
    const sCurrent = sTarget ?? firstFile(folders);
    // a file another screen asked for may be in a folded stage, or far down the list
    const sList = useRef<HTMLDivElement>(null);
    const sIsListed = !!sTarget && folders.some(({ stage, files }) => (isStageFolder(sTarget) ? stage === sTarget.stage : files?.some((aFile) => isSameFile(aFile, sTarget))));
    useEffect(() => {
        if (sTarget) unfold(sTarget.stage);
    }, [sTarget, unfold]);
    useEffect(() => {
        if (sIsListed) sList.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' });
    }, [sTarget, sIsListed, sIsScreenOpen]);
    const sShown = folders.map((folder) => {
        const { stage, files = [], isCut } = folder;
        const sAll = sText && isCut ? withFound(files, search.found.filter((aFile) => aFile.stage === stage)) : files;
        return { folder, files: sAll.filter(({ path }) => path.toLowerCase().includes(sText)), note: isCut ? searchNote([stage], sText, search, t) : undefined };
    });
    // searched for a file: a stage that has none like it steps aside, one whose files are not all searched does not
    const sFound = sText
        ? sShown.filter(({ folder, files, note }) => files.length || folder.reason || note || (folder.loading && !folder.files))
        : sShown;
    // the row of a dropped stage had the focus, or gave it to the dialog: it goes to the one that took its place among those found
    const sSeen = useRef(dropped);
    const sNames = useRef<string[]>([]);
    useEffect(() => {
        if (dropped && dropped !== sSeen.current) {
            sSeen.current = dropped;
            const sRows = sList.current?.querySelectorAll<HTMLElement>('[role="group"] > :first-child') ?? [];
            sRows[Math.min(sNames.current.indexOf(dropped.stage), sRows.length - 1)]?.focus();
        }
        sNames.current = sFound.map(({ folder }) => folder.stage);
    });

    const handlePick = ({ stage, path }: StageFileRef) => {
        setTarget({ stage, path });
        open('stages', { name: SCREEN_TITLES.stages, code: undefined, savedCode: false });
    };

    const ask = (aKind: 'give' | 'rename' | 'mode' | 'drop') => () => {
        if (!sMenu) return;
        // the item goes with its menu: the dialog gives the focus back to what opened it
        sMenu.from.focus();
        setMenu(undefined);
        setAsk({ kind: aKind, stage: sMenu.stage });
    };

    return (
        <>
            <ListSearch
                value={sQuery}
                onChange={setQuery}
                placeholder={t('workspace.stages.search.placeholder')}
                label={t('workspace.stages.search.placeholder')}
                data-testid="stages-search"
            />
            <Side.Container data-testid="stages-side">
                <Side.Section>
                    <Side.HeaderActions>
                        <Button.Group>
                            {/* a server that cannot list stages has nowhere to register one */}
                            {loadedAt === undefined && error ? null : (
                                <Button
                                    // its tooltip goes with the press: under the dialog it would stay
                                    key={String(sIsRegistering)}
                                    size="side"
                                    variant="ghost"
                                    icon={<LuPlus size={16} />}
                                    isToolTip
                                    toolTipContent={t('workspace.stages.register.label')}
                                    aria-label={t('workspace.stages.register.label')}
                                    data-testid="stages-register"
                                    onClick={() => setIsRegistering(true)}
                                />
                            )}
                            <Side.Refresh data-testid="stages-refresh" pLoading={reading} onClick={() => void reload()} />
                        </Button.Group>
                    </Side.HeaderActions>
                    <Side.State
                        data-testid="stages-load-error"
                        pLoading={loading}
                        pError={error}
                        pLoadedAt={loadedAt}
                        pIsEmpty={folders.length === 0}
                        pEmpty={t('workspace.stages.empty-list.message')}
                        pOnRetry={() => void reload()}
                    />
                    <Side.List>
                        <div ref={sList}>
                            {sFound.map(({ folder, files, note }) => {
                                const { stage, canRead, isWritable } = folder;
                                const sCanManage = canManageStage(stage);
                                const sIsOpen = !isFolded(stage);
                                return (
                                    <div key={stage} role="group" aria-label={t('workspace.stages.folder.aria-label', { stage })}>
                                        <Side.Item
                                            data-testid={`stages-folder-${stage}`}
                                            className={sCanManage ? styles.managed : undefined}
                                            active={sIsScreenOpen && !!sCurrent && isStageFolder(sCurrent) && sCurrent.stage === stage}
                                            onClick={() => {
                                                unfold(stage);
                                                handlePick({ stage, path: '' });
                                            }}
                                            onContextMenu={(aEvent) => {
                                                if (!sCanManage) return;
                                                aEvent.preventDefault();
                                                setMenu({ stage: folder, from: aEvent.currentTarget, x: aEvent.clientX, y: aEvent.clientY });
                                            }}
                                        >
                                            <Side.ItemContent>
                                                <Side.ItemIcon>{icons(sIsOpen ? 'openDirectory' : 'closedDirectory')}</Side.ItemIcon>
                                                <Side.ItemText description={canRead && !isWritable ? t('workspace.shared.stage.read.label') : undefined}>
                                                    {stageLabel(stage)}
                                                </Side.ItemText>
                                            </Side.ItemContent>
                                            <Side.ItemMeta className={styles.count}>{canRead && folder.files ? countOf(folder, t) : ''}</Side.ItemMeta>
                                            {sCanManage ? (
                                                <Side.ItemAction tooltip={sMenu ? undefined : t('workspace.stages.menu.aria-label', { stage: stageLabel(stage) })}>
                                                    <Button
                                                        size="side"
                                                        variant="ghost"
                                                        className={styles.menu}
                                                        icon={<LuEllipsis size={16} />}
                                                        aria-label={t('workspace.stages.menu.aria-label', { stage: stageLabel(stage) })}
                                                        aria-haspopup="menu"
                                                        data-testid={`stages-menu-${stage}`}
                                                        onClick={(aEvent) => {
                                                            aEvent.stopPropagation();
                                                            const { left, bottom } = aEvent.currentTarget.getBoundingClientRect();
                                                            setMenu({ stage: folder, from: aEvent.currentTarget, x: left, y: bottom + 2 });
                                                        }}
                                                    />
                                                </Side.ItemAction>
                                            ) : null}
                                            <Side.ItemArrow isOpen={sIsOpen} onToggle={() => toggle(stage)} />
                                        </Side.Item>
                                        {!sIsOpen ? null : !canRead ? (
                                            <p className={`${styles.note} ${styles.inside}`}>{t('workspace.stages.folder.denied.message')}</p>
                                        ) : (
                                            <>
                                                <FolderNote folder={folder} onRetry={() => reloadFolder(stage)} onDrop={sCanManage ? () => setAsk({ kind: 'drop', stage: folder }) : undefined} />
                                                {files.map((aFile) => (
                                                    <Side.Item
                                                        key={aFile.path}
                                                        depth={1}
                                                        data-testid={`stages-file-${stage}/${aFile.path}`}
                                                        active={sIsScreenOpen && isSameFile(aFile, sCurrent)}
                                                        onClick={() => handlePick(aFile)}
                                                    >
                                                        <Side.ItemContent>
                                                            <Side.ItemIcon>{icons(extensionOf(aFile.path))}</Side.ItemIcon>
                                                            <Side.ItemText description={`${formatSize(aFile.size)} · ${shortTime(aFile.modified)}`}>
                                                                {aFile.path}
                                                            </Side.ItemText>
                                                        </Side.ItemContent>
                                                    </Side.Item>
                                                ))}
                                                {note ? <p className={`${styles.note} ${styles.inside}`}>{note}</p> : null}
                                            </>
                                        )}
                                    </div>
                                );
                            })}
                            {folders.length > 0 && sFound.length === 0 ? <p className={styles.none}>{t('workspace.stages.no-match.message')}</p> : null}
                        </div>
                    </Side.List>
                </Side.Section>
            </Side.Container>
            {sMenu ? (
                <ContextMenu isOpen position={{ x: sMenu.x, y: sMenu.y }} onClose={() => setMenu(undefined)} data-testid="stages-menu">
                    <ContextMenu.Item onClick={ask('give')} data-testid="stages-menu-give">
                        <LuUserPlus size={14} />
                        <span>{t('workspace.stages.give.label')}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Item onClick={ask('rename')} data-testid="stages-menu-rename">
                        <LuTextCursorInput size={14} />
                        <span>{t('workspace.stages.rename.label')}</span>
                    </ContextMenu.Item>
                    {isCurUserEqualAdmin() ? (
                        <ContextMenu.Item onClick={ask('mode')} data-testid="stages-menu-mode">
                            <LuSlidersHorizontal size={14} />
                            <span>{t('workspace.stages.mode.label')}</span>
                        </ContextMenu.Item>
                    ) : null}
                    <hr className={styles.rule} />
                    <ContextMenu.Item onClick={ask('drop')} data-testid="stages-menu-drop">
                        <LuTrash2 size={14} />
                        <span>{t('workspace.stages.drop.label')}</span>
                    </ContextMenu.Item>
                </ContextMenu>
            ) : null}
            {sAsk ? <StageDialog ask={sAsk} onClose={() => setAsk(undefined)} /> : null}
            {sIsRegistering ? (
                <StageModal
                    pOnClose={() => setIsRegistering(false)}
                    pOnDone={() => {
                        setIsRegistering(false);
                        void reload();
                    }}
                />
            ) : null}
        </>
    );
};

const countOf = ({ files = [], isCut }: StageFolder, t: TFunction) =>
    t('workspace.stages.folder.count.label', { count: files.length, countText: `${files.length}${isCut ? '+' : ''}` });

/** Why a stage has no files under it: being read, not readable, or empty. */
const FolderNote = ({ folder: { stage, folder, files, reason, unanswered, loading }, onRetry, onDrop }: { folder: StageFolder; onRetry: () => void; onDrop?: () => void }) => {
    const { t } = useTranslation();
    const sReason = reason && failureText({ reason, unanswered }, t);
    return sReason ? (
        <div className={styles.unread}>
            <Side.LoadError
                data-testid={`stages-error-${stage}`}
                pReason={folder ? `${folder} · ${sReason}` : sReason}
                pRetrying={loading}
                pOnRetry={onRetry}
                pAction={onDrop && { label: t('workspace.stages.drop.label'), onClick: onDrop, 'data-testid': `stages-error-${stage}-drop` }}
            />
        </div>
    ) : !files ? (
        <p className={`${styles.note} ${styles.inside}`} role="status">
            {loading ? t('workspace.stages.folder.loading.message') : ''}
        </p>
    ) : files.length ? null : (
        <p className={`${styles.note} ${styles.inside}`}>{t('workspace.controls.no-files.message')}</p>
    );
};
