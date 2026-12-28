import type { TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSearch } from 'react-icons/lu';
import { listStageFiles, type StageFile, type StageFiles, type StageResult } from '@/api/repository/stages';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { useReadTabsTransaction, useTabRuntimeCommands, useTabsRuntimeStore, type GBoardListType } from '@/features/tabs/runtime';
import { TaggedText } from '@/i18n/TaggedText';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { formatCount, formatSize } from '../history/historyModel';
import { failureText } from '../stages/stageModel';
import { StageModal } from '../shared/StageModal';
import { docLinkOf } from './docTab';
import { canSaveTab, suggestName, tabSummary } from './documentKinds';
import { AddDocumentDialog, useAddDocument, type AddSource } from './useAddDocument';
import { useLibrary } from './useLibrary';
import dialog from '../shared/Dialog.module.scss';
import list from '../shared/PickList.module.scss';
import styles from './AddDocumentModal.module.scss';

/** Rows drawn at once: the rest is found by searching. */
const SHOWN_ROWS = 200;

/** A new SQL editor tab: where a document starts. */
export const useOpenSqlEditor = () => {
    const { commands: store } = useTabsRuntimeStore();
    const commands = useTabRuntimeCommands();
    return () => {
        const sId = store.openTab({ kind: 'new' });
        commands.updateBoards((aBoards) =>
            aBoards.map((aBoard) =>
                aBoard.id === sId ? ({ ...aBoard, ...newBoardFields({ type: 'sql', label: 'SQL' }), id: aBoard.id } as typeof aBoard) : aBoard,
            ),
        );
    };
};

/** An open tab with something to keep: one that holds a document as it was saved has nothing. */
export const canAddTab = (aBoard: GBoardListType) => canSaveTab(aBoard) && !(docLinkOf(aBoard) && isBoardSaved(aBoard));

type Source = 'tabs' | 'stages';
interface Row extends AddSource {
    icon: string;
    name: string;
    detail: string;
    note: string;
}

const tabRow = (aTab: GBoardListType, t: TFunction): Row => {
    const sLink = docLinkOf(aTab);
    return {
        key: aTab.id,
        icon: aTab.type,
        name: aTab.name,
        detail: tabSummary(aTab, t),
        note: sLink ? t('workspace.library.add.edited.hint', { version: sLink.version }) : t('workspace.library.add.unsaved.hint'),
        title: suggestName(aTab),
        tab: aTab,
    };
};
const fileRow = (aFile: StageFile, aTime: (aAt: number) => string): Row => {
    const sName = aFile.path.slice(aFile.path.lastIndexOf('/') + 1);
    return {
        key: `${aFile.stage}/${aFile.path}`,
        icon: sName.slice(sName.lastIndexOf('.') + 1),
        name: aFile.path,
        detail: `${aFile.stage} · ${formatSize(aFile.size)} · ${aTime(aFile.modified)}`,
        note: aFile.format,
        title: `${sName.replace(/\..*$/, '') || sName}.sql`,
        file: aFile,
    };
};

/**
 * Adds to My workspace: an open tab, or the query that reads a file of a stage. One is picked from a list, and
 * its name with it. A name that is there already takes it as that document's next version.
 */
