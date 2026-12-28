import { useTranslation } from 'react-i18next';
import { editorFor } from './editorDefinition';
import { Block } from './Block';
import { needsStatConversion } from './Block/model';
import { isTagFormSql } from '@/utils/dashboardConditions';
import { useEffect, useMemo, useState } from 'react';
import { PlusCircle } from '@/assets/icons/Icon';
import { generateUUID } from '@/utils';
import { TqlBlock } from './TqlBlock';
import { getTagColor, getUseColorList } from '@/utils/helpers/tags';
import { Transform } from './Transform';
import { panelSpec } from '@/utils/dashboardTypes/panelSpecs';
import { CalcBlockTotal, CalcBlockTotalType } from '@/utils/helpers/Dashboard/BlockHelper';
import { Button, Page } from '@/design-system/components';
import { TimeRangeBlock } from './TimeRangeBlock';
import { DistanceRangeBlock } from './DistanceRangeBlock';
import { panelDistanceBlock } from '@/utils/dashboardExport';
import { createDefaultTagTableOption, getTableType } from '@/utils/dashboardUtil';
import { TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { buildFullTypingQuery, normalizeFullTypingOption, usesGeneratedQuery } from '@/utils/fullTypingDateBin';

type FOOTER_MENU_TYPE = 'Series' | 'Transform' | 'Time';

const CreatePanelFooter = ({ session, pTableList, pVariables, pType, pGetTables, pSetPanelOption, pPanelOption, pMissingTagBlockId }: any) => {
    const { t } = useTranslation();
    const [sTab, setTab] = useState<FOOTER_MENU_TYPE>('Series');
    const spec = panelSpec(pPanelOption.type);
    const isTqlChart = spec?.family === 'tql';
    const isNormalType = spec?.blocks;
    const allowsTransforms = spec?.transformOrder != null;
    // One panel is on one axis, so the range tab is that axis: a distance panel has no `last-1h` to
    // pick and no timestamp to type, and the time editor written into it would edit a field the
    // panel never reads (see the distance branch in LineChart).
    const isDistancePanel = !!panelDistanceBlock(pPanelOption, pVariables);

    const HandleAddBlock = () => {
        pSetPanelOption((aPrev: any) => {
            if (aPrev.blockList?.length >= 100) return aPrev;
            const sLastBlock = Array.isArray(aPrev.blockList) ? aPrev.blockList.at(-1) : undefined;
            if (!sLastBlock) {
                // Create a default first block using table list (same as CreatePanel init logic)
                if (pTableList.length === 0) {
                    return { ...aPrev, blockList: createDefaultTagTableOption('', null, 'none', '') };
                }
                const sSortedTable = [...pTableList].sort((a: any, b: any) => {
                    return TableTypeOrderList.indexOf(getTableType(a[4])) - TableTypeOrderList.indexOf(getTableType(b[4]));
                });
                const sTableType = getTableType(sSortedTable[0][4]);
                return { ...aPrev, blockList: createDefaultTagTableOption(sSortedTable[0][1], sSortedTable[0], sTableType, '') };
            }
            // A copied typed view needs the source tag until its own column lookup finishes.
            const converting = needsStatConversion(aPrev.type, sLastBlock);
            // Keep existing row references so even idless series retain their draft identity.
            const copy = structuredClone(sLastBlock);
            const generated = copy.customFullTyping?.use === true && !copy.customFullTyping.dirty && usesGeneratedQuery(copy);
            const keepSourceFilters = converting || generated;
            const aggregator = editorFor(aPrev.type).family === 'text' ? 'value' : copy.aggregator;
            const added = {
                ...copy, aggregator, id: generateUUID(), color: getTagColor(getUseColorList(aPrev.blockList)),
                math: '', isValidMath: true, alias: '', tag: keepSourceFilters ? copy.tag : '',
                customFullTyping: normalizeFullTypingOption(copy.customFullTyping),
                values: copy.values.map((value: any) => ({ ...value, aggregator, id: generateUUID(), alias: '' })),
                filter: copy.filter.map((row: any) => {
                    if (keepSourceFilters) return { ...row, id: generateUUID() };
                    if (row.useTyping && !isTagFormSql(copy, row)) return { ...row, value: '' };
                    return { ...row, value: '', useFilter: false, useTyping: false, typingValue: '' };
                }),
            };
            if (generated) added.customFullTyping.text = buildFullTypingQuery(added);
            const sTmpPanelOpt = { ...aPrev, blockList: [...aPrev.blockList, added] };

            if (editorFor(aPrev.type).family === 'geomap')
                sTmpPanelOpt.chartOptions = {
                    ...sTmpPanelOpt.chartOptions,
                    coorLat: sTmpPanelOpt.chartOptions.coorLat.concat([0]),
                    coorLon: sTmpPanelOpt.chartOptions.coorLon.concat([1]),
                    marker: sTmpPanelOpt.chartOptions.marker.concat({ shape: 'circle', radius: 150 }),
                };
            return sTmpPanelOpt;
        });
    };

    const getBlockCount = useMemo(() => {
        const sResult: CalcBlockTotalType = CalcBlockTotal(pPanelOption);
        return sResult;
    }, [pPanelOption]);

    useEffect(() => {
        if (!allowsTransforms) setTab('Series');
    }, [allowsTransforms]);

    useEffect(() => {
        if (pMissingTagBlockId != null) setTab('Series');
    }, [pMissingTagBlockId]);

    return (
        <Page style={{ padding: '8px 8px 8px 16px' }}>
            {isNormalType ? (
                <>
                    <Page.TabContainer>
                        <Page.TabList>
                            <Page.TabItem active={sTab === 'Series'} onClick={() => setTab('Series')} badge={getBlockCount.query} data-testid="tab-series">
                                {t('panel-editor-ui.series.label')}
                            </Page.TabItem>
                            {allowsTransforms && (
                                <Page.TabItem active={sTab === 'Transform'} onClick={() => setTab('Transform')} badge={getBlockCount.trx} data-testid="tab-transform">
                                    {t('panel-editor-ui.transform.label')}
                                </Page.TabItem>
                            )}
                            {pTableList.length !== 0 && (
                                <Page.TabItem active={sTab === 'Time'} onClick={() => setTab('Time')} data-testid="tab-range">
                                    {t(isDistancePanel ? 'panel-editor-ui.distance.label' : 'panel-editor-ui.time.label')}
                                </Page.TabItem>
                            )}
                        </Page.TabList>
                        <Page.TabInfo>
                            <span>{t('panel-editor-ui.total.label')}</span>
                            <span className="page-tab-badge" style={{ width: '36px' }} data-testid="block-total">{`${getBlockCount.total} / ${getBlockCount.limit}`}</span>
                        </Page.TabInfo>
                    </Page.TabContainer>
                    <Page.Body style={{ display: 'flex', flexDirection: 'column', borderRadius: 'calc(4px * var(--neo-radius-scale, 1))', border: '1px solid var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', padding: '6px', gap: '8px' }}>
                        {/* Keep the selected table's column lookup alive while editing time or transforms. */}
                        {pTableList.length !== 0 && Array.isArray(pPanelOption.blockList) &&
                            pPanelOption.blockList.map((aItem: any, aIdx: number) => (
                                <Block
                                    key={session?.rows.keys[aIdx].rowKey ?? aItem.id}
                                    rowKey={session?.rows.keys[aIdx].rowKey}
                                    rowIndex={session?.rowIndex}
                                    commitTable={session && session.commitTable.bind(null, session.rows.keys[aIdx])}
                                    tableRevision={session?.rows.keys[aIdx].tableRevision}
                                    conversion={session?.rows.keys[aIdx].conversion}
                                    columns={session?.rows.keys[aIdx].columns}
                                    isResolved={session?.isResolved}
                                    syncPanel={session?.sync}
                                    markDirty={session?.markDirty}
                                    pVisible={sTab === 'Series'}
                                    pBlockOrder={aIdx}
                                    pVariables={pVariables}
                                    pType={pType}
                                    pPanelOption={pPanelOption}
                                    pTableList={pTableList}
                                    pGetTables={pGetTables}
                                    pBlockInfo={aItem}
                                    pSetPanelOption={pSetPanelOption}
                                    pBlockCount={getBlockCount}
                                    pShouldFocusTag={sTab === 'Series' && pMissingTagBlockId === (session?.rows.keys[aIdx].rowKey ?? aItem.id)}
                                />
                            ))}
                        {sTab === 'Series' && (
                            <>
                                {/* ADD Block */}
                                {pTableList?.length !== 0 ? (
                                    <Button
                                        variant="secondary"
                                        fullWidth
                                        shadow
                                        autoFocus={false}
                                        disabled={!getBlockCount.addable || pPanelOption.blockList?.length >= 100}
                                        icon={<PlusCircle size={16} />}
                                        onClick={HandleAddBlock}
                                        aria-label={t('panel-editor-ui.add-series.label')}
                                        data-testid="add-series"
                                        isToolTip={!getBlockCount.addable}
                                        toolTipContent={t('panel-editor-ui.series-limit.label', { limit: getBlockCount.limit })}
                                        style={{ height: '60px' }}
                                    />
                                ) : (
                                    <div
                                        style={{
                                            height: '100%',
                                            display: 'flex',
                                            justifyContent: 'center',
                                            alignItems: 'center',
                                        }}
                                    >
                                        {t('panel-editor-ui.no-tables.error')}
                                    </div>
                                )}
                            </>
                        )}
                        {sTab === 'Transform' ? (
                            <Transform session={session} pPanelOption={pPanelOption} pVariables={pVariables} pSetPanelOption={pSetPanelOption} pBlockCount={getBlockCount} />
                        ) : (
                            <></>
                        )}
                        {sTab === 'Time' ? (
                            isDistancePanel ? (
                                <DistanceRangeBlock pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} pVariables={pVariables} />
                            ) : (
                                <TimeRangeBlock pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} />
                            )
                        ) : (
                            <></>
                        )}
                    </Page.Body>
                </>
            ) : null}
            {isTqlChart ? <TqlBlock pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} /> : null}
        </Page>
    );
};
export default CreatePanelFooter;
