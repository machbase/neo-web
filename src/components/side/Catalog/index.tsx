import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { LuDatabase, LuFileText, LuFilter, LuUser } from 'react-icons/lu';
import {
    findCatalogColumns,
    isSameCatalogTable,
    LOG_AXIS,
    readBaseAxes,
    readExtent,
    type CatalogAxis,
    type CatalogExtent,
    type CatalogTable,
} from '@/api/repository/catalog';
import { formatAgo, formatCount, formatPlace } from '@/components/screens/catalog/catalogModel';
import { useCatalogTables } from '@/components/screens/catalog/useCatalogTables';
import { useRead } from '@/components/screens/catalog/useRead';
import { formatSize } from '@/components/screens/history/historyModel';
import { extensionOf, isSameFile, stageLabel } from '@/components/screens/stages/stageModel';
import { useStages, type StageFolder } from '@/components/screens/stages/useStages';
import { searchNote, useStageSearch, withFound } from '@/components/screens/stages/useStageSearch';
import { HighlightedName } from '@/components/side/DBExplorer/HighlightedName';
import { TableTypeFilterMenu } from '@/components/side/DBExplorer/TableTypeFilterMenu';
import { TableTypeIcon } from '@/components/side/DBExplorer/TableTypeIcon';
import { formatRowCount } from '@/components/side/DBExplorer/utils';
import { Side } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useActiveTabKind, useManagementTabs } from '@/features/tabs/runtime';
import useDebounce from '@/hooks/useDebounce';
import { getUserName } from '@/utils';
import type { StageEntry } from '@/api/repository/stages';
import type { StageFileRef } from '@/recoil/stages';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { ListSearch } from './ListSearch';
import { byType, inTreeOrder, treeTypeOf } from './treeOrder';
import { useFolds } from './useFolds';
import styles from './index.module.scss';

/** Stage files among the table types to filter by. */
const FILES = 'stage file';
const keyOf = ({ databaseId, id }: CatalogTable) => `${databaseId}:${id}`;

// what folds: the two sections, and in them a database, an account's tables in it, a stage
const DATABASES = 'databases';
const STAGES = 'stages';
const databaseFold = (aDatabase: string) => `db:${aDatabase}`;
const userFold = (aDatabase: string, aUser: string) => `user:${aDatabase}.${aUser}`;
const stageFold = (aStage: string) => `stage:${aStage}`;
const foldsOver = ({ database, user }: CatalogTable) => [DATABASES, databaseFold(database), userFold(database, user)];
const foldsOverFile = ({ stage }: StageFileRef) => [STAGES, stageFold(stage)];

const FOLDS_KEY = 'neo.catalog.folds';
/** The pick whose groups were opened last: folded over it afterwards, they stay so. */
let sLastPick: object | undefined;

/**
 * The tables this account sees, as a tree of their databases and accounts, and under them the files of the stages it can
 * read (#1610). The picked one opens in the screen.
 */
