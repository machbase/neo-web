import { useTranslation } from 'react-i18next';
import { Block } from './Block';
import { useEffect, useMemo, useState } from 'react';
import { PlusCircle } from '@/assets/icons/Icon';
import { generateUUID } from '@/utils';
import { TqlBlock } from './TqlBlock';
import { VideoBlock } from './VideoBlock';
import { getTagColor, getUseColorList } from '@/utils/helpers/tags';
import { Transform } from './Transform';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { ChartType, E_CHART_TYPE } from '@/type/eChart';
import { ALLOWED_TRX_CHART_TYPE, CheckAllowedTransformChartType, E_ALLOW_CHART_TYPE } from '@/utils/Chart/TransformDataParser';
import { CalcBlockTotal, CalcBlockTotalType } from '@/utils/helpers/Dashboard/BlockHelper';
import { Button, Page } from '@/design-system/components';
import { TimeRangeBlock } from './TimeRangeBlock';
import { DistanceRangeBlock } from './DistanceRangeBlock';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { createDefaultTagTableOption, getTableType } from '@/utils/dashboardUtil';
import { TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { normalizeFullTypingOption } from '@/utils/fullTypingDateBin';

type FOOTER_MENU_TYPE = 'Series' | 'Transform' | 'Time';

const CreatePanelFooter = ({ pTableList, pVariables, pType, pGetTables, pSetPanelOption, pPanelOption, pMissingTagBlockId }: any) => {
    const { t } = useTranslation();
    const [sTab, setTab] = useState<FOOTER_MENU_TYPE>('Series');
    const isTqlChart = pPanelOption.type === 'Tql chart';
    const isVideo = pPanelOption.type === 'Video';
    const isNormalType = !(isTqlChart || isVideo);
    // One panel is on one axis, so the range tab is that axis: a distance panel has no `last-1h` to
    // pick and no timestamp to type, and the time editor written into it would edit a field the
    // panel never reads (see the distance branch in LineChart).
    const isDistancePanel = isNumericBaseTimeBlock(pPanelOption.blockList?.[0]);

    const HandleAddBlock = () => {
        pSetPanelOption((aPrev: any) => {
            const sLastBlock = aPrev.blockList?.at(-1);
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
            const sTmpPanelOpt = JSON.parse(
                JSON.stringify({
                    ...aPrev,
                    blockList: [
                        ...aPrev.blockList,
                        {
                            ...sLastBlock,
                            aggregator: aPrev.type === 'Text' ? 'value' : sLastBlock.aggregator,
                            id: generateUUID(),
                            color: getTagColor(getUseColorList(aPrev.blockList)),
                            math: '',
                            isValidMath: true,
                            alias: '',
                            tag: '',
                            // Selecting keeps its existing copy-and-clear rules below. The full
                            // typing mode is an independent draft, so copy its mode, SQL, and dirty
                            // state exactly as they are.
                            customFullTyping: normalizeFullTypingOption(sLastBlock.customFullTyping),
                            values: sLastBlock.values.map((val: any) => {
                                return { ...val, aggregator: aPrev.type === 'Text' ? 'value' : sLastBlock.aggregator, id: generateUUID(), alias: '' };
                            }),
                            filter: sLastBlock.filter.map((val: any) => {
                                return { ...val, value: '' };
                            }),
                        },
                    ],
                })
            );

            if (aPrev.type === 'Geomap')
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
    }, [pPanelOption.blockList, pPanelOption.transformBlockList, pPanelOption.type]);

    useEffect(() => {
        if (!ALLOWED_TRX_CHART_TYPE.includes(chartTypeConverter(pPanelOption.type) as E_CHART_TYPE & E_ALLOW_CHART_TYPE)) setTab('Series');
    }, [pPanelOption.type]);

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
                            {CheckAllowedTransformChartType(chartTypeConverter(pPanelOption.type) as ChartType) && (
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
                        {sTab === 'Series' ? (
                            <>
                                {pTableList.length !== 0 &&
                                    pPanelOption.blockList.map((aItem: any, aIdx: number) => {
                                        return (
                                            <Block
                                                key={aItem.id}
                                                pBlockOrder={aIdx}
                                                pVariables={pVariables}
                                                pType={pType}
                                                pPanelOption={pPanelOption}
                                                pTableList={pTableList}
                                                pGetTables={pGetTables}
                                                pBlockInfo={aItem}
                                                pSetPanelOption={pSetPanelOption}
                                                pBlockCount={getBlockCount}
                                                pShouldFocusTag={pMissingTagBlockId === aItem.id}
                                            />
                                        );
                                    })}
                                {/* ADD Block */}
                                {pTableList?.length !== 0 ? (
                                    <Button
                                        variant="secondary"
                                        fullWidth
                                        shadow
                                        autoFocus={false}
                                        disabled={!getBlockCount.addable}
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
                        ) : (
                            <></>
                        )}
                        {sTab === 'Transform' ? (
                            <Transform pPanelOption={pPanelOption} pVariables={pVariables} pSetPanelOption={pSetPanelOption} pBlockCount={getBlockCount} />
                        ) : (
                            <></>
                        )}
                        {sTab === 'Time' ? (
                            isDistancePanel ? (
                                <DistanceRangeBlock pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} />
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
            {isVideo ? <VideoBlock pPanelOption={pPanelOption} pSetPanelOption={pSetPanelOption} pTableList={pTableList} /> : null}
        </Page>
    );
};
export default CreatePanelFooter;
