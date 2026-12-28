import { showTranslatedToast } from '@/i18n/LiveText';
import { generateUUID } from '@/utils';
import { SEPARATE_DIFF, createDefaultTagTableOption, getTableType } from '@/utils/dashboardUtil';
import { DEFAULT_FILTER_OPERATOR, typedFilterSql, normalizeFilterOperator } from '@/utils/dashboardFilterOperators';
import { useState } from 'react';
import Filter from '../Filter';
import Value, { JsonKeyInput } from '../Value';
import { Toast } from '@/design-system/components';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { enterFullTyping, exitFullTyping, fullTypingAfterTableChange, updateFullTypingText } from '@/utils/fullTypingDateBin';
import { jsonPathInputToStoredPath } from '@/utils/dashboardJsonValue';
import { findColumnByName } from '@/utils/timeFieldColumns';
import { expandedTagFilters, quoteFilter } from '@/utils/dashboardConditions';
import type { BlockProps } from './types';
import { baseTable } from './model';
import { canDeleteSeries, deleteQueryRow } from '@/utils/helpers/Dashboard/BlockHelper';
import { useBlockMetadata } from './useBlockMetadata';
import { useBlockValidation } from './useBlockValidation';

function useBlockBody(props: BlockProps) {
    const { pBlockInfo, pPanelOption, pTableList, pSetPanelOption, pBlockOrder, rowKey, rowIndex } = props;
    const currentIndex = () => rowKey && rowIndex ? rowIndex(rowKey) : pBlockOrder;
    const metadata = useBlockMetadata(props, currentIndex);
    const { getJsonValueUpdate, getJsonColumnFromValue, setSelectedTableType, sJsonPathOptions, getJsonKeyFromValue, getJsonKeyOptions } = metadata;
    const [sIsTagDialogOpen, setIsTagDialogOpen] = useState<boolean>(false);
    const setOption = (aKey: string, aData: any, silent = false) => {
        const update = silent ? props.syncPanel ?? pSetPanelOption : pSetPanelOption;
        update((aPrev: any) => {
            if (!Array.isArray(aPrev.blockList)) return aPrev;
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex() ? { ...aItem, [aKey]: aData } : aItem;
                }),
            };
        });
    };

    const validation = useBlockValidation(props, (field, value) => setOption(field, value, true));
    const { setIsValidCustomQuery } = validation;
    const changedOption = (aKey: string, aData: any) => {
        if (aKey === 'table') {
            const base = baseTable({ table: aData.target.value });
            const sIsVirtualTable = !!base;
            const sTargetTableName = base ?? aData.target.value;
            const sTargetTable = pTableList.find((aItem: any) => aItem[3] === sTargetTableName);
            const sIsVariable = aData.target.value.match(VARIABLE_REGEX);

            if (aData.target.name === 'customInput') {
                setSelectedTableType('variable_tag');
                pSetPanelOption((aPrev: any) => {
                    return {
                        ...aPrev,
                        blockList: aPrev.blockList.map((block: any, index: number) => {
                            if (index === currentIndex())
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
            else if (sTargetTable) setSelectedTableType(getTableType(sTargetTable[4]));
            else return;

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

            pSetPanelOption((previous: any) => ({
                ...previous,
                blockList: previous.blockList.map((block: any, i: number) => i === currentIndex()
                    ? { ...sDefaultBlockOption[0], id: generateUUID(), color: block.color, customFullTyping: fullTypingAfterTableChange(block) }
                    : block),
            }));
        } else if (aKey === 'aggregator' && !SEPARATE_DIFF) {
            if (aData.target.name === 'customInput') setSelectedTableType('variable_tag');

            const sDiffVal: boolean = aData.target.value?.toUpperCase()?.includes('diff'.toUpperCase());
            pSetPanelOption((aPrev: any) => {
                return {
                    ...aPrev,
                    blockList: aPrev.blockList.map((aItem: any, index: number) => {
                        return index === currentIndex() ? { ...aItem, aggregator: aData.target.value, diff: sDiffVal ? aData.target.value : 'none' } : aItem;
                    }),
                };
            });
        } else {
            if (aData.target.name === 'customInput') setSelectedTableType('variable_tag');
            pSetPanelOption((aPrev: any) => {
                return {
                    ...aPrev,
                    blockList: aPrev.blockList.map((aItem: any, index: number) => {
                        if (index === currentIndex()) {
                            const sNextValue = Object.keys(aData.target).includes('checked') ? aData.target.checked : aData.target.value;
                            const sTmpItem =
                                aKey === 'value'
                                    ? { ...aItem, ...getJsonValueUpdate(sNextValue, aItem.value, aItem.jsonKey) }
                                    : { ...aItem, [aKey]: sNextValue };
                            if (aKey === 'time') sTmpItem.duration = { from: '', to: '' };
                            if (aKey === 'math') sTmpItem.isValidMath = true;
                            if (aKey === 'value' && !aItem.useCustom) {
                                sTmpItem.values = aItem.values.map((v: any, idx: number) => (idx === 0 ? { ...v, ...getJsonValueUpdate(sNextValue, v.value, v.jsonKey) } : v));
                            }
                            return sTmpItem;
                        } else return aItem;
                    }),
                };
            });
        }
    };
    const renderJsonKey = (valueIndex?: number) => {
        const collapsed = valueIndex === undefined;
        const source = collapsed ? pBlockInfo : pBlockInfo.values[valueIndex];
        // An empty read hides untouched inputs, but cannot invalidate an edit on the same column.
        const readColumn = metadata.emptyColumns ? metadata.getValueFieldFromValue : getJsonColumnFromValue;
        const column = readColumn(source.value);
        if (!column) return null;
        const savedKey = getJsonKeyFromValue(source.value, source.jsonKey);
        // Identical legacy ids cannot identify a moved value. Keep the original object in that case.
        const ambiguous = !collapsed && pBlockInfo.values.some((v: any, i: number) => i !== valueIndex && v.id === source.id);
        const commit = (text: string) => pSetPanelOption((previous: any) => {
            const index = rowKey && rowIndex ? rowIndex(rowKey, props.tableRevision) : pBlockOrder;
            const block = previous.blockList?.[index];
            if (!block || block.id !== pBlockInfo.id || block.table !== pBlockInfo.table || block.useCustom !== pBlockInfo.useCustom) return previous;
            const current = collapsed ? block : block.values?.[valueIndex];
            if (!current || current.id !== source.id || (ambiguous && current !== source) ||
                readColumn(current.value) !== column || getJsonKeyFromValue(current.value, current.jsonKey) !== savedKey) return previous;
            const jsonKey = jsonPathInputToStoredPath(text, sJsonPathOptions[column]);
            const blocks = [...previous.blockList];
            const values = block.values.map((value: any, i: number) => i === (valueIndex ?? 0) ? { ...value, jsonKey } : value);
            blocks[index] = collapsed ? { ...block, jsonKey, values } : { ...block, values };
            return { ...previous, blockList: blocks };
        });
        return <JsonKeyInput key={JSON.stringify([rowKey, valueIndex, props.tableRevision, column])}
            available={!metadata.emptyColumns}
            savedKey={savedKey} identity={ambiguous ? source : source.id} options={getJsonKeyOptions(column)} onCommit={commit} markDirty={props.markDirty} />;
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
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    if (index === currentIndex()) {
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
    const changeValueOption = (aKey: string, aData: any, aId: string, aChangedKey: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex()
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
                                      const next = { ...bItem, operator: sOperator, useFilter: sUseFilter, [aKey]: aData.target.value };
                                      if (aKey === 'useTyping' && aData.target.value && bItem.useFilter) {
                                          const column = Array.isArray(aItem.tableInfo) && findColumnByName(aItem.tableInfo, bItem.column);
                                          const typed = (quote: boolean) => typedFilterSql(bItem.column, sOperator, bItem.value, quote);
                                          const sTypingValue = column ? typed(quoteFilter(aItem, column[0])) : bItem.typingValue;
                                          if (!column && sTypingValue !== typed(true) && sTypingValue !== typed(false)) return bItem;
                                          next.typingValue = sTypingValue;
                                      }
                                      return next;
                                  } else if (aChangedKey === 'values' && aKey === 'aggregator' && !SEPARATE_DIFF) {
                                      const sDiffVal: boolean = aData?.target?.value?.toUpperCase().includes('diff'.toUpperCase());
                                      return { ...bItem, aggregator: aData.target.value, diff: sDiffVal ? aData.target.value : 'none' };
                                  } else {
                                      if (bItem.id !== aId) return bItem;
                                      const sNextValue = Object.keys(aData.target).includes('checked') ? aData.target.checked : aData.target.value;
                                      if (aKey === 'value') return { ...bItem, ...getJsonValueUpdate(sNextValue, bItem.value, bItem.jsonKey) };
                                      return { ...bItem, [aKey]: sNextValue };
                                  }
                              }),
                          }
                        : aItem;
                }),
            };
        });
    };
    const addValue = () => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex()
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
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex()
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

    const deleteSeries = () => pSetPanelOption((panel: any) => deleteQueryRow(panel, currentIndex()));
    const checkTransformDataUsage = () => !canDeleteSeries(pPanelOption, currentIndex());
    const removeValue = (aId: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex() ? { ...aItem, values: aItem.values.filter((aItem: any) => aItem.id !== aId) } : aItem;
                }),
            };
        });
    };
    const removeFilter = (aId: string) => {
        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex() ? { ...aItem, filter: aItem.filter.filter((aItem: any) => aItem.id !== aId) } : aItem;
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
            sChangedBlockInfo.filter = expandedTagFilters(pBlockInfo);
        }

        pSetPanelOption((aPrev: any) => {
            return {
                ...aPrev,
                blockList: aPrev.blockList.map((aItem: any, index: number) => {
                    return index === currentIndex() ? sChangedBlockInfo : aItem;
                }),
            };
        });
    };
    const handleTagSelect = (aSelectedTag: string) => {
        changedOption('tag', { target: { value: aSelectedTag } });
    };
    const getUseDuration = () => {
        if (pBlockInfo.type.toUpperCase() === 'LOG' && pBlockInfo.time.toUpperCase() !== '_ARRIVAL_TIME') return true;
        else return false;
    };

    return { ...props, ...metadata, ...validation, sIsTagDialogOpen, setIsTagDialogOpen, setOption, changedOption,
        renderJsonKey, changedOptionFullTyping, changeValueOption, addValue, addFilter, deleteSeries,
        removeValue, removeFilter, HandleFold, handleTagSelect, checkTransformDataUsage, getUseDuration };
}