export const CatalogSide = () => {
    const { t } = useTranslation();
    const { tables, loading, loadedAt, error, target, current, file, pick, pickFile, reload } = useCatalogTables();
    // a server without stages, or one that could not list them, only has no group of them here: Stages says why
    const { folders, reading, loadedAt: stagesLoadedAt, reload: reloadStages } = useStages();
    const { open } = useManagementTabs();
    const sIsScreenOpen = useActiveTabKind() === 'catalog';
    const [sQuery, setQuery] = useState('');
    const [sAsked, setAsked] = useState('');
    const [sHidden, setHidden] = useState<ReadonlySet<string>>(new Set());
    const [sMenu, setMenu] = useState<{ x: number; y: number }>();
    const sAxes = useRead(loadedAt === undefined ? null : String(loadedAt), readBaseAxes);

    const handleRefresh = useCallback(() => {
        void reload();
        void reloadStages();
    }, [reload, reloadStages]);
    useEffect(handleRefresh, [handleRefresh]);

    const sText = sQuery.trim();
    const sLower = sText.toLowerCase();
    const isLike = (...aNames: string[]) => aNames.some((aName) => aName.toLowerCase().includes(sLower));
    useDebounce([sText], () => setAsked(sText), 250);
    const sColumns = useRead(sAsked ? sAsked : null, () => findCatalogColumns(sAsked));
    // as in the Database tree
    const sOrdered = inTreeOrder(tables);
    const sMatched = sOrdered.filter((aTable) => !sText || isLike(aTable.name, aTable.user, aTable.database) || !!sColumns.data?.has(keyOf(aTable)));
    const sFound = sMatched.filter(({ kind }) => !sHidden.has(kind));
    // in the order they have with nothing left out
    const sDatabases = new Map<string, Map<string, CatalogTable[]>>();
    for (const { database, user } of sOrdered) {
        if (!sDatabases.has(database)) sDatabases.set(database, new Map());
        sDatabases.get(database)!.set(user, []);
    }
    for (const aTable of sFound) sDatabases.get(aTable.database)!.get(aTable.user)!.push(aTable);
    const sKinds = [...new Set(tables.map(({ kind }) => kind))].sort(byType);
    const search = useStageSearch(folders.filter(({ isCut }) => isCut).map(({ stage }) => stage), sLower, stagesLoadedAt);
    const sFolders = folders
        .filter(({ canRead }) => canRead)
        .map((folder) => {
            const { stage, files: sRead = [], isCut } = folder;
            const all = sRead.filter(({ format }) => format);
            const sSearched = sText && isCut ? withFound(all, search.found.filter((aFile) => aFile.stage === stage && aFile.format)) : all;
            return {
                folder,
                all,
                files: sSearched.filter(({ path, format }) => isLike(path, stageLabel(stage), format ?? '')),
                note: isCut ? searchNote([stage], sText, search, t) : undefined,
            };
        });
    const sAllFiles = sFolders.flatMap(({ all }) => all);
    const sFiles = sHidden.has(FILES) ? [] : sFolders.flatMap(({ files }) => files);
    // a stage whose files are not all here to be searched stays
    const sShownFolders = sHidden.has(FILES)
        ? []
        : sFolders.filter(
              ({ folder, all, files, note }) =>
                  files.length || folder.reason || note || (folder.loading && !folder.files) || (!sText && !all.length),
          );
    const sPlaceholder = sAllFiles.length ? t('workspace.catalog.list-search-files.placeholder') : t('workspace.catalog.list-search.placeholder');

    const sOptions = [
        ...sKinds.map((aKind) => ({
            type: treeTypeOf(aKind),
            count: sMatched.filter(({ kind }) => kind === aKind).length,
            checked: !sHidden.has(aKind),
            disabled: false,
        })),
        ...(sAllFiles.length
            ? [
                  {
                      type: FILES,
                      label: t('workspace.catalog.stage-files.label'),
                      icon: <LuFileText size={16} className={styles.file} />,
                      count: sFolders.reduce((aSum, { files }) => aSum + files.length, 0),
                      checked: !sHidden.has(FILES),
                      disabled: false,
                  },
              ]
            : []),
    ];
    const sLeftOut = sOptions.filter(({ checked }) => !checked).map(({ type }) => type);
    // another account's tables start folded
    const sMe = String(getUserName() ?? '').toUpperCase();
    const isOthers = useCallback((aFold: string) => aFold.startsWith('user:') && aFold.slice(aFold.lastIndexOf('.') + 1).toUpperCase() !== sMe, [sMe]);
    const sIsNarrowed = !!sText || sLeftOut.length > 0;
    const { isFolded, toggle: toggleFold, unfold } = useFolds(sIsNarrowed ? JSON.stringify([sText, sLeftOut]) : '', `${FOLDS_KEY}.${sMe}`, isOthers);
    // one asked for by another screen may be in a folded group
    const sPick = file ?? target ?? undefined;
    useEffect(() => {
        const sFolds = file ? foldsOverFile(file) : target && current ? foldsOver(current) : undefined;
        if (!sPick || !sFolds || sPick === sLastPick) return;
        sLastPick = sPick;
        unfold(...sFolds);
    }, [sPick, file, target, current, unfold]);
    const foldProps = (aFold: string) => ({ isOpen: !isFolded(aFold), onToggle: () => toggleFold(aFold) });

    const toggle = (aKind: string) => {
        const sNext = new Set(sHidden);
        if (!sNext.delete(aKind)) sNext.add(aKind);
        setHidden(sNext);
    };
    const handlePick = (aPick: () => void, aFolds: string[]) => {
        aPick();
        // the one that is open already is no other target: its groups open here
        unfold(...aFolds);
        open('catalog', { name: SCREEN_TITLES.catalog, code: undefined, savedCode: false });
    };

    return (
        <>
            <ListSearch
                value={sQuery}
                onChange={setQuery}
                placeholder={sPlaceholder}
                label={sAllFiles.length ? t('workspace.catalog.list-search-files.aria-label') : sPlaceholder}
                data-testid="catalog-search"
            >
                <button
                    type="button"
                    className={sLeftOut.length ? styles.on : undefined}
                    aria-label={t('workspace.catalog.type-filter.label')}
                    title={t('workspace.catalog.type-filter.label')}
                    aria-haspopup="menu"
                    aria-expanded={!!sMenu}
                    data-testid="catalog-type-filter"
                    onClick={(aEvent) => {
                        const { left, bottom } = aEvent.currentTarget.getBoundingClientRect();
                        setMenu(sMenu ? undefined : { x: left, y: bottom + 4 });
                    }}
                >
                    <LuFilter size={16} />
                </button>
            </ListSearch>
            <TableTypeFilterMenu
                pIsOpen={!!sMenu}
                pPosition={sMenu ?? { x: 0, y: 0 }}
                pDbName={t('workspace.catalog.tables.label')}
                pOptions={sOptions}
                pOnToggle={(aType) => toggle(sKinds.find((aKind) => treeTypeOf(aKind) === aType) ?? aType)}
                pOnSelectAll={() => setHidden(new Set())}
                pOnClear={() => setHidden(new Set([...sKinds, ...(sAllFiles.length ? [FILES] : [])]))}
                pOnReset={() => setHidden(new Set())}
                pOnClose={() => setMenu(undefined)}
            />
            <Side.Container data-testid="catalog-side">
                <Side.Section>
                    <Side.HeaderActions>
                        <Side.Refresh data-testid="catalog-refresh" pLoading={loading || reading} onClick={handleRefresh} />
                    </Side.HeaderActions>
                    <Side.State
                        data-testid="catalog-load-error"
                        pLoading={loading}
                        pError={error}
                        pLoadedAt={loadedAt}
                        pIsEmpty={tables.length === 0}
                        pEmpty={t('workspace.catalog.no-tables.message')}
                        pOnRetry={() => void reload()}
                    />
                    <Side.List>
                        {sFound.length ? (
                            <Section name={t('workspace.catalog.databases.label')} {...foldProps(DATABASES)}>
                                {[...sDatabases].map(([aDatabase, aUsers]) => {
                                    const sCount = [...aUsers.values()].reduce((aSum, aTables) => aSum + aTables.length, 0);
                                    const sFold = foldProps(databaseFold(aDatabase));
                                    return sCount ? (
                                        <Fragment key={aDatabase}>
                                            <Branch
                                                data-testid={`catalog-db-${aDatabase}`}
                                                icon={<LuDatabase size={16} />}
                                                name={<HighlightedName pText={aDatabase} pQuery={sLower} />}
                                                count={sIsNarrowed ? `${sCount}/${tables.filter(({ database }) => database === aDatabase).length}` : String(sCount)}
                                                {...sFold}
                                            />
                                            {sFold.isOpen
                                                ? [...aUsers].map(([aUser, aTables]) => {
                                                      const sUserFold = foldProps(userFold(aDatabase, aUser));
                                                      return aTables.length ? (
                                                          <Fragment key={aUser}>
                                                              <Branch
                                                                  data-testid={`catalog-user-${aDatabase}.${aUser}`}
                                                                  depth={1}
                                                                  icon={<LuUser size={16} />}
                                                                  name={<HighlightedName pText={aUser} pQuery={sLower} />}
                                                                  {...sUserFold}
                                                              />
                                                              {sUserFold.isOpen
                                                                  ? aTables.map((aTable) => (
                                                                        <TableRow
                                                                            key={keyOf(aTable)}
                                                                            table={aTable}
                                                                            query={sLower}
                                                                            axis={aTable.kind === 'LOG' ? LOG_AXIS : sAxes.data?.get(keyOf(aTable))}
                                                                            // a tag table's last value needs its base column's name
                                                                            version={aTable.kind === 'TAG' && !sAxes.data ? undefined : loadedAt}
                                                                            active={sIsScreenOpen && !file && !!current && isSameCatalogTable(aTable, current)}
                                                                            onPick={(aPicked) => handlePick(() => pick(aPicked), foldsOver(aPicked))}
                                                                        />
                                                                    ))
                                                                  : null}
                                                          </Fragment>
                                                      ) : null;
                                                  })
                                                : null}
                                        </Fragment>
                                    ) : null;
                                })}
                            </Section>
                        ) : null}
                        {sShownFolders.length ? (
                            <Section name={t('workspace.nav.stages.label')} {...foldProps(STAGES)} data-testid="catalog-stage-files">
                                {sShownFolders.map(({ folder, all, files, note }) => {
                                    const { stage, isCut } = folder;
                                    const sFold = foldProps(stageFold(stage));
                                    const sTotal = `${all.length}${isCut ? '+' : ''}`;
                                    return (
                                        <Fragment key={stage}>
                                            <Branch
                                                data-testid={`catalog-stage-${stage}`}
                                                icon={icons(sFold.isOpen ? 'openDirectory' : 'closedDirectory')}
                                                name={<HighlightedName pText={stageLabel(stage)} pQuery={sLower} />}
                                                count={
                                                    !folder.files
                                                        ? undefined
                                                        : sText
                                                          ? `${files.length}/${sTotal}`
                                                          : t('workspace.stages.folder.count.label', { count: all.length, countText: sTotal })
                                                }
                                                {...sFold}
                                            />
                                            {sFold.isOpen ? (
                                                <StageFiles
                                                    folder={folder}
                                                    note={note}
                                                    hasFiles={all.length > 0}
                                                    files={files}
                                                    query={sLower}
                                                    isActive={(aFile) => sIsScreenOpen && isSameFile(aFile, file)}
                                                    onPick={(aFile) => handlePick(() => pickFile(aFile), foldsOverFile(aFile))}
                                                />
                                            ) : null}
                                        </Fragment>
                                    );
                                })}
                            </Section>
                        ) : null}
                        {tables.length + sAllFiles.length > 0 && sFound.length + sFiles.length === 0 ? (
                            <p className={styles.none}>
                                {sColumns.loading
                                    ? t('workspace.catalog.searching.message')
                                    : sAllFiles.length
                                      ? t('workspace.catalog.no-list-match.message')
                                      : t('workspace.catalog.no-tables-match.message')}
                            </p>
                        ) : null}
                    </Side.List>
                </Side.Section>
            </Side.Container>
        </>
    );
};