export const AddDocumentModal = ({ onClose }: { onClose: () => void }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const read = useReadTabsTransaction();
    const openSqlEditor = useOpenSqlEditor();
    const { loadedAt, reload } = useLibrary();
    const sListRef = useRef<HTMLDivElement>(null);
    const [sBoards] = useState(() => read.getBoards().filter(canAddTab));
    const sTabs = sBoards.map((aTab) => tabRow(aTab, t));
    const [sStages, setStages] = useState<StageResult<StageFiles>>();
    const [sSource, setSource] = useState<Source>(sTabs.length ? 'tabs' : 'stages');
    const [sPicked, setPicked] = useState<Row | undefined>(() => sTabs.find((aRow) => aRow.key === read.getSelectedTabId()) ?? sTabs[0]);
    const [sQuery, setQuery] = useState('');
    const [sIsStaging, setIsStaging] = useState(false);
    const add = useAddDocument({ source: sPicked, onClose });

    const choose = (aRow: Row | undefined) => {
        setPicked(aRow);
        add.reset();
    };

    const sIsLive = useRef(true);
    const loadStages = async () => {
        setStages(undefined);
        const sResult = await listStageFiles().catch(() => undefined);
        if (!sResult || !sIsLive.current) return;
        setStages(sResult);
        return sResult;
    };
    useEffect(() => {
        sIsLive.current = true;
        // opened over an editor, the list may not have been read yet
        if (loadedAt === undefined) void reload();
        void loadStages().then((aResult) => {
            // with no tab to add, the files are what is shown
            if (!sTabs.length && aResult?.ok && aResult.data.files.length) choose(fileRow(aResult.data.files[0], shortTime));
        });
        return () => {
            sIsLive.current = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sFiles = sStages?.ok ? sStages.data.files.map((aFile) => fileRow(aFile, shortTime)) : [];
    const sIsStages = sSource === 'stages';
    const sText = sQuery.trim().toLowerCase();
    const search = (aText: string) =>
        (sIsStages ? sFiles : sTabs).filter((aRow) => `${aRow.name}\n${aRow.detail}\n${aRow.note}`.toLowerCase().includes(aText.trim().toLowerCase()));
    const sRows = search(sQuery);
    const sShown = sRows.slice(0, SHOWN_ROWS);

    const handleSource = (aSource: Source) => {
        if (aSource === sSource) return;
        setSource(aSource);
        setQuery('');
        choose((aSource === 'stages' ? sFiles : sTabs)[0]);
    };

    /** What is added is always in sight: with its row gone, the first one left is picked. A row that stays keeps the name typed for it. */
    const handleSearch = (aText: string) => {
        setQuery(aText);
        const sLeft = search(aText).slice(0, SHOWN_ROWS);
        if (!sPicked || !sLeft.some(({ key }) => key === sPicked.key)) choose(sLeft[0]);
    };

    /** Up and Down pick the row before and after, as in any list of radio buttons. */
    const handleListKey = (aEvent: React.KeyboardEvent) => {
        const sStep = aEvent.key === 'ArrowDown' ? 1 : aEvent.key === 'ArrowUp' ? -1 : 0;
        if (!sStep || !sShown.length) return;
        aEvent.preventDefault();
        const sNext = Math.min(sShown.length - 1, Math.max(0, sShown.findIndex((aRow) => aRow.key === sPicked?.key) + sStep));
        choose(sShown[sNext]);
        sListRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[sNext]?.focus();
    };

    if (sIsStaging)
        return (
            <StageModal
                pOnClose={() => setIsStaging(false)}
                pOnDone={() => {
                    setIsStaging(false);
                    void loadStages();
                }}
            />
        );

    const none = () => {
        if (sIsStages && !sStages) return <p role="status">{t('workspace.library.add.loading.message')}</p>;
        if (sIsStages && sStages && !sStages.ok)
            return (
                <p role="alert">
                    {t('workspace.library.add.stages-unusable.error')} <span>{failureText(sStages, t)}</span>
                </p>
            );
        if (sText) return <p>{t('workspace.library.add.no-match.message')}</p>;
        if (sIsStages) return <p>{t('workspace.library.add.no-files.message')}</p>;
        return (
            <p>
                {t('workspace.library.add.no-tabs.message')}{' '}
                <button
                    type="button"
                    className={list.link}
                    onClick={() => {
                        onClose();
                        openSqlEditor();
                    }}
                >
                    {t('workspace.open-sql.label')}
                </button>
            </p>
        );
    };

    const sUnread = sStages?.ok ? sStages.data.unread : [];
    const sCut = sStages?.ok ? sStages.data.cut : [];

    return (
        <AddDocumentDialog add={add} isWide onClose={onClose} className={list.dialog} ground={dialog.ground}>
            <div className={list.head}>
                <div className={`${list.segment} ${styles.segment}`} role="group" aria-label={t('workspace.library.add.sources.aria-label')}>
                    {(
                        [
                            ['tabs', 'workspace.library.add.tabs.label', sTabs.length],
                            ['stages', 'workspace.library.add.stages.label', sStages?.ok ? sFiles.length : ''],
                        ] as const
                    ).map(([aSource, aLabel, aCount]) => (
                        <button
                            key={aSource}
                            type="button"
                            aria-pressed={aSource === sSource}
                            onClick={() => handleSource(aSource)}
                            data-testid={`library-add-${aSource}`}
                        >
                            {t(aLabel)} <span>{aCount}</span>
                        </button>
                    ))}
                </div>
                <label className={list.search}>
                    <LuSearch size={16} aria-hidden />
                    <input
                        type="text"
                        value={sQuery}
                        placeholder={t(sIsStages ? 'workspace.library.add.search-stages.placeholder' : 'workspace.library.add.search-tabs.placeholder')}
                        aria-label={t(sIsStages ? 'workspace.library.add.search-stages.placeholder' : 'workspace.library.add.search-tabs.placeholder')}
                        onChange={(aEvent) => handleSearch(aEvent.target.value)}
                        data-testid="library-add-search"
                    />
                </label>
            </div>
            <div
                className={`${list.list} ${styles.list}`}
                role="radiogroup"
                aria-label={t(sIsStages ? 'workspace.library.add.stages.label' : 'workspace.library.add.tabs.label')}
                ref={sListRef}
                onKeyDown={handleListKey}
                data-testid="library-add-list"
            >
                {sShown.map((aRow, aIndex) => {
                    const sIsPicked = aRow.key === sPicked?.key;
                    return (
                        <button
                            key={aRow.key}
                            type="button"
                            role="radio"
                            aria-checked={sIsPicked}
                            tabIndex={sIsPicked || (aIndex === 0 && !sShown.some((aOther) => aOther.key === sPicked?.key)) ? 0 : -1}
                            autoFocus={sIsPicked}
                            onClick={() => choose(aRow)}
                            data-testid={`library-add-row-${aRow.key}`}
                        >
                            <i aria-hidden>{icons(aRow.icon)}</i>
                            <span>
                                <b title={aRow.name}>{aRow.name}</b>
                                <em>{aRow.detail}</em>
                            </span>
                            <small>{aRow.note}</small>
                        </button>
                    );
                })}
                {sShown.length === 0 ? none() : null}
                {sRows.length > sShown.length ? (
                    <p>{t('workspace.library.add.more.message', { countText: formatCount(sRows.length - sShown.length) })}</p>
                ) : null}
                {sIsStages && sCut.length ? <p>{t('workspace.library.add.cut.message', { stages: sCut.join(', ') })}</p> : null}
                {sIsStages
                    ? sUnread.map(({ stage, ...failure }) => (
                          <p key={stage} role="alert">
                              {t('workspace.library.add.unlisted.error', { stage })} <span>{failureText(failure, t)}</span>
                          </p>
                      ))
                    : null}
            </div>
            {sIsStages && sStages?.ok ? (
                <p className={list.note}>
                    <TaggedText
                        i18nKey="workspace.library.add.folder.hint"
                        values={{}}
                        components={{
                            stage: <button type="button" className={list.link} onClick={() => setIsStaging(true)} data-testid="library-add-stage" />,
                        }}
                    />
                </p>
            ) : null}
        </AddDocumentDialog>
    );
};
