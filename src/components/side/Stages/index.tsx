import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuPlus, LuSearch } from 'react-icons/lu';
import { useRecoilState } from 'recoil';
import { formatSize } from '@/components/screens/history/historyModel';
import { StageModal } from '@/components/screens/shared/StageModal';
import { extensionOf, isSameFile, stageLabel } from '@/components/screens/stages/stageModel';
import { firstFile, useStages, type StageFolder } from '@/components/screens/stages/useStages';
import { Button, Side } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useActiveTabKind, useManagementTabs } from '@/features/tabs/runtime';
import { gStageTarget, type StageFileRef } from '@/recoil/stages';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import styles from '../Catalog/index.module.scss';

/** The stages this account sees, each with its files (#1610). The picked file opens in the screen. */
export const StagesSide = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { folders, loading, loadedAt, error, reading, reload, reloadFolder } = useStages();
    const [sTarget, setTarget] = useRecoilState(gStageTarget);
    const { open } = useManagementTabs();
    const sIsScreenOpen = useActiveTabKind() === 'stages';
    const [sQuery, setQuery] = useState('');
    const [sFolded, setFolded] = useState<ReadonlySet<string>>(new Set());
    const [sIsRegistering, setIsRegistering] = useState(false);

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    const sCurrent = sTarget ?? firstFile(folders);
    // a file another screen asked for may be in a folded stage, or far down the list
    const sList = useRef<HTMLDivElement>(null);
    const sIsListed = !!sTarget && folders.some(({ files }) => files?.some((aFile) => isSameFile(aFile, sTarget)));
    useEffect(() => {
        if (sTarget) setFolded((aFolded) => (aFolded.has(sTarget.stage) ? new Set([...aFolded].filter((aStage) => aStage !== sTarget.stage)) : aFolded));
    }, [sTarget]);
    useEffect(() => {
        if (sIsListed) sList.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' });
    }, [sTarget, sIsListed, sIsScreenOpen]);
    const sShown = folders.map((aFolder) => ({ folder: aFolder, files: (aFolder.files ?? []).filter(({ path }) => path.toLowerCase().includes(sText)) }));
    // searched for a file: a stage that has none like it steps aside, one that could not be read does not
    const sFound = sText ? sShown.filter(({ folder, files }) => files.length || folder.reason) : sShown;

    const toggle = (aStage: string) => {
        const sNext = new Set(sFolded);
        if (!sNext.delete(aStage)) sNext.add(aStage);
        setFolded(sNext);
    };
    const handlePick = ({ stage, path }: StageFileRef) => {
        setTarget({ stage, path });
        open('stages', { name: SCREEN_TITLES.stages, code: undefined, savedCode: false });
    };

    return (
        <>
            <div className={styles.search}>
                <LuSearch size={16} aria-hidden />
                <input
                    type="text"
                    value={sQuery}
                    placeholder={t('workspace.stages.search.placeholder')}
                    aria-label={t('workspace.stages.search.placeholder')}
                    data-testid="stages-search"
                    onChange={(aEvent) => setQuery(aEvent.target.value)}
                    onKeyDown={(aEvent) => aEvent.key === 'Escape' && setQuery('')}
                />
            </div>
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
                            {sFound.map(({ folder, files }) => {
                                const { stage, canRead, canWrite } = folder;
                                const sIsOpen = !!sText || !sFolded.has(stage);
                                return (
                                    <div key={stage} role="group" aria-label={t('workspace.stages.folder.aria-label', { stage })}>
                                        <Side.Item data-testid={`stages-folder-${stage}`} onClick={() => toggle(stage)}>
                                            <Side.ItemContent>
                                                <Side.ItemIcon>{icons(sIsOpen ? 'openDirectory' : 'closedDirectory')}</Side.ItemIcon>
                                                <Side.ItemText description={canRead && !canWrite ? t('workspace.shared.stage.read.label') : undefined}>
                                                    {stageLabel(stage)}
                                                </Side.ItemText>
                                            </Side.ItemContent>
                                            <Side.ItemMeta>{canRead && folder.files ? countOf(folder, t) : ''}</Side.ItemMeta>
                                            <Side.ItemArrow isOpen={sIsOpen} />
                                        </Side.Item>
                                        {!sIsOpen ? null : !canRead ? (
                                            <p className={`${styles.note} ${styles.inside}`}>{t('workspace.stages.folder.denied.message')}</p>
                                        ) : (
                                            <>
                                                <FolderNote folder={folder} onRetry={() => reloadFolder(stage)} />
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
                                                {folder.isCut ? (
                                                    <p className={`${styles.note} ${styles.inside}`}>{t('workspace.stages.folder.more.message')}</p>
                                                ) : null}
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
const FolderNote = ({ folder: { stage, files, reason, loading }, onRetry }: { folder: StageFolder; onRetry: () => void }) => {
    const { t } = useTranslation();
    return reason ? (
        <div className={styles.unread}>
            <Side.LoadError data-testid={`stages-error-${stage}`} pReason={reason} pRetrying={loading} pOnRetry={onRetry} />
        </div>
    ) : !files ? (
        <p className={`${styles.note} ${styles.inside}`} role="status">
            {loading ? t('workspace.stages.folder.loading.message') : ''}
        </p>
    ) : files.length ? null : (
        <p className={`${styles.note} ${styles.inside}`}>{t('workspace.controls.no-files.message')}</p>
    );
};