export type BlockView = ReturnType<typeof useBlockBody>;

export function useBlockBodies(props: BlockProps) {
    const view = useBlockBody(props);
    return { ...view, body: props.pVisible === false ? null : renderBlockBodies(view) };
}

function renderBlockBodies(view: BlockView) {
    const { pBlockInfo, pPanelOption, changeValueOption, addValue, addFilter, removeValue, removeFilter, sValueFieldColumnList,
        renderJsonKey, getAggregatorList, sHasNoValueField, sFilteredColumnList } = view;
    const sIsVirtualStatTable = view.sSelectedTableType === 'vir_tag';
    return (
        <>
            {/* VALUE */}
            {!pBlockInfo.customFullTyping.use && pBlockInfo.useCustom
                ? pBlockInfo.values.map((aItem: any, aIdx: number) => {
                      return (
                          <Value
                              key={aIdx}
                              pChangeValueOption={changeValueOption}
                              pAddValue={addValue}
                              pRemoveValue={removeValue}
                              pBlockInfo={pBlockInfo}
                              pValue={aItem}
                              pIdx={aIdx}
                              pColumnList={sValueFieldColumnList}
                              pJsonKeyInput={renderJsonKey(aIdx)}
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
                              key={aItem.id ?? 'filter-' + aIdx}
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

        </>
    );
}
