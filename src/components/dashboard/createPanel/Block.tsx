import { showTranslatedToast } from '@/i18n/LiveText';
import { showFormulaError } from './formulaError';
import { useTranslation } from 'react-i18next';
import { getTableInfo, getVirtualTableInfo } from '@/api/repository/api';
import { getCurrentDatabaseId, isSameDatabaseId } from '@/utils/currentDatabaseState';
import { fetchDashboardJsonColumnSamples, getRollupTableList, getTqlChart } from '@/api/repository/machiot';
import { BsArrowsCollapse, BsArrowsExpand, Close, GoPencil, Refresh, TbMath, TbMathOff } from '@/assets/icons/Icon';
import { generateUUID } from '@/utils';
import { Button, Page, InputSelect, Input as DSInput, Textarea, ColorPicker } from '@/design-system/components';
import {
    SEPARATE_DIFF,
    createDefaultTagTableOption,
    geomapAggregatorList,
    getTableType,
    isNumberTypeColumn,
    logAggregatorList,
    nameValueAggregatorList,
    nameValueVirtualAggList,
    tagAggregatorList,
    // Plain chart-type predicates, not React hooks - aliased so rules-of-hooks does not read the
    // `use` prefix as one and reject the call from inside the delete handler.
    useXAxis as hasXAxis,
    useYAxis as hasYAxis,
} from '@/utils/dashboardUtil';
import { TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { isCollapsibleTableType, isTaglessTableType, visibleColumnsForTableType } from '@/utils/dashboardTableKind';
import { DEFAULT_FILTER_OPERATOR, filterValueSql, normalizeFilterOperator } from '@/utils/dashboardFilterOperators';
import { DIFF_LIST } from '@/utils/aggregatorConstants';
import { useEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import Filter from './Filter';
import Value from './Value';
import { useSetRecoilState } from 'recoil';
import { gRollupTableList } from '@/recoil/recoil';
import { SqlResDataType, mathValueConverter } from '@/utils/DashboardQueryParser';
import { Toast } from '@/design-system/components';
import { chartTypeConverter } from '@/utils/eChartHelper';
import TagSelectDialog from '@/components/inputs/TagSelectDialog';
import { Duration } from './Duration';
import { TableInputSelect, tableSelectOptionOf, type TableSelectOption } from './TableInputSelect';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { FULL_TYPING_QUERY_PLACEHOLDER } from '@/utils/constants';
import { deactivateFullTyping, enterFullTyping, exitFullTyping, fullTypingAfterTableChange, updateFullTypingText } from '@/utils/fullTypingDateBin';
import { FullQueryHelper } from './Block/FullQueryHelper';
import { ChartType, E_CHART_TYPE } from '@/type/eChart';
import { renumberBlockIndicesAfterDelete, renumberXAxisAfterDelete } from '@/utils/helpers/Dashboard/BlockHelper';
import { TransformBlockType } from './Transform/type';
import { VscEye, VscEyeClosed } from 'react-icons/vsc';
import { replaceVariablesInTql } from '@/utils/TqlVariableReplacer';
import { BadgeStatus } from '@/components/badge';
import useDebounce from '@/hooks/useDebounce';
import { MdOutlineOpenInNew } from 'react-icons/md';
import useOutsideClick from '@/hooks/useOutsideClick';
import { displayJsonPathLabel, extractJsonPathsFromSamples, isJsonTypeColumn, jsonPathInputToStoredPath, normalizeJsonPath, parseJsonValueField } from '@/utils/dashboardJsonValue';
import { FIELD_ALIGN_SPACER_STYLE, FIELD_ROW_STYLE, FIELD_STACK_STYLE, FIELD_STYLE, WIDE_FIELD_STYLE } from './layout';
import fieldStyles from './fields.module.scss';
import { isBaseTimeColumn, isTimeFieldColumn } from '@/utils/timeFieldColumns';
import { repairDashboardBlockForTableColumns } from '@/utils/dashboardBlockColumns';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { isMountedTableName, matchesQualifiedName, qualifySiblingObject } from '@/utils/qualifiedTableName';
import { isMountedDatabase } from '@/utils/currentDatabaseState';
import { sqlString, tqlString } from '@/utils/queryText';

/**
 * The `V$<TABLE>_STAT` view that belongs to a table-list row.
 *
 * Rows arrive from `parseDashboardTables`, which since v8.7 always qualifies a name to
 * `database.owner.table`. The decoration therefore has to land on the last segment alone:
 * treating the name as `owner.table` and prefixing the whole thing built
 * `MACHBASEDB.V$SYS_STAT`, which the engine reads as a user named MACHBASEDB and rejects with
 * `ERR-2080, User (MACHBASEDB) does not exist`. Row indices follow E_TABLE_INFO — 1 is
 * USER_NAME, 3 is TABLE_NAME. The owner argument only matters for a row whose name carries no
 * owner of its own, which is not a shape the current query produces; it is passed so the
 * helper stays correct if one ever does.
 */
const statViewNameOf = (aRow: any[]): string =>
    qualifySiblingObject(String(aRow?.[1] ?? ''), String(aRow?.[3] ?? ''), (aName) => `V$${aName}_STAT`);

/**
 * The table-list row a block's stored table name refers to.
 *
 * Two names lead to one row: the table itself, and its `V$<TABLE>_STAT` view, which a Gauge /
 * Pie / Liquid fill panel stores in the very same field.
 *
 * An exact hit wins outright — that is what a config written on v8.7 holds. Failing that the
 * name is under-qualified, which a config written earlier always is, and the short name is now
 * genuinely ambiguous: `ATABLE` exists in three databases on a test server, and `SYS.ATABLE`
 * and `KEV.ATABLE` sit side by side within one. So the missing parts are supplied from what
 * the config does carry — its `userName`, and the database the session is in, which is what
 * the short name meant when it was written and what the engine still resolves it to.
 *
 * When that still leaves more than one candidate the answer is nothing rather than a guess:
 * `find` would otherwise return whichever row the engine happened to list first — measured,
 * `ATABLE` comes back MACHBASEDB-first and `DEMO_TAG` FACTORY_A-first from the same statement —
 * and binding a panel's columns and TABLE_ID to a different table than its data query reads is
 * worse than showing no columns. Table ids are not unique across databases either: `ATABLE` is
 * id 130 in both MACHBASEDB and a mount of it, so a wrong bind does not look wrong.
 *
 * A mounted row is never a candidate at all. Only an under-qualified name reaches this point,
 * and such a name was written when mounted tables were already stored in full, so it never
 * meant the mount — while binding to one reads columns that look plausible and belong to
 * another table.
 */
const findTableRow = (aTableList: any, aName: string, aUserName?: string): any => {
    if (!aName || !Array.isArray(aTableList)) return undefined;
    const sExact = aTableList.find((aRow: any) => aRow?.[3] === aName || statViewNameOf(aRow) === aName);
    if (sExact) return sExact;

    const sCandidates = aTableList
        .filter((aRow: any) => matchesQualifiedName(aRow?.[3], aName) || matchesQualifiedName(statViewNameOf(aRow), aName))
        .filter((aRow: any) => !isMountedDatabase(aRow?.[6]));
    if (sCandidates.length < 2) return sCandidates[0];

    const sOwner = String(aUserName ?? '').toUpperCase();
    const sOwned = sOwner ? sCandidates.filter((aRow: any) => String(aRow?.[1] ?? '').toUpperCase() === sOwner) : [];
    const sPool = sOwned.length ? sOwned : sCandidates;

    const sHere = sPool.filter((aRow: any) => isSameDatabaseId(aRow?.[6], getCurrentDatabaseId()));
    return sHere.length === 1 ? sHere[0] : undefined;
};

export const Block = ({ pBlockInfo, pPanelOption, pVariables, pTableList, pGetTables, pSetPanelOption, pBlockOrder, pBlockCount, pShouldFocusTag }: any) => {
    const { t } = useTranslation();
    // const [sTagList, setTagList] = useState<any>([]);
    const [sSelectedTableType, setSelectedTableType] = useState<any>('');
    const setRollupTabls = useSetRecoilState(gRollupTableList);
    const [sIsLoadingRollup, setIsLoadingRollup] = useState<boolean>(false);
    const [sColumnList, setColumnList] = useState<any>([]);
    const [sJsonPathOptions, setJsonPathOptions] = useState<Record<string, string[]>>({});
    const [sJsonKeyInputDraft, setJsonKeyInputDraft] = useState<string | undefined>(undefined);
    const [sIsMath, setIsMath] = useState<boolean>(false);
    const [sMathPosition, setMathPosition] = useState({ top: 0, left: 0 });
    const [sFormulaSelection, setFormulaSelection] = useState<boolean>(false);
    const [sIsTagDialogOpen, setIsTagDialogOpen] = useState<boolean>(false);
    const [sFilterTagDialogInfo, setFilterTagDialogInfo] = useState<{ isOpen: boolean; filterId: string | null; initialValue: string }>({
        isOpen: false,
        filterId: null,
        initialValue: '',
    });
    const sMathRef = useRef<any>(null);
    const sCustomQueryRef = useRef<any>(null);
    const sTagInputRef = useRef<HTMLInputElement | null>(null);
    const [sIsValidCustomQuery, setIsValidCustomQuery] = useState<boolean>(false);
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
    const getBlockTableName = () => (pBlockInfo.table?.split('.')?.length === 1 && pBlockInfo.userName ? `${pBlockInfo.userName}.${pBlockInfo.table}` : pBlockInfo.table);
    const getJsonValueUpdate = (aNextValue: string, aCurrentValue = '', aCurrentJsonKey = '') => {
        const sParsedValue = parseJsonValueField(aNextValue);
        const sNextValue = sParsedValue?.column ?? aNextValue;
        const sNextJsonColumn = getJsonColumnFromValue(sNextValue);
        const sCurrentJsonColumn = getJsonColumnFromValue(aCurrentValue);
        const sJsonKey = sParsedValue?.path ?? (sNextJsonColumn && sNextJsonColumn === sCurrentJsonColumn ? getJsonKeyFromValue(aCurrentValue, aCurrentJsonKey) : '');
        return { value: sNextValue, jsonKey: sJsonKey };
    };

    const setOption = (aKey: string, aData: any) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id ? { ...aItem, [aKey]: aData } : aItem;
                }),
            };
        });
    };
    const changedOption = (aKey: string, aData: any) => {
        if (aKey === 'table') {
            const sIsVirtualTable = aData.target.value.includes('V$');
            const sTargetTableName = sIsVirtualTable ? aData.target.value.replace('V$', '').replace('_STAT', '') : aData.target.value;
            const sTargetTable = pTableList.find((aItem: any) => aItem[3] === sTargetTableName);
            const sIsVariable = aData.target.value.match(VARIABLE_REGEX);

            if (aData.target.name === 'customInput') {
                setSelectedTableType('variable_tag');
                pSetPanelOption((aPrev: any) => {
                    return {
                        ...aPrev,
                        blockList: aPrev.blockList.map((block: any) => {
                            if (block.id === pBlockInfo.id)
                                return {
                                    ...block,
                                    table: aData.target.value,
                                    userName: '',
                                    tableInfo: [],
                                    customTable: true,
                                    customFullTyping: fullTypingAfterTableChange(block),
                                };
                            else return block;
                        }),
                    };
                });
                return;
            }

            if (sIsVirtualTable) setSelectedTableType('vir_tag');
            else if (sIsVariable) setSelectedTableType('variable_tag');
            else setSelectedTableType(getTableType(sTargetTable[4]));

            const sDefaultBlockOption = sTargetTable
                ? // TAG | LOG | VIR
                  createDefaultTagTableOption(sTargetTable[1], sTargetTable, getTableType(sTargetTable[4]), '', pPanelOption.type)
                : // VARIABLE
                  createDefaultTagTableOption('', ['', '', '', aData.target.value], '', '', pPanelOption.type);

            if (sIsVirtualTable) {
                sDefaultBlockOption[0].useCustom = true;
                sDefaultBlockOption[0].table = aData.target.value;
                sDefaultBlockOption[0].values = [{ id: sDefaultBlockOption[0].values[0].id, aggregator: 'sum', value: '', jsonKey: '', alias: '' }];
            }
            if (sIsVariable) {
                sDefaultBlockOption[0].table = aData.target.value;
            }

            if (pPanelOption.type === 'Geomap') {
                sDefaultBlockOption[0].values = [{ id: sDefaultBlockOption[0].values[0].id, aggregator: 'value', value: '', jsonKey: '', alias: '' }];
            }

            const sTempTableList = JSON.parse(JSON.stringify(pPanelOption.blockList)).map((aTable: any) => {
                return aTable.id === pBlockInfo.id
                    ? {
                          ...sDefaultBlockOption[0],
                          id: generateUUID(),
                          color: aTable.color,
                          customFullTyping: fullTypingAfterTableChange(aTable),
                      }
                    : aTable;
            });

            pSetPanelOption((aPrev: any) => {
                return {
                    ...aPrev,
                    blockList: sTempTableList,
                };
            });
        } else if (aKey === 'aggregator' && !SEPARATE_DIFF) {
            if (aData.target.name === 'customInput') setSelectedTableType('variable_tag');

            const sDiffVal: boolean = aData.target.value?.toUpperCase()?.includes('diff'.toUpperCase());
            pSetPanelOption((aPrev: any) => {
                return {
                    ...aPrev,
                    blockList: aPrev.blockList.map((aItem: any) => {
                        return aItem.id === pBlockInfo.id ? { ...aItem, aggregator: aData.target.value, diff: sDiffVal ? aData.target.value : 'none' } : aItem;
                    }),
                };
            });
        } else {
            if (aData.target.name === 'customInput') setSelectedTableType('variable_tag');
            pSetPanelOption((aPrev: any) => {
                return {
                    ...aPrev,
                    blockList: aPrev.blockList.map((aItem: any) => {
                        if (aItem.id === pBlockInfo.id) {
                            const sNextValue = Object.keys(aData.target).includes('checked') ? aData.target.checked : aData.target.value;
                            const sTmpItem =
                                aKey === 'value'
                                    ? { ...aItem, ...getJsonValueUpdate(sNextValue, aItem.value, aItem.jsonKey) }
                                    : { ...aItem, [aKey]: aKey === 'jsonKey' ? normalizeJsonPath(sNextValue) : sNextValue };
                            if (aKey === 'time') sTmpItem.duration = { from: '', to: '' };
                            if (aKey === 'math') sTmpItem.isValidMath = true;
                            if (aKey === 'value' && !aItem.useCustom) {
                                sTmpItem.values = aItem.values.map((v: any, idx: number) => (idx === 0 ? { ...v, ...getJsonValueUpdate(sNextValue, v.value, v.jsonKey) } : v));
                            }
                            if (aKey === 'jsonKey' && !aItem.useCustom) {
                                sTmpItem.values = aItem.values.map((v: any, idx: number) => (idx === 0 ? { ...v, jsonKey: normalizeJsonPath(sNextValue) } : v));
                            }
                            return sTmpItem;
                        } else return aItem;
                    }),
                };
            });
        }
    };
    const changeJsonKeyOption = (aPath: string, aValueId?: string) => {
        const sBaseValue = aValueId ? pBlockInfo.values.find((aItem: any) => aItem.id === aValueId)?.value : pBlockInfo.value;
        const sJsonColumn = getJsonColumnFromValue(sBaseValue);
        if (!sJsonColumn) return;

        const sJsonKey = jsonPathInputToStoredPath(aPath, sJsonPathOptions[sJsonColumn] ?? []);
        if (aValueId) changeValueOption('jsonKey', { target: { value: sJsonKey } }, aValueId, 'values');
        else changedOption('jsonKey', { target: { value: sJsonKey, name: 'jsonKey' } });
    };
    const commitJsonKeyInput = () => {
        if (sJsonKeyInputDraft === undefined) return;
        changeJsonKeyOption(sJsonKeyInputDraft);
        setJsonKeyInputDraft(undefined);
    };
    const allowFullTyping = (): boolean => {
        if (pBlockInfo?.customFullTyping?.use) return true;
        else {
            if (pBlockInfo?.useCustom) {
                const hasDiffAggregator = pBlockInfo?.values?.some(
                    (item: any) =>
                        item?.aggregator?.toLowerCase() === 'diff' || item?.aggregator?.toLowerCase() === 'diff (abs)' || item?.aggregator?.toLowerCase() === 'diff (no-negative)'
                );
                return !hasDiffAggregator;
            } else {
                if (
                    pBlockInfo?.aggregator?.toLowerCase() === 'diff' ||
                    pBlockInfo?.aggregator?.toLowerCase() === 'diff (abs)' ||
                    pBlockInfo?.aggregator?.toLowerCase() === 'diff (no-negative)'
                ) {
                    return false;
                }
            }
        }
        return true;
    };

    const changedOptionFullTyping = (aKey: string, aData: any) => {
        if (aKey === 'use' && aData?.target?.value === true) {
            const checkDiff = allowFullTyping();
            if (!checkDiff) {
                showTranslatedToast(Toast.error, t => t('panel-block.full-unavailable.error'), { testId: 'dashboard-panel-editor-toast' });
                return;
            }
        }

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    if (aItem.id === pBlockInfo.id) {
                        const sValue = Object.keys(aData.target).includes('checked') ? aData.target.checked : aData.target.value;
                        const sTmpItem = { ...aItem };
                        if (aKey === 'use') sTmpItem.customFullTyping = sValue ? enterFullTyping(aItem) : exitFullTyping(aItem);
                        if (aKey === 'text') {
                            sTmpItem.customFullTyping = updateFullTypingText(aItem, sValue);
                            if (aData?.target?.value?.trim() === '') setIsValidCustomQuery(true);
                            else setIsValidCustomQuery(() => false);
                        }
                        return sTmpItem;
                    } else return aItem;
                }),
            };
        });
    };
    const getColumnList = async (aTable: string) => {
        const sTable = findTableRow(pTableList, aTable, pBlockInfo.userName);
        // The reads below index into the row unguarded. Clearing matches the failure path at
        // the end of this function, so a table that cannot be resolved does not leave the
        // previous one's columns on screen.
        if (!sTable) {
            setColumnList([]);
            return;
        }
        const sIsVirtualTable = aTable.includes('V$');
        const sData = sIsVirtualTable
            ? await getVirtualTableInfo(sTable?.[6], aTable?.includes('.') ? (aTable.split('.').at(-1) as string) : aTable, sTable[1])
            : await getTableInfo(sTable?.[6], sTable?.[2]);
        if (sData && sData?.data && sData?.data?.rows && sData?.data?.rows.length > 0) {
            const sTableType = getTableType(sTable[4]);
            const sVisibleRows = visibleColumnsForTableType(sTableType, sData.data.rows);
            const sRepairedBlock = {
                ...repairDashboardBlockForTableColumns(pBlockInfo, sVisibleRows, sTableType),
                tableInfo: sData.data.rows,
            };
            // Enforce one base kind (time vs distance) per panel: reject a table whose base axis kind
            // differs from the panel's already-selected blocks — mixed time/distance can't share one chart.
            const sNewIsDistance = isNumericBaseTimeBlock(sRepairedBlock);
            const sHasMismatch = (pPanelOption.blockList ?? []).some(
                (aOther: any) => aOther.id !== pBlockInfo.id && aOther.table && aOther.table !== '' && isNumericBaseTimeBlock(aOther) !== sNewIsDistance
            );
            if (sHasMismatch) {
                showTranslatedToast(Toast.error, t => t('tag-bridge.mixed-axis.error'), { testId: 'dashboard-panel-editor-toast' });
                return;
            }
            // Applied to the block as it is now, not as it was when the request went out: anything
            // typed while the columns were loading (a tag, an alias) stays. A block that has moved to
            // another table meanwhile keeps its own columns.
            pSetPanelOption((aPrev: any) => {
                return {
                    ...aPrev,
                    blockList: aPrev.blockList.map((aItem: any) =>
                        aItem.id === pBlockInfo.id && aItem.table === aTable
                            ? { ...repairDashboardBlockForTableColumns(aItem, sVisibleRows, sTableType), tableInfo: sData.data.rows }
                            : aItem
                    ),
                };
            });
            setColumnList(sData.data.rows);
        } else {
            setColumnList([]);
        }
    };
    useEffect(() => {
        setJsonPathOptions({});
    }, [pBlockInfo.table]);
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

        sSelectedJsonColumns.forEach(async (aColumn: string) => {
            if (sJsonPathOptions[aColumn]) return;
            try {
                const sData = await fetchDashboardJsonColumnSamples(getBlockTableName(), aColumn);
                const sRows = sData?.data?.rows ?? [];
                const sSamples = sRows.map((aRow: any) => (Array.isArray(aRow) ? aRow[0] : aRow));
                const sPaths = extractJsonPathsFromSamples(sSamples);
                setJsonPathOptions((aPrev) => ({ ...aPrev, [aColumn]: sPaths }));
            } catch {
                setJsonPathOptions((aPrev) => ({ ...aPrev, [aColumn]: [] }));
            }
        });
    }, [pBlockInfo.table, pBlockInfo.value, pBlockInfo.values, pBlockInfo.customTable, sJsonColumnList, sJsonPathOptions]);
    useEffect(() => {
        setJsonKeyInputDraft(undefined);
    }, [pBlockInfo.table, pBlockInfo.value, pBlockInfo.jsonKey]);
    const changeValueOption = (aKey: string, aData: any, aId: string, aChangedKey: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id
                        ? {
                              ...aItem,
                              [aChangedKey]: aItem?.[aChangedKey].map((bItem: any) => {
                                  if (bItem.id === aId && aChangedKey === 'filter') {
                                      // A block that never reaches `repairDashboardBlockForTableColumns` - a custom or
                                      // `{{variable}}` table skips the column fetch entirely - can still hold the blank
                                      // operator older defaults seeded. Reading it through the same normalizer the Filter
                                      // row displays keeps the two in step: the row shows `=`, so `=` is what turns the
                                      // filter on and what the WHERE clause is built from. Written back below, since a
                                      // filter whose operator stayed `''` is one the query silently drops.
                                      const sOperator = normalizeFilterOperator(bItem.operator);
                                      let sUseFilter: boolean = false;
                                      if (aKey === 'column' || aKey === 'value' || aKey === 'operator') {
                                          // column | operator | value
                                          aKey === 'column' && bItem.value !== '' && sOperator !== '' && aData.target.value !== '' && (sUseFilter = true);
                                          aKey === 'value' && bItem.column !== '' && sOperator !== '' && aData.target.value !== '' && (sUseFilter = true);
                                          aKey === 'operator' && bItem.column !== '' && bItem.value !== '' && aData.target.value !== '' && (sUseFilter = true);
                                      } else sUseFilter = bItem.useFilter;
                                      if (aKey === 'useTyping' && aData.target.value && bItem.useFilter) {
                                          if (pBlockInfo.customTable) return { ...bItem, operator: sOperator, useFilter: sUseFilter, typingValue: '', [aKey]: aData.target.value };
                                          if (pBlockInfo.tableInfo?.length < 1)
                                              return { ...bItem, operator: sOperator, useFilter: sUseFilter, typingValue: '', [aKey]: aData.target.value };
                                          // Check varchar type
                                          const sUseQuote = pBlockInfo.tableInfo.find((aTable: any) => aTable[0] === bItem.column)[1] === 5;
                                          const sValue = filterValueSql(bItem.value, sUseQuote);
                                          const sTypingValue = sOperator === 'in' ? `${bItem.column} ${sOperator} (${sValue})` : `${bItem.column} ${sOperator} ${sValue}`;
                                          return { ...bItem, operator: sOperator, useFilter: sUseFilter, typingValue: sTypingValue, [aKey]: aData.target.value };
                                      }
                                      // `[aKey]` last so an operator the user picked wins over the normalized one.
                                      return { ...bItem, operator: sOperator, useFilter: sUseFilter, [aKey]: aData.target.value };
                                  } else if (aChangedKey === 'values' && aKey === 'aggregator' && !SEPARATE_DIFF) {
                                      const sDiffVal: boolean = aData?.target?.value?.toUpperCase().includes('diff'.toUpperCase());
                                      return { ...bItem, aggregator: aData.target.value, diff: sDiffVal ? aData.target.value : 'none' };
                                  } else {
                                      if (bItem.id !== aId) return bItem;
                                      const sNextValue = Object.keys(aData.target).includes('checked') ? aData.target.checked : aData.target.value;
                                      if (aKey === 'value') return { ...bItem, ...getJsonValueUpdate(sNextValue, bItem.value, bItem.jsonKey) };
                                      if (aKey === 'jsonKey') return { ...bItem, jsonKey: normalizeJsonPath(sNextValue) };
                                      return { ...bItem, [aKey]: sNextValue };
                                  }
                              }),
                          }
                        : aItem;
                }),
            };
        });
    };
    const handleCloseFilterTagDialog = () => {
        setFilterTagDialogInfo({ isOpen: false, filterId: null, initialValue: '' });
    };
    const handleFilterTagSelect = (aSelectedTag: string) => {
        if (!sFilterTagDialogInfo.filterId) return;
        changeValueOption('value', { target: { value: aSelectedTag } }, sFilterTagDialogInfo.filterId, 'filter');
    };
    const addValue = () => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id
                        ? { ...aItem, values: [...aItem.values, { id: generateUUID(), alias: '', value: '', jsonKey: '', aggregator: aItem.values[0].aggregator }] }
                        : aItem;
                }),
            };
        });
    };
    const addFilter = () => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id
                        ? {
                              ...aItem,
                              filter: [
                                  ...aItem.filter,
                                  // `column` was missing here, so the new row's select mounted with
                                  // `value={undefined}` and React warned about an uncontrolled input
                                  // becoming controlled the moment a column was picked.
                                  { id: generateUUID(), column: '', value: '', operator: DEFAULT_FILTER_OPERATOR, useFilter: false, useTyping: false, typingValue: '' },
                              ],
                          }
                        : aItem;
                }),
            };
        });
    };
    const deleteSeries = () => {
        pSetPanelOption((aPrev: any) => {
            let sDelIdx: any = undefined;
            const sTmpPanelOpt = JSON.parse(
                JSON.stringify({
                    ...aPrev,
                    blockList: aPrev.blockList.filter((aItem: any, aIdx: number) => {
                        if (aItem.id !== pBlockInfo.id) return aItem;
                        else sDelIdx = aIdx;
                    }),
                })
            );
            if (aPrev.type === 'Geomap') {
                const sLat = sTmpPanelOpt.chartOptions.coorLat;
                const sLon = sTmpPanelOpt.chartOptions.coorLon;
                const sMarker = sTmpPanelOpt.chartOptions.marker;
                sLat.splice(sDelIdx, 1);
                sLon.splice(sDelIdx, 1);
                sMarker.splice(sDelIdx, 1);
                sTmpPanelOpt.chartOptions = { ...sTmpPanelOpt.chartOptions, coorLat: sLat, coorLon: sLon, marker: sMarker };
            }
            // Both axes address series by their index in blockList, so a deletion has to renumber them.
            // This used to run for Line/Bar/Scatter only and only dropped the deleted index without
            // shifting the rest down - which left Adv scatter's x-axis pointing at a block that no
            // longer exists, and every dual-axis assignment after the deleted block off by one.
            if (hasYAxis(chartTypeConverter(aPrev.type) as ChartType) && aPrev.yAxisOptions?.length > 1) {
                sTmpPanelOpt.yAxisOptions[1].useBlockList = renumberBlockIndicesAfterDelete(sTmpPanelOpt.yAxisOptions[1].useBlockList, sDelIdx);
            }
            if (hasXAxis(chartTypeConverter(aPrev.type) as ChartType)) {
                sTmpPanelOpt.xAxisOptions = renumberXAxisAfterDelete(sTmpPanelOpt.xAxisOptions, sDelIdx);
            }
            return sTmpPanelOpt;
        });
    };
    const removeValue = (aId: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id ? { ...aItem, values: aItem.values.filter((aItem: any) => aItem.id !== aId) } : aItem;
                }),
            };
        });
    };
    const removeFilter = (aId: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id ? { ...aItem, filter: aItem.filter.filter((aItem: any) => aItem.id !== aId) } : aItem;
                }),
            };
        });
    };
    const HandleFold = () => {
        const sChangedBlockInfo = JSON.parse(JSON.stringify(pBlockInfo));
        sChangedBlockInfo.useCustom = !pBlockInfo.useCustom;
        if (pBlockInfo.useCustom) {
            sChangedBlockInfo.alias = sChangedBlockInfo.values[0].alias;
            sChangedBlockInfo.aggregator = sChangedBlockInfo.values[0].aggregator;
            sChangedBlockInfo.tag = '';
            sChangedBlockInfo.diff = pBlockInfo.values[0]?.diff ?? 'none';
        } else {
            sChangedBlockInfo.tag = '';
            sChangedBlockInfo.values = [{ ...sChangedBlockInfo.values[0], aggregator: pBlockInfo.aggregator, alias: pBlockInfo.alias, diff: pBlockInfo?.diff ?? 'none' }];
            sChangedBlockInfo.filter = [
                {
                    ...sChangedBlockInfo.filter[0],
                    column: sChangedBlockInfo.name,
                    useFilter: pBlockInfo.tag !== '' ? true : false,
                    operator: 'in',
                    value: pBlockInfo.tag && pBlockInfo.tag !== '' ? pBlockInfo.tag : '',
                    typingValue: pBlockInfo.tag !== '' ? `${sChangedBlockInfo.name} in (${sqlString(pBlockInfo.tag)})` : '',
                },
            ];
        }

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any) => {
                    return aItem.id === pBlockInfo.id ? sChangedBlockInfo : aItem;
                }),
            };
        });
    };
    // The check run's response, kept so a failed check can show the server's reason.
    const validationFormula = async (aFormula: string): Promise<{ ok: boolean; res?: any }> => {
        const sParsedFormula = replaceVariablesInTql(aFormula, pVariables, {
            interval: { IntervalType: '', IntervalValue: 0 },
            start: '',
            end: '',
        });
        if (sParsedFormula.match(VARIABLE_REGEX)) return { ok: false };
        const sResult: any = await getTqlChart(
            `FAKE(json({[1709779542, 1]}))\nMAPVALUE(2, ${mathValueConverter(SqlResDataType(pPanelOption.type) === 'TIME_VALUE' ? '1' : '2', sParsedFormula)})\nJSON()`,
            'dsh'
        );
        return { ok: Boolean(sResult?.data?.success && sResult?.data?.data?.rows?.length), res: sResult };
    };
    const handleFormulaIconBtn = () => {
        if (sIsMath) {
            handleExitFormulaField();
        } else {
            // Calculate position for math input portal
            if (sMathRef.current) {
                const rect = sMathRef.current.getBoundingClientRect();
                setMathPosition({
                    top: rect.bottom + 4,
                    left: rect.left - 200,
                });
            }
            setIsMath(() => true);
        }
    };
    const handleExitFormulaField = async (aIsOutside?: boolean) => {
        if (aIsOutside && sFormulaSelection) return setFormulaSelection(() => false);
        if (!sIsMath) return;
        if (!pBlockInfo?.math || pBlockInfo?.math === '') return setIsMath(false);
        const sResValidation = await validationFormula(pBlockInfo?.math);
        if (sResValidation.ok) {
            setIsMath(false);
            setOption('isValidMath', true);
        } else {
            setOption('isValidMath', false);
            showFormulaError(sResValidation.res);
            setIsMath(false);
        }
    };
    const handleEnterKey = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape' || e.key === 'Enter') handleExitFormulaField();
    };
    /** Update Table + Rollup */
    const HandleTable = async () => {
        setIsLoadingRollup(() => true);
        // Rollup
        setRollupTabls(await getRollupTableList());
        // Table
        await pGetTables();
        setIsLoadingRollup(() => false);
    };
    const handleTagSelect = (aSelectedTag: string) => {
        changedOption('tag', { target: { value: aSelectedTag } });
    };
    const checkTransformDataUsage = () => {
        if (getUsedTransformList.includes(pBlockOrder)) return true;
        return false;
    };
    const getUsedTransformList = useMemo(() => {
        let result: number[] = [];
        if (pPanelOption?.transformBlockList && pPanelOption?.transformBlockList?.length > 0) {
            const tmpRes: Set<number> = new Set();
            pPanelOption?.transformBlockList.map((trxBlock: TransformBlockType) => {
                trxBlock.selectedBlockIdxList.forEach((idx: number) => tmpRes.add(idx));
            });
            result = Array.from(tmpRes);
        }
        return result;
    }, [pPanelOption.transformBlockList]);
    /** return agg list based on chart type */
    const getAggregatorList = useMemo((): string[] => {
        const sChartConvertType = chartTypeConverter(pPanelOption.type);
        const sChartDataType = SqlResDataType(sChartConvertType);

        if (sChartConvertType === 'geomap') return geomapAggregatorList;
        if (sChartDataType === 'TIME_VALUE') {
            let sAggregatorList = pBlockInfo.type === 'tag' ? tagAggregatorList : logAggregatorList;
            if (sChartConvertType === E_CHART_TYPE.ADV_SCATTER) sAggregatorList = sAggregatorList.filter((agg) => agg !== 'value');
            return SEPARATE_DIFF ? sAggregatorList : [...sAggregatorList, ...DIFF_LIST];
        }
        if (sChartDataType === 'NAME_VALUE') {
            if (pBlockInfo.table.includes('V$')) return nameValueVirtualAggList;
            else return nameValueAggregatorList;
        }
        return [];
    }, [pPanelOption.type]);
    /** return table list + virtual table list */
    // Check and fix invalid aggregator
    useEffect(() => {
        const sUseCustom = pBlockInfo.useCustom;
        const sChartDataType = SqlResDataType(chartTypeConverter(pPanelOption.type));
        let sAggList: string[] = [];
        if (sChartDataType === 'TIME_VALUE') sAggList = SEPARATE_DIFF ? tagAggregatorList : [...tagAggregatorList, ...DIFF_LIST];
        if (sChartDataType === 'NAME_VALUE') sAggList = nameValueAggregatorList;
        if (chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER) sAggList = sAggList.filter((agg) => agg !== 'value');

        const sIsValidAgg = sAggList.includes(sUseCustom ? pBlockInfo.values[0]?.aggregator : pBlockInfo.aggregator);
        // Set valid agg
        if (!sIsValidAgg && pPanelOption.type !== 'Geomap') {
            const sTempBlockInfo = JSON.parse(JSON.stringify(pBlockInfo));
            sTempBlockInfo.aggregator = chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER ? 'avg' : 'count';
            sTempBlockInfo.values[0]?.aggregator && (sTempBlockInfo.values[0].aggregator = chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER ? 'avg' : 'count');
            // Set option
            pSetPanelOption(() => {
                const sTmpBlockList = pPanelOption.blockList;
                sTmpBlockList[pBlockOrder] = sTempBlockInfo;
                return {
                    ...pPanelOption,
                    blockList: sTmpBlockList,
                };
            });
        }
    }, [pPanelOption.type, pBlockInfo.aggregator, pBlockInfo.values, pBlockInfo.useCustom]);

    const getTableList = useMemo((): TableSelectOption[] => {
        const sSortedTableList = [...pTableList].sort((aTable: any, bTable: any) => {
            const aType = getTableType(aTable[4]);
            const bType = getTableType(bTable[4]);
            return TableTypeOrderList.indexOf(aType) - TableTypeOrderList.indexOf(bType);
        });

        const sTableList = sSortedTableList.map((aItem: any) => tableSelectOptionOf(aItem[3], getTableType(aItem[4])));

        if (pPanelOption.type === 'Gauge' || pPanelOption.type === 'Pie' || pPanelOption.type === 'Liquid fill') {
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
        } else {
            // Time_value data chart reset
            const sChartDataType = SqlResDataType(chartTypeConverter(pPanelOption.type)) === 'TIME_VALUE';
            const sTargetChart = pPanelOption.blockList?.[0]?.table?.includes('V$');
            if (sTargetChart && sChartDataType) {
                pSetPanelOption((aPrev: any) => {
                    const sDefaultBlockList = createDefaultTagTableOption(pTableList[0][1], pTableList[0], getTableType(pTableList[0][4]), '');
                    return {
                        ...aPrev,
                        blockList: sDefaultBlockList.map((aBlock: any, aIdx: number) => ({
                            ...aBlock,
                            customFullTyping: deactivateFullTyping(aPrev.blockList?.[aIdx] ?? aBlock),
                        })),
                    };
                });
            }
            return sTableList;
        }
        // pTableList belongs in here: the refresh button beside the Table label calls pGetTables(),
        // and without the dependency the option list kept whatever it held when the panel opened.
    }, [pPanelOption.type, pTableList]);
    /** return use duration */
    const getUseDuration = () => {
        if (pBlockInfo.type.toUpperCase() === 'LOG' && pBlockInfo.time.toUpperCase() !== '_ARRIVAL_TIME') return true;
        else return false;
    };
    /** init */
    const init = async () => {
        const sTable = findTableRow(pTableList, pBlockInfo.table, pBlockInfo.userName);
        if (!sTable) return;
        const sIsVirtualTable = pBlockInfo.table.includes('V$');
        const sTableType = getTableType(sTable[4]);
        const sSelectedType = sIsVirtualTable ? 'vir_tag' : sTableType;
        setSelectedTableType(sSelectedType);
        getColumnList(pBlockInfo.table);
        setOption(sTableType, pBlockInfo.tag);
    };
    /**
     * `init()` has to wait for `pTableList`, which is why this is not a mount-only effect.
     *
     * CreatePanel renders the block list as soon as the panel has an id and fetches its table list
     * afterwards, so a block always mounts with `pTableList` still empty. `init()` then fails to
     * resolve its own table and returns without setting either the table type or the column list —
     * and nothing ran it again. A panel reopened from a saved board therefore sat with
     * `sSelectedTableType` at `''` and no columns: the Time and Value pickers had nothing to
     * offer, and neither could say why, since both messages treat an empty column list as a load
     * still in flight.
     *
     * Re-running while the type is unresolved fixes that. The guard is what keeps a later refresh
     * of `pTableList` from overwriting `vir_tag` / `variable_tag`, which are UI states no table row
     * can reproduce, and it also stops the retry once a table genuinely cannot be found.
     */
    useEffect(() => {
        init();
    }, []);

    useEffect(() => {
        if (!sFilterTagDialogInfo.isOpen) return;
        const sFilterExists = pBlockInfo.filter?.some((aFilter: any) => aFilter.id === sFilterTagDialogInfo.filterId);
        if (!sFilterExists) handleCloseFilterTagDialog();
    }, [pBlockInfo.filter, sFilterTagDialogInfo.filterId, sFilterTagDialogInfo.isOpen]);

    const handleExitCustomField = async () => {
        if (!pBlockInfo?.customFullTyping.use) return setIsValidCustomQuery(true);
        if (sIsValidCustomQuery) return;
        const sQuery = replaceVariablesInTql(pBlockInfo?.customFullTyping.text, pVariables, {
            interval: { IntervalType: 'min', IntervalValue: 20 },
            start: '1700000000',
            end: '1700000000',
        });
        if (sQuery === '') return setIsValidCustomQuery(true);
        const sResult: any = await getTqlChart(`SQL(${tqlString(sQuery)})\nJSON()`, 'dsh');
        if (!sResult?.data?.success) {
            showFormulaError(sResult);
            setIsValidCustomQuery(false);
            return;
        }
        setIsValidCustomQuery(true);
    };

    useOutsideClick(sMathRef, () => handleExitFormulaField(true));
    useDebounce([pBlockInfo?.customFullTyping.use, pBlockInfo?.customFullTyping.text], handleExitCustomField, 1000);

    useEffect(() => {
        if (!pShouldFocusTag) return;
        sTagInputRef.current?.focus();
        sTagInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [pShouldFocusTag]);

    const sIsVirtualStatTable = sSelectedTableType === 'vir_tag';
    const sPrimaryValue = pBlockInfo.values?.[0];
    const sPrimaryJsonColumn = sPrimaryValue ? getJsonColumnFromValue(sPrimaryValue.value) : '';
    const sPrimaryJsonKey = sPrimaryValue ? getJsonKeyFromValue(sPrimaryValue.value, sPrimaryValue.jsonKey) : '';

    return (
        <>
            <Page style={{ borderRadius: 'calc(4px * var(--neo-radius-scale, 1))', border: '1px solid var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', gap: '6px', height: 'auto', display: 'table' }} data-testid={`series-block-${encodeURIComponent(pBlockInfo.id)}`}>
                {/* TABLE */}
                <Page.ContentBlock style={{ padding: '4px', ...FIELD_STACK_STYLE }} pHoverNone>
                    <Page.DpRow style={{ width: '100%', justifyContent: 'end', paddingBottom: '8px' }}>
                        <Button.Group>
                            <FullQueryHelper pIsShow={pBlockInfo.customFullTyping.use} />
                            <Button
                                size="side"
                                variant="ghost"
                                active={pBlockInfo.customFullTyping.use}
                                disabled={!(pPanelOption.type === 'Line' || pPanelOption.type === 'Bar')}
                                icon={<GoPencil size={14} />}
                                data-testid="full-typing-toggle"
                                onClick={() => changedOptionFullTyping('use', { target: { value: !pBlockInfo.customFullTyping.use } })}
                                aria-label={t(pBlockInfo.customFullTyping.use ? 'panel-block.select-mode.label' : 'panel-block.typing-mode.label')}
                                isToolTip
                                toolTipContent={t(pBlockInfo.customFullTyping.use ? 'panel-block.selecting.label' : 'panel-block.typing.label')}
                            />
                            <div ref={sMathRef} style={{ position: 'relative', display: 'flex', alignContent: 'center' }}>
                                <Button
                                    size="side"
                                    variant="ghost"
                                    active={pBlockInfo?.math && pBlockInfo?.math !== ''}
                                    disabled={chartTypeConverter(pPanelOption.type) === 'geomap' || pBlockInfo.customFullTyping.use}
                                    icon={
                                        <div style={{ width: '16px', height: '16px', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                                            {pBlockInfo?.isValidMath ? (
                                                pBlockInfo?.math && pBlockInfo?.math !== '' ? (
                                                    <TbMath size={14} />
                                                ) : (
                                                    <TbMathOff size={14} />
                                                )
                                            ) : (
                                                <div style={{ width: '16px', height: '16px', display: 'flex' }}>
                                                    <div style={{ display: 'flex', justifyContent: 'end', position: 'absolute', top: '-6px', right: '-3px' }}>
                                                        <BadgeStatus />
                                                    </div>
                                                    {pBlockInfo?.math && pBlockInfo?.math !== '' ? <TbMath size={16} /> : <TbMathOff size={16} />}
                                                </div>
                                            )}
                                        </div>
                                    }
                                    onClick={handleFormulaIconBtn}
                                    data-testid="formula-toggle"
                                    aria-label={t('panel-block.formula.label')}
                                    isToolTip
                                    toolTipContent={!pBlockInfo?.math || pBlockInfo?.math === '' ? t('panel-block.formula.label') : pBlockInfo?.math}
                                />
                                {sIsMath &&
                                    createPortal(
                                        <div
                                            className="math-typing-wrap"
                                            data-testid="dashboard-panel-editor-formula"
                                            style={{
                                                width: '200px',
                                                height: '26px',
                                                position: 'fixed',
                                                top: `${sMathPosition.top}px`,
                                                left: `${sMathPosition.left}px`,
                                                backgroundColor: 'var(--neo-menu-bg, #2d2d2d)',
                                                border: '1px solid var(--neo-menu-border, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)))',
                                                borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                zIndex: 9999,
                                                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3)',
                                            }}
                                            onKeyDown={handleEnterKey}
                                            onMouseDown={() => setFormulaSelection(() => true)}
                                            onMouseUp={() => setFormulaSelection(() => false)}
                                        >
                                            <DSInput
                                                type="text"
                                                autoFocus
                                                value={pBlockInfo?.math}
                                                placeholder={!pBlockInfo?.math || pBlockInfo?.math === '' ? 'value * 1.0' : ''}
                                                onChange={(e) => changedOption('math', e)}
                                                data-testid="formula-input"
                                                size="sm"
                                                style={{ width: '200px', height: '26px' }}
                                            />
                                        </div>,
                                        document.body
                                    )}
                            </div>
                            <Button
                                size="side"
                                variant="ghost"
                                disabled={pBlockCount.addable ? false : pBlockInfo?.isVisible ? false : true}
                                icon={pBlockInfo?.isVisible ? <VscEye size={16} /> : <VscEyeClosed size={16} />}
                                onClick={() => setOption('isVisible', !pBlockInfo?.isVisible)}
                                data-testid="visibility-toggle"
                                aria-label={t(pBlockInfo?.isVisible ? 'panel-block.hide-series.label' : 'panel-block.show-series.label')}
                                isToolTip
                                toolTipContent={t(pBlockInfo?.isVisible ? 'panel-block.visible.label' : 'panel-block.invisible.label')}
                            />
                            <ColorPicker
                                color={pBlockInfo.color}
                                onChange={(color: string) => setOption('color', color)}
                                data-testid="color"
                                disabled={
                                    chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.TEXT ||
                                    (chartTypeConverter(pPanelOption.type) === E_CHART_TYPE.ADV_SCATTER && pPanelOption.xAxisOptions[0].useBlockList[0] === pBlockOrder)
                                }
                                tooltipContent={t('panel-block.color.label')}
                            />
                            <Button
                                size="side"
                                variant="ghost"
                                disabled={!isCollapsibleTableType(sSelectedTableType) || pPanelOption.type === 'Geomap' || pBlockInfo.customFullTyping.use}
                                icon={sSelectedTableType === 'tag' && pBlockInfo.useCustom ? <BsArrowsCollapse size={14} /> : <BsArrowsExpand size={14} />}
                                onClick={isCollapsibleTableType(sSelectedTableType) ? () => HandleFold() : () => {}}
                                data-testid="fold-toggle"
                                aria-label={t(pBlockInfo.useCustom ? 'panel-block.collapse.label' : 'panel-block.expand.label')}
                                isToolTip
                                toolTipContent={t(pBlockInfo.useCustom ? 'panel-block.collapse.label' : 'panel-block.expand.label')}
                            />
                            <Button
                                size="side"
                                variant="ghost"
                                disabled={pPanelOption.blockList.length === 1 || checkTransformDataUsage()}
                                icon={<Close size={16} />}
                                onClick={pPanelOption.blockList.length !== 1 ? () => deleteSeries() : () => {}}
                                data-testid="delete"
                                aria-label={t('panel-block.delete-series.label')}
                                isToolTip
                                toolTipContent={
                                    pPanelOption.blockList.length === 1
                                        ? t('panel-block.delete-last.label')
                                        : checkTransformDataUsage()
                                          ? t('panel-block.delete-in-use.label')
                                          : t('panel-block.delete.label')
                                }
                            />
                        </Button.Group>
                    </Page.DpRow>
                    {pBlockInfo.useCustom && !pBlockInfo.customFullTyping.use && (
                        <div style={{ display: !pBlockInfo.useCustom ? 'none' : '' }} className="row-header-left">
                            {/* TABLE */}
                            <Page.DpRow style={FIELD_ROW_STYLE}>
                                <TableInputSelect
                                    label={
                                        <>
                                            {t('panel-block.table.label')}
                                            <Button
                                                size="side"
                                                variant="ghost"
                                                icon={<Refresh size={12} />}
                                                onClick={HandleTable}
                                                data-testid="table-refresh"
                                                disabled={sIsLoadingRollup}
                                                style={{ marginLeft: '4px' }}
                                            />
                                        </>
                                    }
                                    options={getTableList}
                                    data-testid="table"
                                    menuTestId="dashboard-panel-editor-select-menu"
                                    value={pBlockInfo.table}
                                    onInputChange={(aValue: string) => changedOption('table', { target: { value: aValue, name: 'customInput' } })}
                                    onSelectChange={(aValue: string) => changedOption('table', { target: { value: aValue, name: 'customSelect' } })}
                                    style={FIELD_STYLE}
                                />
                                {sIsVirtualStatTable && sPrimaryValue ? (
                                    <>
                                        <InputSelect
                                            label={t('panel-block.value.label')}
                                            data-testid="value-field"
                                            menuTestId="dashboard-panel-editor-select-menu"
                                            labelPosition="left"
                                            labelAlign="right"
                                            type="text"
                                            options={sValueFieldColumnList.map((aItem: any) => ({
                                                label: isJsonTypeColumn(aItem[1]) ? `${aItem[0]} (JSON)` : aItem[0],
                                                value: aItem[0],
                                            }))}
                                            value={getValueFieldFromValue(sPrimaryValue.value)}
                                            onChange={(aEvent: any) => changeValueOption('value', aEvent, sPrimaryValue.id, 'values')}
                                            selectValue={getValueFieldFromValue(sPrimaryValue.value)}
                                            onSelectChange={(value: string) => changeValueOption('value', { target: { value } }, sPrimaryValue.id, 'values')}
                                            disabled={!sValueFieldColumnList[0]}
                                            placeholder={sHasNoValueField ? t('panel-block.no-value.label') : undefined}
                                            variant={sHasNoValueField ? 'error' : 'default'}
                                            size="md"
                                            style={sPrimaryJsonColumn ? FIELD_STYLE : WIDE_FIELD_STYLE}
                                        />
                                        {sPrimaryJsonColumn ? (
                                            <InputSelect
                                                label={t('panel-block.json-key.label')}
                                                data-testid="json-key"
                                                menuTestId="dashboard-panel-editor-select-menu"
                                                labelPosition="left"
                                                labelAlign="right"
                                                type="text"
                                                options={getJsonKeyOptions(sPrimaryJsonColumn)}
                                                value={sJsonKeyInputDraft ?? displayJsonPathLabel(sPrimaryJsonKey)}
                                                onChange={(aEvent: any) => setJsonKeyInputDraft(aEvent.target.value)}
                                                onBlur={commitJsonKeyInput}
                                                selectValue={sPrimaryJsonKey}
                                                onSelectChange={(value: string) => {
                                                    setJsonKeyInputDraft(undefined);
                                                    changeJsonKeyOption(value, sPrimaryValue.id);
                                                }}
                                                size="md"
                                                style={FIELD_STYLE}
                                            />
                                        ) : null}
                                    </>
                                ) : (
                                    <InputSelect
                                        label={t('panel-block.time.label')}
                                        data-testid="time-field"
                                        menuTestId="dashboard-panel-editor-select-menu"
                                        labelPosition="left"
                                        labelAlign="right"
                                        type="text"
                                        options={sTimeFieldColumnList.map((aItem: any) => ({ label: aItem[0], value: aItem[0] }))}
                                        value={pBlockInfo.time}
                                        onChange={(aEvent: any) => changedOption('time', { target: { value: aEvent.target.value, name: 'customInput' } })}
                                        selectValue={pBlockInfo.time}
                                        onSelectChange={(value: string) => changedOption('time', { target: { value, name: 'customSelect' } })}
                                        disabled={!sTimeFieldColumnList[0]}
                                        placeholder={sHasNoTimeField ? t('panel-block.no-time.label') : undefined}
                                        variant={sHasNoTimeField ? 'error' : 'default'}
                                        size="md"
                                        style={WIDE_FIELD_STYLE}
                                    />
                                )}
                            </Page.DpRow>
                        </div>
                    )}
                    {pBlockInfo.customFullTyping.use && (
                        <div ref={sCustomQueryRef} style={{ position: 'relative' }}>
                            <Textarea
                                placeholder={FULL_TYPING_QUERY_PLACEHOLDER}
                                value={pBlockInfo.customFullTyping.text}
                                onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => changedOptionFullTyping('text', event)}
                                data-testid="full-typing-sql"
                                onFocus={(e) => e.target.setSelectionRange(0, pBlockInfo?.customFullTyping?.text?.length)}
                                autoFocus
                                fullWidth
                                size="md"
                                resize="vertical"
                            />
                            {!sIsValidCustomQuery && (
                                <div style={{ display: 'flex', justifyContent: 'end', position: 'absolute', top: '-4px', right: '0px' }} data-testid="full-typing-invalid">
                                    <BadgeStatus />
                                </div>
                            )}
                        </div>
                    )}
                    {!pBlockInfo.useCustom && !pBlockInfo.customFullTyping.use ? (
                        <div className={fieldStyles['field-stack']} style={FIELD_STACK_STYLE}>
                            <Page.DpRow style={FIELD_ROW_STYLE}>
                                <TableInputSelect
                                    label={
                                        <>
                                            {t('panel-block.table.label')}
                                            <Button size="side" variant="ghost" icon={<Refresh size={12} />} onClick={HandleTable} disabled={sIsLoadingRollup} style={{ marginLeft: '4px' }} data-testid="table-refresh" />
                                        </>
                                    }
                                    options={getTableList}
                                    data-testid="table"
                                    menuTestId="dashboard-panel-editor-select-menu"
                                    value={pBlockInfo.table}
                                    onInputChange={(aValue: string) => changedOption('table', { target: { value: aValue, name: 'customInput' } })}
                                    onSelectChange={(aValue: string) => changedOption('table', { target: { value: aValue, name: 'customSelect' } })}
                                    style={FIELD_STYLE}
                                />

                                {sSelectedTableType !== 'vir_tag' ? (
                                    <InputSelect
                                        label={t('panel-block.time.label')}
                                        data-testid="time-field"
                                        menuTestId="dashboard-panel-editor-select-menu"
                                        labelPosition="left"
                                        labelAlign="right"
                                        type="text"
                                        options={sTimeFieldColumnList.map((aItem: any) => ({ label: aItem[0], value: aItem[0] }))}
                                        value={pBlockInfo.time}
                                        onChange={(aEvent: any) => changedOption('time', { target: { value: aEvent.target.value, name: 'customInput' } })}
                                        selectValue={pBlockInfo.time}
                                        onSelectChange={(value: string) => changedOption('time', { target: { value, name: 'customSelect' } })}
                                        disabled={!sTimeFieldColumnList[0]}
                                        placeholder={sHasNoTimeField ? t('panel-block.no-time.label') : undefined}
                                        variant={sHasNoTimeField ? 'error' : 'default'}
                                        size="md"
                                        style={WIDE_FIELD_STYLE}
                                    />
                                ) : null}
                            </Page.DpRow>
                            {sSelectedTableType !== 'vir_tag' ? (
                                <Page.DpRow style={FIELD_ROW_STYLE}>
                                    <div className={fieldStyles['align-spacer']} style={FIELD_ALIGN_SPACER_STYLE} />
                                    <InputSelect
                                        label={t('panel-block.value.label')}
                                        data-testid="value-field"
                                        menuTestId="dashboard-panel-editor-select-menu"
                                        labelPosition="left"
                                        labelAlign="right"
                                        type="text"
                                        options={sValueFieldColumnList.map((aItem: any) => ({
                                            label: isJsonTypeColumn(aItem[1]) ? `${aItem[0]} (JSON)` : aItem[0],
                                            value: aItem[0],
                                        }))}
                                        value={getValueFieldFromValue(pBlockInfo.value)}
                                        onChange={(aEvent: any) => changedOption('value', { target: { value: aEvent.target.value, name: 'customInput' } })}
                                        selectValue={getValueFieldFromValue(pBlockInfo.value)}
                                        onSelectChange={(value: string) => changedOption('value', { target: { value, name: 'customSelect' } })}
                                        placeholder={sHasNoValueField ? t('panel-block.no-value.label') : undefined}
                                        variant={sHasNoValueField ? 'error' : 'default'}
                                        size="md"
                                        style={getJsonColumnFromValue(pBlockInfo.value) ? FIELD_STYLE : WIDE_FIELD_STYLE}
                                    />
                                    {getJsonColumnFromValue(pBlockInfo.value) ? (
                                        <InputSelect
                                            label={t('panel-block.json-key.label')}
                                            data-testid="json-key"
                                            menuTestId="dashboard-panel-editor-select-menu"
                                            labelPosition="left"
                                            labelAlign="right"
                                            type="text"
                                            options={getJsonKeyOptions(getJsonColumnFromValue(pBlockInfo.value))}
                                            value={sJsonKeyInputDraft ?? displayJsonPathLabel(getJsonKeyFromValue(pBlockInfo.value, pBlockInfo.jsonKey))}
                                            onChange={(aEvent: any) => setJsonKeyInputDraft(aEvent.target.value)}
                                            onBlur={commitJsonKeyInput}
                                            selectValue={getJsonKeyFromValue(pBlockInfo.value, pBlockInfo.jsonKey)}
                                            onSelectChange={(value: string) => {
                                                setJsonKeyInputDraft(undefined);
                                                changeJsonKeyOption(value);
                                            }}
                                            size="md"
                                            style={FIELD_STYLE}
                                        />
                                    ) : null}
                                </Page.DpRow>
                            ) : null}
                            <Page.DpRow style={FIELD_ROW_STYLE}>
                                {!sIsTaglessTable &&
                                    (!pBlockInfo.table.match(VARIABLE_REGEX) && pBlockInfo?.tableInfo?.length > 0 ? (
                                        <DSInput
                                            ref={sTagInputRef}
                                            data-testid="tag"
                                            label={t('panel-block.tag.label')}
                                            labelPosition="left"
                                            labelAlign="right"
                                            type="text"
                                            value={pBlockInfo.tag}
                                            onChange={(e) => changedOption('tag', e)}
                                            error={sHasMissingTag ? t('panel-block.tag-required.error') : undefined}
                                            size="md"
                                            style={FIELD_STYLE}
                                            rightIcon={<Button size="icon" variant="ghost" onClick={() => setIsTagDialogOpen(true)} icon={<MdOutlineOpenInNew />} data-testid="tag-picker-open" />}
                                        />
                                    ) : (
                                        <DSInput
                                            ref={sTagInputRef}
                                            data-testid="tag"
                                            style={FIELD_STYLE}
                                            size="md"
                                            label={t('panel-block.tag.label')}
                                            labelPosition="left"
                                            labelAlign="right"
                                            type="text"
                                            value={pBlockInfo.tag}
                                            onChange={(aEvent: any) => changedOption('tag', { target: { value: aEvent.target.value, name: 'customInput' } })}
                                            error={sHasMissingTag ? t('panel-block.tag-required.error') : undefined}
                                        />
                                    ))}
                                <InputSelect
                                    label={t('panel-block.aggregator.label')}
                                    data-testid="aggregator"
                                    menuTestId="dashboard-panel-editor-select-menu"
                                    labelPosition="left"
                                    labelAlign="right"
                                    type="text"
                                    options={getAggregatorList.map((opt: string) => ({ label: opt, value: opt }))}
                                    value={pBlockInfo.aggregator}
                                    onChange={(aEvent: any) => changedOption('aggregator', { target: { value: aEvent.target.value, name: 'customInput' } })}
                                    selectValue={pBlockInfo.aggregator}
                                    onSelectChange={(value: string) => changedOption('aggregator', { target: { value, name: 'customSelect' } })}
                                    size="md"
                                    style={FIELD_STYLE}
                                />
                                {SEPARATE_DIFF && (
                                    <InputSelect
                                        label={t('panel-block.diff.label')}
                                        data-testid="diff"
                                        menuTestId="dashboard-panel-editor-select-menu"
                                        labelPosition="left"
                                        labelAlign="right"
                                        type="text"
                                        options={['none'].concat(DIFF_LIST).map((opt: string) => ({ label: opt, value: opt }))}
                                        value={pBlockInfo?.diff || 'none'}
                                        onChange={(aEvent: any) => changedOption('diff', { target: { value: aEvent.target.value, name: 'customInput' } })}
                                        selectValue={pBlockInfo?.diff || 'none'}
                                        onSelectChange={(value: string) => changedOption('diff', { target: { value, name: 'customSelect' } })}
                                        size="sm"
                                        style={FIELD_STYLE}
                                    />
                                )}
                                <DSInput
                                    label={t('panel-block.alias.label')}
                                    data-testid="alias"
                                    labelPosition="left"
                                    labelAlign="right"
                                    type="text"
                                    value={pBlockInfo.alias}
                                    onChange={(e) => changedOption('alias', e)}
                                    size="md"
                                    style={FIELD_STYLE}
                                />
                            </Page.DpRow>
                        </div>
                    ) : (
                        <></>
                    )}
                    {/* VALUE */}
                    {!pBlockInfo.customFullTyping.use && pBlockInfo.useCustom
                        ? pBlockInfo.values.map((aItem: any, aIdx: number) => {
                              return (
                                  <Value
                                      key={aItem.id}
                                      pChangeValueOption={changeValueOption}
                                      pAddValue={addValue}
                                      pRemoveValue={removeValue}
                                      pBlockInfo={pBlockInfo}
                                      pValue={aItem}
                                      pIdx={aIdx}
                                      pColumnList={sValueFieldColumnList}
                                      pJsonPathOptions={sJsonPathOptions}
                                      pChangeJsonKeyOption={changeJsonKeyOption}
                                      pPanelOption={pPanelOption}
                                      pAggList={getAggregatorList}
                                      pHasNoValueField={sHasNoValueField}
                                      pHideValueFieldRow={sIsVirtualStatTable && aIdx === 0}
                                  />
                              );
                          })
                        : null}
                    {/* FILTER */}
                    {!pBlockInfo.customFullTyping.use && pBlockInfo.useCustom
                        ? pBlockInfo.filter.map((aItem: any, aIdx: number) => {
                              return (
                                  <Filter
                                      key={aItem.id}
                                      pColumnList={sFilteredColumnList}
                                      pBlockInfo={pBlockInfo}
                                      pFilterInfo={aItem}
                                      pChangeValueOption={changeValueOption}
                                      pIdx={aIdx}
                                      pAddFilter={addFilter}
                                      pRemoveFilter={removeFilter}
                                  />
                              );
                          })
                        : null}
                </Page.ContentBlock>
                {/* DURATION */}
                {pBlockInfo.useCustom && !pBlockInfo.customFullTyping.use && getUseDuration() ? <Duration pBlockInfo={pBlockInfo} pSetPanelOption={pSetPanelOption} /> : <></>}
            </Page>
            {sIsTagDialogOpen && !sIsTaglessTable && (
                <TagSelectDialog
                    pTable={pBlockInfo.table}
                    pCallback={handleTagSelect}
                    pBlockOption={pBlockInfo}
                    pIsOpen={sIsTagDialogOpen}
                    pCloseModal={() => setIsTagDialogOpen(false)}
                    pInitialTag={pBlockInfo.tag}
                />
            )}
            {sFilterTagDialogInfo.isOpen && !sIsTaglessTable && (
                <TagSelectDialog
                    pTable={pBlockInfo.table}
                    pCallback={handleFilterTagSelect}
                    pBlockOption={pBlockInfo}
                    pIsOpen={sFilterTagDialogInfo.isOpen}
                    pCloseModal={handleCloseFilterTagDialog}
                    pInitialTag={sFilterTagDialogInfo.initialValue}
                />
            )}
        </>
    );
};
