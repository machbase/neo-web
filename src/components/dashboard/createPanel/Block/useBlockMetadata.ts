import { showTranslatedToast } from '@/i18n/LiveText';
import { getTableInfo, getVirtualTableInfo } from '@/api/repository/api';
import { fetchDashboardJsonColumnSamples } from '@/api/repository/machiot';
import { getTableType, isNumberTypeColumn } from '@/utils/dashboardUtil';
import { TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { isTaglessTableType, visibleColumnsForTableType } from '@/utils/dashboardTableKind';
import { useContext, useEffect, useMemo, useState } from 'react';
import { useLatest } from '@/hooks/useLatest';
import { BoardStartup } from '@/dashboardRuntime/boardStartup';
import { Toast } from '@/design-system/components';
import { tableSelectOptionOf, type TableSelectOption } from '../TableInputSelect';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { displayJsonPathLabel, extractJsonPathsFromSamples, isJsonTypeColumn, normalizeJsonPath, parseJsonValueField } from '@/utils/dashboardJsonValue';
import { isBaseTimeColumn, isTimeFieldColumn } from '@/utils/timeFieldColumns';
import { repairDashboardBlockForTableColumns } from '@/utils/dashboardBlockColumns';
import { isMountedTableName } from '@/utils/qualifiedTableName';
import type { BlockProps, DraftKey } from './types';
import { panelSpec, resolveBlockRule } from '@/utils/dashboardTypes/panelSpecs';
import { baseTable, columnRequest, columnSource, metadataTable, mixedAxis, resolved, statViewNameOf, tagColumnName, validTableColumns } from './model';

const noColumns: any[] = [];

export function useBlockMetadata(props: BlockProps, currentIndex: () => number) {
    const { pBlockInfo, pPanelOption, pTableList, pGetTables, pShouldFocusTag, conversion, isResolved,
        syncPanel = props.pSetPanelOption } = props;
    const [sSelectedTableType, setSelectedTableType] = useState<any>('');
    const startup = useContext(BoardStartup);
    const [sIsLoadingRollup, setIsLoadingRollup] = useState<boolean>(false);
    const virtual = !!baseTable(pBlockInfo);
    const table = resolved(conversion) ? metadataTable(pTableList, pBlockInfo) : undefined;
    const source = table && columnSource(table, virtual);
    const request = table && columnRequest(props, table, pBlockInfo, virtual);
    const [columns, setColumns] = useState<{ request: string; rows: any[] }>();
    const sColumnList = columns && columns.request === request ? columns.rows : noColumns;
    const emptyColumns = columns?.request === request && columns?.rows.length === 0;
    const [sJsonPathOptions, setJsonPathOptions] = useState<Record<string, string[]>>({});
    // view and transaction have no tag column, so the Tag field and its picker are hidden — see
    // TAGLESS_TABLE_TYPES.
    const sIsTaglessTable = isTaglessTableType(pBlockInfo?.type);
    const sHasMissingTag = !!pShouldFocusTag && (!pBlockInfo?.tag || pBlockInfo.tag.trim() === '');

    const sFilteredColumnList = useMemo(() => {
        return visibleColumnsForTableType(sSelectedTableType, sColumnList);
    }, [sColumnList, sSelectedTableType]);
    const sValueFieldColumnList = useMemo(() => {
        return sFilteredColumnList.filter((aItem: any) => !isBaseTimeColumn(aItem) && (isNumberTypeColumn(aItem[1]) || isJsonTypeColumn(aItem[1])));
    }, [sFilteredColumnList]);
    const sTimeFieldColumnList = useMemo(() => {
        return sFilteredColumnList.filter((aItem: any) => isTimeFieldColumn(aItem));
    }, [sFilteredColumnList]);
    /**
     * The table's columns are loaded and none of them can serve as a time axis — which the v8.7
     * view and transaction types made reachable, since neither is guaranteed a DATETIME column.
     *
     * `sColumnList` being non-empty is what separates this from a load still in flight. A stat view
     * has no time predicate to begin with, and a block writing its own SQL owns the question.
     */
    const sHasNoTimeField = useMemo(() => {
        if (sColumnList.length === 0 || sSelectedTableType === 'vir_tag' || pBlockInfo.customFullTyping?.use) return false;
        return sTimeFieldColumnList.length === 0;
    }, [sColumnList, sTimeFieldColumnList, sSelectedTableType, pBlockInfo.customFullTyping?.use]);
    /**
     * The same fact about the Value field: the columns are loaded and none of them can be plotted.
     *
     * Kept separate from `sHasNoTimeField` because a table can fail either test on its own — a
     * VARCHAR-only view has a DATETIME column and nothing to plot, and the Time field beside it
     * was the only one that said so.
     */
    const sHasNoValueField = useMemo(() => {
        if (sColumnList.length === 0 || pBlockInfo.customFullTyping?.use) return false;
        return sValueFieldColumnList.length === 0;
    }, [sColumnList, sValueFieldColumnList, pBlockInfo.customFullTyping?.use]);

    const sJsonColumnList = useMemo(() => {
        return sFilteredColumnList.filter((aItem: any) => isJsonTypeColumn(aItem[1]));
    }, [sFilteredColumnList]);
    const getValueFieldFromValue = (aValue: string) => parseJsonValueField(aValue)?.column ?? aValue;
    const getJsonColumnFromValue = (aValue: string) => {
        const sColumn = getValueFieldFromValue(aValue);
        return sJsonColumnList.some((aItem: any) => aItem[0] === sColumn) ? sColumn : '';
    };
    const getJsonKeyFromValue = (aValue: string, aJsonKey?: string) => normalizeJsonPath(aJsonKey || parseJsonValueField(aValue)?.path || '');
    const getJsonKeyOptions = (aColumn: string) => (sJsonPathOptions[aColumn] ?? []).map((aPath: string) => ({ label: displayJsonPathLabel(aPath), value: aPath }));
    const blockTableName = (pBlockInfo.table?.split('.')?.length === 1 && pBlockInfo.userName ? `${pBlockInfo.userName}.${pBlockInfo.table}` : pBlockInfo.table);
    const getJsonValueUpdate = (aNextValue: string, aCurrentValue = '', aCurrentJsonKey = '') => {
        const sParsedValue = parseJsonValueField(aNextValue);
        const sNextValue = sParsedValue?.column ?? aNextValue;
        const sNextJsonColumn = getJsonColumnFromValue(sNextValue);
        const sCurrentJsonColumn = getJsonColumnFromValue(aCurrentValue);
        const sJsonKey = sParsedValue?.path ?? (sNextJsonColumn && sNextJsonColumn === sCurrentJsonColumn ? getJsonKeyFromValue(aCurrentValue, aCurrentJsonKey) : '');
        return { value: sNextValue, jsonKey: sJsonKey };
    };

    const applyColumns = useLatest((requestedTables: any[], requested: string, rows: any[]) => {
        const index = currentIndex();
        if (index < 0 || pTableList !== requestedTables || request !== requested) return;
        if (!rows.length) {
            setColumns({ request, rows });
            return;
        }
        const sTableType = getTableType(table[4]);
        const sVisibleRows = visibleColumnsForTableType(sTableType, rows);
        const tagColumn = sTableType === 'tag' && !virtual ? tagColumnName(sVisibleRows) : undefined;
        // Repair live values, including edits made while the request was in flight.
        const repair = (previous: any, key?: DraftKey) => {
            const block = previous.blockList?.[index];
            if (!block || block.table !== pBlockInfo.table) return previous;
            const updated = repairDashboardBlockForTableColumns(block, sVisibleRows, sTableType, tagColumn, key?.promotedTag);
            const next = { ...updated, tableInfo: rows };
            const blockList = [...previous.blockList];
            blockList[index] = next;
            return { ...previous, blockList };
        };
        const applyStandalone = () => {
            if (mixedAxis(pPanelOption.blockList, index, repair(pPanelOption).blockList[index], isResolved)) return 'mixed';
            props.pSetPanelOption(repair);
            return 'applied';
        };
        const result = props.syncPanel ? props.syncPanel(repair, { index, tables: requestedTables, request: requested }) : applyStandalone();
        if (result === 'mixed') {
            showTranslatedToast(Toast.error, t => t('tag-bridge.mixed-axis.error'), { testId: 'dashboard-panel-editor-toast' });
            return;
        }
        if (result === 'stale') return;
        setColumns({ request, rows });
    });
    useEffect(() => {
        setJsonPathOptions({});
        setColumns(undefined);
    }, [request]);
    useEffect(() => {
        if (!pBlockInfo.table || pBlockInfo.customTable || pBlockInfo.table.match(VARIABLE_REGEX)) return;

        const sJsonColumnNames = sJsonColumnList.map((aItem: any) => aItem[0]);
        const getJsonColumn = (aValue: string) => {
            const sParsedValue = parseJsonValueField(aValue);
            const sColumn = sParsedValue?.column ?? aValue;
            return sJsonColumnNames.includes(sColumn) ? sColumn : '';
        };
        const sSelectedJsonColumns = Array.from(
            new Set(
                [pBlockInfo.value, ...(pBlockInfo.values ?? []).map((aItem: any) => aItem.value)]
                    .map((aValue: string) => getJsonColumn(aValue))
                    .filter(Boolean)
            )
        );

        let live = true;
        sSelectedJsonColumns.forEach(async (aColumn: string) => {
            if (sJsonPathOptions[aColumn]) return;
            try {
                const sData = await fetchDashboardJsonColumnSamples(blockTableName, aColumn);
                const sRows = sData?.data?.rows ?? [];
                const sSamples = sRows.map((aRow: any) => (Array.isArray(aRow) ? aRow[0] : aRow));
                const sPaths = extractJsonPathsFromSamples(sSamples);
                if (live) setJsonPathOptions((aPrev) => ({ ...aPrev, [aColumn]: sPaths }));
            } catch {
                if (live) setJsonPathOptions((aPrev) => ({ ...aPrev, [aColumn]: [] }));
            }
        });
        return () => { live = false; };
    }, [blockTableName, pBlockInfo.table, pBlockInfo.value, pBlockInfo.values, pBlockInfo.customTable, sJsonColumnList, sJsonPathOptions]);
    /** Update Table + Rollup */
    const HandleTable = async () => {
        setIsLoadingRollup(() => true);
        try {
            await Promise.all([startup?.load(), pGetTables()]);
        } finally {
            setIsLoadingRollup(false);
        }
    };

    const spec = panelSpec(pPanelOption.type);
    const rule = spec?.blocks ? resolveBlockRule(spec, {
        table: pBlockInfo.table?.includes('V$') ? 'stat' : pBlockInfo.type === 'tag' ? 'tag' : 'other',
        isX: pPanelOption.xAxisOptions?.[0]?.useBlockList?.[0] === props.pBlockOrder,
    }) : undefined;
    const getAggregatorList = [...(rule?.allowed ?? [])];
    useEffect(() => {
        if (!rule || !resolved(conversion) || pBlockInfo.customFullTyping?.use) return;
        const current = pBlockInfo.useCustom ? pBlockInfo.values[0]?.aggregator : pBlockInfo.aggregator;
        if (!current || rule.allowed.includes(current) || current.match(VARIABLE_REGEX)) return;
        syncPanel((panel: any) => {
            const index = currentIndex();
            const block = panel.blockList?.[index];
            if (!block || block.table !== pBlockInfo.table || panel.type !== pPanelOption.type) return panel;
            const live = block.useCustom ? block.values[0]?.aggregator : block.aggregator;
            if (live !== current || live === rule.fallback) return panel;
            const blocks = [...panel.blockList];
            blocks[index] = { ...block, aggregator: rule.fallback,
                values: block.values.map((value: any, j: number) => j ? value : { ...value, aggregator: rule.fallback }) };
            return { ...panel, blockList: blocks };
        });
    }, [pPanelOption.type, pBlockInfo.aggregator, pBlockInfo.values, pBlockInfo.useCustom, conversion,
        currentIndex, pBlockInfo.customFullTyping?.use, pBlockInfo.table, rule, syncPanel]);

    const getTableList = useMemo((): TableSelectOption[] => {
        const sSortedTableList = [...pTableList].sort((aTable: any, bTable: any) => {
            const aType = getTableType(aTable[4]);
            const bType = getTableType(bTable[4]);
            return TableTypeOrderList.indexOf(aType) - TableTypeOrderList.indexOf(bType);
        });

        const sTableList = sSortedTableList.map((aItem: any) => tableSelectOptionOf(aItem[3], getTableType(aItem[4])));

        if (spec?.dataKind === 'NAME_VALUE') {
            // Every tag table whose database actually has a `V$<TABLE>_STAT` view — which is
            // every database except a mounted backup. Restricting this to the session's own
            // database also excluded a second *active* one, whose view exists and reads fine
            // (measured: FACTORY_A.SYS.V$DEMO_TAG_STAT answers 2 rows from a MACHBASEDB session).
            const sTagTableList = JSON.parse(JSON.stringify(pTableList)).filter(
                (aTable: any) => getTableType(aTable[4]) === 'tag' && !isMountedTableName(String(aTable[3] ?? ''))
            );
            // The stat view name replaces TABLE_NAME in the copied row, which is what the
            // option list below reads. It must be computed before the splice, since the splice
            // shifts TABLE_NAME out of index 3.
            sTagTableList.forEach((aTagTable: any) => aTagTable.splice(3, 0, statViewNameOf(aTagTable)));
            // The stat views are tag tables' own views, so they carry the tag chip.
            const sResult = sTableList.concat(sTagTableList.map((bTagTable: any) => tableSelectOptionOf(bTagTable[3], 'tag')));
            return sResult;

        }
        return sTableList;
    }, [spec?.dataKind, pTableList]);

    // Only a new catalog or table starts a read. Failed reads do not replace known columns.
    const confirmed = props.columns?.tables === pTableList && props.columns.source === source ? pBlockInfo.tableInfo : undefined;
    useEffect(() => {
        if (!request) return;
        setSelectedTableType(virtual ? 'vir_tag' : getTableType(table[4]));
        if (confirmed) {
            setColumns({ request, rows: confirmed });
            return;
        }
        let live = true;
        const load = async () => {
            let result: any;
            try {
                result = virtual
                    ? await getVirtualTableInfo(table[6], pBlockInfo.table.split('.').at(-1), table[1])
                    : await getTableInfo(table[6], table[2]);
            } catch {
                return;
            }
            const rows = validTableColumns(result);
            if (live && rows) applyColumns.current(pTableList, request, rows);
        };
        void load();
        return () => { live = false; };
    }, [pTableList, table, request, pBlockInfo.table, confirmed, virtual, applyColumns]);

    return { sSelectedTableType, setSelectedTableType, sIsLoadingRollup, sJsonPathOptions, emptyColumns,
        sIsTaglessTable, sHasMissingTag, sFilteredColumnList, sValueFieldColumnList, sTimeFieldColumnList,
        sHasNoTimeField, sHasNoValueField, getValueFieldFromValue, getJsonColumnFromValue, getJsonKeyFromValue, getJsonKeyOptions,
        getJsonValueUpdate, HandleTable, getAggregatorList, getTableList, rule };
}