interface FoldProps {
    isOpen: boolean;
    onToggle: () => void;
    'data-testid'?: string;
}

const Section = ({ name, isOpen, onToggle, children, 'data-testid': testId }: FoldProps & { name: string; children: ReactNode }) => (
    <div role="group" aria-label={name} data-testid={testId}>
        <div className={styles.group}>
            <Side.Collapse pCollapseState={isOpen} pCallback={onToggle}>
                <span>{name}</span>
            </Side.Collapse>
        </div>
        {isOpen ? children : null}
    </div>
);

/** A row of the tree that others are under. */
const Branch = ({ icon, name, count, depth, isOpen, onToggle, 'data-testid': testId }: FoldProps & { icon: ReactNode; name: ReactNode; count?: string; depth?: number }) => (
    <Side.Item data-testid={testId} depth={depth} onClick={onToggle}>
        <Side.ItemContent>
            <Side.ItemIcon>{icon}</Side.ItemIcon>
            <Side.ItemText>{name}</Side.ItemText>
        </Side.ItemContent>
        {count === undefined ? null : <Side.ItemMeta>{count}</Side.ItemMeta>}
        <Side.ItemArrow isOpen={isOpen} />
    </Side.Item>
);

interface StageFilesProps {
    folder: StageFolder;
    /** What to know of its files that are not listed. */
    note?: string;
    /** It has files that can be opened here, found or not. */
    hasFiles: boolean;
    files: readonly StageEntry[];
    query: string;
    isActive: (aFile: StageFileRef) => boolean;
    onPick: (aFile: StageFileRef) => void;
}

