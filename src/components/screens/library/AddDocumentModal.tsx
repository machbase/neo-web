import type { TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSearch } from 'react-icons/lu';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands, useTabsRuntimeStore, type GBoardListType } from '@/features/tabs/runtime';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import icons from '@/utils/icons';
import { formatCount } from '../history/historyModel';
import { docLinkOf } from './docTab';
import { canSaveTab, kindIcon, kindName, NEW_KINDS, suggestName, tabSummary } from './documentKinds';
import { AddDocumentDialog, useAddDocument, type AddSource } from './useAddDocument';
import { useLibrary } from './useLibrary';
import { useNewDocument } from './useNewDocument';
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

/**
 * Adds to My workspace: a blank document of a kind, or an open tab. A tab is picked from a list, and its name with it. A name that is there already
 * takes it as that document's next version.
 */
export const AddDocumentModal = ({ workspace, onClose }: { /** The workspace it is offered. */ workspace?: string; onClose: () => void }) => {
    const { t } = useTranslation();
    const read = useReadTabsTransaction();
    const openSqlEditor = useOpenSqlEditor();
    const { open } = useManagementTabs();
    const { loadedAt, reload } = useLibrary();
    const sListRef = useRef<HTMLDivElement>(null);
    const [sBoards] = useState(() => read.getBoards().filter(canAddTab));
    const sTabs = sBoards.map((aTab) => tabRow(aTab, t));
    const [sPicked, setPicked] = useState<Row | undefined>(() => sTabs.find((aRow) => aRow.key === read.getSelectedTabId()) ?? sTabs[0]);
    const [sQuery, setQuery] = useState('');
    const add = useAddDocument({ source: sPicked, workspace, onClose });

    const blank = useNewDocument(onClose);

    const choose = (aRow: Row | undefined) => {
        setPicked(aRow);
        add.reset();
    };

    useEffect(() => {
        // opened over an editor, the list may not have been read yet
        if (loadedAt === undefined) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sText = sQuery.trim().toLowerCase();
    const search = (aText: string) =>
        sTabs.filter((aRow) => `${aRow.name}\n${aRow.detail}\n${aRow.note}`.toLowerCase().includes(aText.trim().toLowerCase()));
    const sRows = search(sQuery);
    const sShown = sRows.slice(0, SHOWN_ROWS);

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

    /** The dialog gives way to where there is something to start from. */
    const leaveFor = (aLabel: string, aOpen: () => void, aTestId: string) => (
        <button
            type="button"
            className={list.link}
            onClick={() => {
                onClose();
                aOpen();
            }}
            data-testid={aTestId}
        >
            {t(aLabel)}
        </button>
    );
    const none = () =>
        sText ? (
            <p>{t('workspace.library.add.no-match.message')}</p>
        ) : (
            <p>
                {t('workspace.library.add.no-tabs.message')} {leaveFor('workspace.open-sql.label', openSqlEditor, 'library-add-open-sql')}
                {' · '}
                {leaveFor(
                    'workspace.library.add.show-stages.label',
                    () => open('stages', { name: SCREEN_TITLES.stages, code: undefined, savedCode: false }),
                    'library-add-show-stages',
                )}
            </p>
        );

    if (blank.dialog) return blank.dialog;
    return (
        <AddDocumentDialog add={add} isWide onClose={onClose} className={list.dialog} ground={dialog.ground}>
            <section className={styles.blank} aria-label={t('workspace.library.new.blank.title')}>
                <h4>{t('workspace.library.new.blank.title')}</h4>
                <div>
                    {NEW_KINDS.map((aKind) => (
                        <button
                            key={aKind}
                            type="button"
                            disabled={blank.isBusy || add.isSaving}
                            onClick={() => void blank.create(aKind, add.choice.isNew ? workspace : add.choice.value)}
                            data-testid={`library-new-${aKind}`}
                        >
                            <i aria-hidden>{icons(kindIcon(aKind))}</i>
                            {kindName(aKind, t)}
                        </button>
                    ))}
                </div>
            </section>
            <h4 className={styles.tabs}>{t('workspace.library.add.tabs.label')}</h4>
            <div className={list.head}>
                <label className={list.search}>
                    <LuSearch size={16} aria-hidden />
                    <input
                        type="text"
                        value={sQuery}
                        placeholder={t('workspace.library.add.search-tabs.placeholder')}
                        aria-label={t('workspace.library.add.search-tabs.placeholder')}
                        onChange={(aEvent) => handleSearch(aEvent.target.value)}
                        data-testid="library-add-search"
                    />
                </label>
            </div>
            <div
                className={`${list.list} ${styles.list} ${sTabs.length ? '' : styles.none}`}
                role="radiogroup"
                aria-label={t('workspace.library.add.tabs.label')}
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
            </div>
        </AddDocumentDialog>
    );
};
