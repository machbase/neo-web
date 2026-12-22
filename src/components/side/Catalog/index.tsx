import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LuFilter, LuSearch } from 'react-icons/lu';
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
import { useStages } from '@/components/screens/stages/useStages';
import { TableTypeFilterMenu } from '@/components/side/DBExplorer/TableTypeFilterMenu';
import { TableTypeIcon } from '@/components/side/DBExplorer/TableTypeIcon';
import { formatRowCount } from '@/components/side/DBExplorer/utils';
import { Side } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useActiveTabKind, useManagementTabs } from '@/features/tabs/runtime';
import useDebounce from '@/hooks/useDebounce';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import styles from './index.module.scss';

const ICONS: Partial<Record<CatalogTable['kind'], string>> = { KV: 'keyValue' };
const iconOf = (aKind: CatalogTable['kind']) => ICONS[aKind] ?? aKind.toLowerCase();
/** Stage files among the table types to filter by. */
const FILES = 'stage file';
const keyOf = ({ databaseId, id }: CatalogTable) => `${databaseId}:${id}`;

/** The tables this account sees, and the files of its stages that can be read (#1610). The picked one opens in the screen. */
export const CatalogSide = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { tables, loading, loadedAt, error, current, file, pick, pickFile, reload } = useCatalogTables();
    // a server without stages, or one that could not list them, only has no group of them here: Stages says why
    const { folders, reading, reload: reloadStages } = useStages();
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
    useDebounce([sText], () => setAsked(sText), 250);
    const sColumns = useRead(sAsked ? sAsked : null, () => findCatalogColumns(sAsked));
    const sMatched = tables.filter((aTable) => !sText || aTable.name.toLowerCase().includes(sText.toLowerCase()) || !!sColumns.data?.has(keyOf(aTable)));
    const sFound = sMatched.filter(({ kind }) => !sHidden.has(kind));
    const sGroups = new Map<string, CatalogTable[]>();
    for (const aTable of sFound) {
        const sGroup = `${aTable.database}.${aTable.user}`;
        sGroups.set(sGroup, [...(sGroups.get(sGroup) ?? []), aTable]);
    }
    const sKinds = [...new Set(tables.map(({ kind }) => kind))].sort();
    const sFolders = folders.filter(({ canRead }) => canRead);
    const sAllFiles = sFolders.flatMap(({ files = [] }) => files.filter(({ format }) => format));
    const sMatchedFiles = sAllFiles.filter((aFile) => `${aFile.path}\n${stageLabel(aFile.stage)}\n${aFile.format}`.toLowerCase().includes(sText.toLowerCase()));
    const sFiles = sHidden.has(FILES) ? [] : sMatchedFiles;
    const sFileNotes = sHidden.has(FILES)
        ? []
        : sFolders.flatMap(({ stage, reason, isCut }): { stage: string; text: string; reason?: string }[] =>
              reason
                  ? [{ stage, reason, text: t('workspace.catalog.stage-files.error', { stage: stageLabel(stage) }) }]
                  : isCut
                    ? [{ stage, text: t('workspace.catalog.stage-files-cut.hint', { stage: stageLabel(stage) }) }]
                    : [],
          );
    const sPlaceholder = sAllFiles.length ? t('workspace.catalog.list-search-files.placeholder') : t('workspace.catalog.list-search.placeholder');

    const toggle = (aKind: string) => {
        const sNext = new Set(sHidden);
        if (!sNext.delete(aKind)) sNext.add(aKind);
        setHidden(sNext);
    };
    const handlePick = (aPick: () => void) => {
        aPick();
        open('catalog', { name: SCREEN_TITLES.catalog, code: undefined, savedCode: false });
    };

    return (
        <>
            <div className={styles.search}>
                <LuSearch size={16} aria-hidden />
                <input
                    type="text"
                    value={sQuery}
                    placeholder={sPlaceholder}
                    aria-label={sAllFiles.length ? t('workspace.catalog.list-search-files.aria-label') : sPlaceholder}
                    data-testid="catalog-search"
                    onChange={(aEvent) => setQuery(aEvent.target.value)}
                    onKeyDown={(aEvent) => aEvent.key === 'Escape' && setQuery('')}
                />
                <button
                    type="button"
                    className={sHidden.size ? styles.on : undefined}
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
            </div>
            <TableTypeFilterMenu
                pIsOpen={!!sMenu}
                pPosition={sMenu ?? { x: 0, y: 0 }}
                pDbName={t('workspace.catalog.tables.label')}
                pOptions={[
                    ...sKinds.map((aKind) => ({
                        type: iconOf(aKind),
                        count: sMatched.filter(({ kind }) => kind === aKind).length,
                        checked: !sHidden.has(aKind),
                        disabled: false,
                    })),
                    ...(sAllFiles.length ? [{ type: FILES, count: sMatchedFiles.length, checked: !sHidden.has(FILES), disabled: false }] : []),
                ]}
                pOnToggle={(aType) => toggle(sKinds.find((aKind) => iconOf(aKind) === aType) ?? aType)}
                pOnSelectAll={() => setHidden(new Set())}
                pOnClear={() => setHidden(new Set([...sKinds, ...(sAllFiles.length ? [FILES] : [])]))}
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
                        {[...sGroups].map(([aGroup, aTables]) => (
                            <div key={aGroup} role="group" aria-label={t('workspace.catalog.group.aria-label', { group: aGroup })}>
                                <h3 className={styles.group}>{t('workspace.catalog.group.label', { group: aGroup })}</h3>
                                {aTables.map((aTable) => (
                                    <TableRow
                                        key={keyOf(aTable)}
                                        table={aTable}
                                        axis={aTable.kind === 'LOG' ? LOG_AXIS : sAxes.data?.get(keyOf(aTable))}
                                        // a tag table's last value needs its base column's name
                                        version={aTable.kind === 'TAG' && !sAxes.data ? undefined : loadedAt}
                                        active={sIsScreenOpen && !file && !!current && isSameCatalogTable(aTable, current)}
                                        onPick={(aPicked) => handlePick(() => pick(aPicked))}
                                    />
                                ))}
                            </div>
                        ))}
                        {sFiles.length || sFileNotes.length ? (
                            <div role="group" aria-label={t('workspace.catalog.stage-files.label')} data-testid="catalog-stage-files">
                                <h3 className={styles.group}>{t('workspace.catalog.stage-files.label')}</h3>
                                {sFiles.map((aFile) => (
                                    <Side.Item
                                        key={`${aFile.stage}/${aFile.path}`}
                                        data-testid={`catalog-file-${aFile.stage}/${aFile.path}`}
                                        active={sIsScreenOpen && isSameFile(aFile, file)}
                                        onClick={() => handlePick(() => pickFile(aFile))}
                                    >
                                        <Side.ItemContent>
                                            <Side.ItemIcon>{icons(extensionOf(aFile.path))}</Side.ItemIcon>
                                            <Side.ItemText
                                                description={`${stageLabel(aFile.stage)} · ${formatSize(aFile.size)} · ${shortTime(aFile.modified)}`}
                                            >
                                                <span className={styles.line}>
                                                    <span>{aFile.path}</span>
                                                    <small>{aFile.format}</small>
                                                </span>
                                            </Side.ItemText>
                                        </Side.ItemContent>
                                    </Side.Item>
                                ))}
                                {sFileNotes.map(({ stage, text, reason }) => (
                                    <p key={stage} className={styles.note} title={reason}>
                                        {text}
                                    </p>
                                ))}
                            </div>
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

interface TableRowProps {
    table: CatalogTable;
    axis?: CatalogAxis;
    version?: number;
    active: boolean;
    onPick: (aTable: CatalogTable) => void;
}

/** A table and, once its row has come into view, how many rows it has and when the last one came. */
const TableRow = ({ table, axis, version, active, onPick }: TableRowProps) => {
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
    const sText = !table.readable
        ? t('workspace.catalog.not-readable.hint')
        : table.kind === 'VIEW'
          ? t('workspace.catalog.view-runs.hint')
          : error
            ? t('workspace.catalog.count.error')
            : data
              ? describe(data, axis, t)
              : ' ';
    return (
        <div ref={sBox}>
            <Side.Item data-testid={`catalog-item-${table.name}`} active={active} onClick={() => onPick(table)}>
                <Side.ItemContent>
                    <Side.ItemIcon>
                        <TableTypeIcon pType={iconOf(table.kind)} />
                    </Side.ItemIcon>
                    <Side.ItemText
                        description={
                            <span title={data && t('workspace.controls.table-rows.label', { count: data.rows, countText: formatCount(data.rows) })}>
                                {sText}
                            </span>
                        }
                    >
                        <span className={styles.line}>
                            <span>{table.name}</span>
                            <small>{table.kind}</small>
                        </span>
                    </Side.ItemText>
                </Side.ItemContent>
            </Side.Item>
        </div>
    );
};

const describe = ({ rows, range }: CatalogExtent, aAxis: CatalogAxis | undefined, t: TFunction) => {
    const sRows = t('workspace.controls.table-rows.label', { count: rows, countText: formatRowCount(rows) });
    if (!range || !aAxis) return sRows;
    return `${sRows} · ${
        aAxis.kind === 'time'
            ? t('workspace.catalog.last-value.hint', { time: formatAgo(range[1], Date.now()) })
            : t('workspace.catalog.up-to.hint', { value: formatPlace('distance', range[1]) })
    }`;
};