/** What is under a stage: its files, and what to know when they are not all there. */
const StageFiles = ({ folder: { stage, files: aRead, reason, loading }, note, hasFiles, files, query, isActive, onPick }: StageFilesProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const sNote = reason
        ? t('workspace.catalog.stage-files.error', { stage: stageLabel(stage) })
        : !aRead
          ? loading
              ? t('workspace.stages.folder.loading.message')
              : undefined
          : hasFiles
            ? undefined
            : aRead.length
              ? t('workspace.catalog.no-openable-files.message')
              : t('workspace.controls.no-files.message');
    return (
        <>
            {sNote ? (
                <p className={`${styles.note} ${styles.inside}`} title={reason}>
                    {sNote}
                </p>
            ) : null}
            {files.map((aFile) => (
                <Side.Item key={aFile.path} depth={1} data-testid={`catalog-file-${stage}/${aFile.path}`} active={isActive(aFile)} onClick={() => onPick(aFile)}>
                    <Side.ItemContent>
                        <Side.ItemIcon>{icons(extensionOf(aFile.path))}</Side.ItemIcon>
                        <Side.ItemText description={`${formatSize(aFile.size)} · ${shortTime(aFile.modified)}`}>
                            <HighlightedName pText={aFile.path} pQuery={query} />
                        </Side.ItemText>
                    </Side.ItemContent>
                </Side.Item>
            ))}
            {note ? <p className={`${styles.note} ${styles.inside}`}>{note}</p> : null}
        </>
    );
};

interface TableRowProps {
    table: CatalogTable;
    query: string;
    axis?: CatalogAxis;
    version?: number;
    active: boolean;
    onPick: (aTable: CatalogTable) => void;
}

/** A table and, once its row has come into view, how many rows it has; when the last one came is in its tooltip. */
const TableRow = ({ table, query, axis, version, active, onPick }: TableRowProps) => {
    const { t } = useTranslation();
    const sBox = useRef<HTMLDivElement>(null);
    const [sIsSeen, setIsSeen] = useState(false);
    useEffect(() => {
        const sObserver = new IntersectionObserver((aEntries) => aEntries.some(({ isIntersecting }) => isIntersecting) && setIsSeen(true));
        sObserver.observe(sBox.current!);
        return () => sObserver.disconnect();
    }, []);
    // counting a view runs it
    const canCount = table.readable && table.kind !== 'VIEW';
    const { data, error } = useRead(sIsSeen && canCount && version !== undefined ? String(version) : null, () => readExtent(table, axis));
    const sState = !table.readable
        ? t('workspace.catalog.not-readable.hint')
        : table.kind === 'VIEW'
          ? t('workspace.catalog.view-runs.hint')
          : error
            ? t('workspace.catalog.count.error')
            : data && describe(data, axis, t);
    const sKind = t('db-tree.table-info.label', { type: table.kind, privilege: '' }).trim();
    return (
        <div ref={sBox}>
            <Side.Item
                data-testid={`catalog-item-${table.name}`}
                depth={2}
                active={active}
                tooltip={`${table.database}.${table.user}.${table.name}\n${[sKind, sState].filter(Boolean).join(' · ')}`}
                onClick={() => onPick(table)}
            >
                <Side.ItemContent>
                    <Side.ItemIcon>
                        <TableTypeIcon pType={treeTypeOf(table.kind)} />
                    </Side.ItemIcon>
                    <Side.ItemText>
                        <HighlightedName pText={table.name} pQuery={query} />
                    </Side.ItemText>
                </Side.ItemContent>
                {data ? <Side.ItemMeta>{formatRowCount(data.rows)}</Side.ItemMeta> : null}
            </Side.Item>
        </div>
    );
};

const describe = ({ rows, range }: CatalogExtent, aAxis: CatalogAxis | undefined, t: TFunction) => {
    const sRows = t('workspace.controls.table-rows.label', { count: rows, countText: formatCount(rows) });
    if (!range || !aAxis) return sRows;
    return `${sRows} · ${
        aAxis.kind === 'time'
            ? t('workspace.catalog.last-value.hint', { time: formatAgo(range[1], Date.now()) })
            : t('workspace.catalog.up-to.hint', { value: formatPlace('distance', range[1]) })
    }`;
};
