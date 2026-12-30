import type { EditorDraftSession } from '../editorSession';
import { afterSeriesDelete } from '@/utils/helpers/Dashboard/BlockHelper';
import { showTranslatedToast } from '@/i18n/LiveText';
import { showFormulaError } from '../formulaError';
import { Trans, useTranslation } from 'react-i18next';
import './index.scss';
import { Close, PlusCircle } from '@/assets/icons/Icon';
import { useMemo, useState } from 'react';
import { generateUUID } from '@/utils';
import { TransformBlockKeyType, TransformBlockType } from './type';
import TQL from '@/utils/TqlGenerator';
import { getTqlChart } from '@/api/repository/machiot';
import { Toast } from '@/design-system/components';
import { BadgeStatus } from '@/components/badge';
import { RxQuestionMark } from 'react-icons/rx';
import { scanTransformFormula, TRX_REPLACE_LIST } from '@/utils/Chart/TransformDataParser';
import { getBlockLegendName, VariableParser } from '@/utils/DashboardQueryParser';
import { TRX_FORMULA_EX } from './constants';
import { Tooltip } from 'react-tooltip';
import { variableMatcher } from '@/utils/dashboardVariableText';
import { VscEye, VscEyeClosed } from 'react-icons/vsc';
import { ChartType, E_CHART_TYPE } from '@/type/eChart';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { Button, Page, Input as DSInput, Textarea, BadgeSelect, Modal, ColorPicker } from '@/design-system/components';
import type { BadgeSelectItem } from '@/design-system/components';

const colorList = [
    '#607D8B', // Blue Grey
    '#00BCD4', // Cyan
    '#3F51B5', // Indigo
    '#FFC107', // Amber
    '#9C27B0', // Purple
    '#8BC34A', // Light Green
    '#E91E63', // Pink
    '#4CAF50', // Green
    '#2196F3', // Blue
    '#FF9800', // Orange
    '#F44336', // Red
];

export const Transform = ({
    session,
    pPanelOption,
    pVariables,
    pSetPanelOption,
    pBlockCount,
}: {
    session?: EditorDraftSession;
    pPanelOption: any;
    pVariables: any;
    pSetPanelOption: React.Dispatch<React.SetStateAction<any>>;
    pBlockCount: any;
}) => {
    const { t } = useTranslation();
    const [isModal, setIsModal] = useState<boolean>(false);

    function handleTransformBlockItem(aKey: TransformBlockKeyType, aValue: boolean | string | BadgeSelectItem, aIdx: number) {
        const panel = session?.rows.panel ?? pPanelOption;
        const tmpTransformBlockList: TransformBlockType[] = [...panel.transformBlockList];
        if (!tmpTransformBlockList[aIdx]) return;
        tmpTransformBlockList[aIdx] = { ...tmpTransformBlockList[aIdx] };
        if (typeof aValue === 'string' || typeof aValue === 'boolean') tmpTransformBlockList[aIdx][aKey] = aValue;
        else {
            const list = tmpTransformBlockList[aIdx].selectedBlockIdxList ?? [];
            if (list.includes(aValue.idx))
                tmpTransformBlockList[aIdx].selectedBlockIdxList = tmpTransformBlockList[aIdx].selectedBlockIdxList.filter((item: number) => item !== aValue.idx);
            else if (aValue.idx >= 0 && aValue.idx < TRX_REPLACE_LIST.length)
                tmpTransformBlockList[aIdx].selectedBlockIdxList = [...list, aValue.idx];
            else return;
        }
        pSetPanelOption({ ...panel, transformBlockList: tmpTransformBlockList });
    }
    const handleTransformBlock = (aMode: 'ADD' | 'DELETE', aIdx: number) => {
        const sTmpPanelOpt = aMode === 'DELETE' ? afterSeriesDelete(pPanelOption, aIdx + 100) : pPanelOption;
        let tmpTransformBlockList: TransformBlockType[] = [];
        if (aMode === 'ADD') {
            const currentLength = sTmpPanelOpt?.transformBlockList?.length ?? 0;
            tmpTransformBlockList = [
                ...(sTmpPanelOpt.transformBlockList ?? []),
                {
                    id: generateUUID(),
                    alias: `Data${currentLength + 1}`,
                    color: colorList[currentLength],
                    value: '',
                    valid: undefined, // check formula valid
                    isVisible: true,
                    selectedBlockIdxList: [],
                },
            ];
        } else {
            const newList = [...sTmpPanelOpt.transformBlockList];
            newList.splice(aIdx, 1);
            tmpTransformBlockList = newList;
        }
        pSetPanelOption({ ...sTmpPanelOpt, transformBlockList: tmpTransformBlockList });
    };
    const getBlockList: BadgeSelectItem[] = useMemo((): BadgeSelectItem[] => {
        return (
            pPanelOption?.blockList?.slice(0, TRX_REPLACE_LIST.length).map((block: any, idx: number) => ({
                label: TRX_REPLACE_LIST[idx],
                // The legend's name for the block, so two blocks on one table and column read as their tags (#1566).
                name: block.customFullTyping?.use ? t('panel-block.custom-index.label', { index: idx }) : getBlockLegendName(block),
                color: block.color,
                idx: idx,
                testId: `series-${encodeURIComponent(block.id)}`,
            })) ?? []
        );
    }, [pPanelOption?.blockList, t]);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {(pPanelOption.transformBlockList as TransformBlockType[])?.map((item, index) => {
                return (
                    <TransformBlock
                        key={session?.rows.transforms[index].key ?? 'transform-block-' + item.id}
                        beginValidation={session && (() => session.beginValidation(index))}
                        pVariables={pVariables}
                        pTransformItem={item}
                        pQueryBlockList={getBlockList}
                        handleBlock={() => handleTransformBlock('DELETE', index)}
                        handleItem={(aKey, aValue) => handleTransformBlockItem(aKey, aValue, index)}
                        handleModal={() => setIsModal(true)}
                        pChartType={pPanelOption.type}
                        pBlockCount={pBlockCount}
                    />
                );
            })}
            <TransformAddBlock isDisable={!pBlockCount.addable} callback={() => handleTransformBlock('ADD', pPanelOption?.transformBlockList?.length ?? 0)} />
            {isModal && <TrxHelpModal callback={() => setIsModal(false)} />}
        </div>
    );
};
const TransformBlock = ({
    beginValidation,
    pTransformItem,
    pVariables,
    pQueryBlockList,
    pChartType,
    pBlockCount,
    handleBlock,
    handleItem,
    handleModal,
}: {
    beginValidation?: () => ReturnType<EditorDraftSession['beginValidation']>;
    pTransformItem: TransformBlockType;
    pVariables: any;
    pQueryBlockList: BadgeSelectItem[];
    pChartType: ChartType;
    pBlockCount: any;
    handleBlock: () => void;
    handleItem: (aKey: TransformBlockKeyType, aValue: boolean | string | BadgeSelectItem) => void;
    handleModal: () => void;
}) => {
    const { t } = useTranslation();
    const handleFormula = async () => {
        const finish = beginValidation ? beginValidation() : (valid: boolean, warn?: () => void) => {
            handleItem('valid', valid);
            warn?.();
        };
        if (!finish) return;
        if (pTransformItem?.selectedBlockIdxList?.length > 0) {
            const variables = variableMatcher(VariableParser(pVariables, {
                interval: { IntervalType: '', IntervalValue: 0 },
                start: '',
                end: '',
            }));
            const formula = scanTransformFormula(pTransformItem, 0, variables);
            if (!formula || formula.unresolved || pTransformItem.selectedBlockIdxList.some(idx => !pQueryBlockList[idx])) {
                return finish(false, () => showTranslatedToast(Toast.error, t => t('panel-block.formula-invalid.error'), { testId: 'dashboard-panel-editor-toast' }));
            }
            const src = TQL.SRC.FAKE('json', `{[${Array.from({ length: pTransformItem.selectedBlockIdxList.length }).fill(1)}]}`);
            const map = TQL.MAP.MAPVALUE(1, formula.value);
            const sink = TQL.SINK._JSON();
            const sResult: any = await getTqlChart(`${src}\n${map}\n${sink}`).catch(() => undefined);
            if (!sResult?.data?.success || !sResult?.data?.data?.rows?.length) {
                finish(false, () => showFormulaError(sResult));
            } else finish(true);
        } else finish(false);
    };

    return (
        <Page
            style={{ borderRadius: 'calc(4px * var(--neo-radius-scale, 1))', border: '1px solid var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', gap: '6px', height: 'auto', display: 'table' }}
            data-testid={`transform-${encodeURIComponent(pTransformItem.id)}`}
        >
            <Page.ContentBlock style={{ padding: '4px' }} pHoverNone>
                <Page.DpRow style={{ gap: '4px', justifyContent: 'space-between', alignItems: 'center' }}>
                    <DSInput
                        label={t('panel-block.alias.label')}
                        labelPosition="left"
                        type="text"
                        value={pTransformItem.alias}
                        onChange={(e) => handleItem('alias', e.target.value)}
                        size="md"
                        style={{ width: '175px', height: '26px' }}
                        data-testid="alias"
                    />
                    <Button.Group>
                        <Button size="side" variant="ghost" icon={<RxQuestionMark />} onClick={handleModal} data-testid="help" aria-label={t('panel-help.formula-help.hint')} />
                        <Button
                            size="side"
                            variant="ghost"
                            disabled={pBlockCount.addable ? false : pTransformItem?.isVisible ? false : true}
                            icon={pTransformItem?.isVisible ? <VscEye size={16} /> : <VscEyeClosed size={16} />}
                            onClick={() => handleItem('isVisible', !pTransformItem?.isVisible)}
                            data-testid="visibility-toggle"
                            isToolTip
                            toolTipContent={t(pTransformItem?.isVisible ? 'panel-block.visible.label' : 'panel-block.invisible.label')}
                        />
                        <ColorPicker
                            color={pTransformItem.color}
                            onChange={(color: string) => handleItem('color', color)}
                            data-testid="color"
                            disabled={chartTypeConverter(pChartType) === E_CHART_TYPE.TEXT}
                            tooltipContent={t('panel-block.color.label')}
                        />
                        <Button size="side" variant="ghost" icon={<Close size={16} />} onClick={handleBlock} data-testid="delete" aria-label={t('panel-help.delete-transform.label')} />
                    </Button.Group>
                </Page.DpRow>
            </Page.ContentBlock>
            <Page.ContentBlock style={{ padding: '4px' }} pHoverNone>
                <BadgeSelect
                    label={t('panel-help.series.label')}
                    labelPosition="left"
                    selectedList={pTransformItem.selectedBlockIdxList ?? []}
                    list={pQueryBlockList}
                    onChange={(aItem) => handleItem('selectBlockIdx', aItem)}
                    data-testid="series-select"
                    menuTestId="dashboard-panel-editor-series-menu"
                />
            </Page.ContentBlock>
            <Page.ContentBlock style={{ padding: '4px' }} pHoverNone>
                <Textarea
                    label={
                        <>
                            <span style={{ fontSize: '13px', width: '40px', paddingTop: '8px', display: 'flex', gap: '4px', alignItems: 'start' }}>
                                {t('panel-help.formula.label')}
                                {pTransformItem.valid !== undefined && !pTransformItem.valid && (
                                    <div style={{ marginTop: '3px' }} data-testid="formula-invalid">
                                        <BadgeStatus />
                                        <Tooltip
                                            className="tooltip-transform"
                                            positionStrategy="absolute"
                                            anchorSelect={`.tooltip-transform-block`}
                                            content={t('panel-help.formula-invalid-vars.error')}
                                            delayShow={700}
                                        />
                                    </div>
                                )}
                            </span>
                        </>
                    }
                    labelPosition="left"
                    placeholder=""
                    defaultValue={pTransformItem.value}
                    onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => handleItem('value', event.target.value)}
                    onBlur={handleFormula}
                    data-testid="formula"
                    fullWidth
                    size="sm"
                    resize="vertical"
                    style={{ minHeight: '32px' }}
                />
            </Page.ContentBlock>
        </Page>
    );
};
const TransformAddBlock = ({ isDisable, callback }: { isDisable: boolean; callback: () => void }) => {
    const { t } = useTranslation();
    return (
        <Button
            variant="secondary"
            fullWidth
            shadow
            autoFocus={false}
            disabled={isDisable}
            icon={<PlusCircle />}
            onClick={callback}
            style={{ height: '60px' }}
            aria-label={t('panel-help.add-transform.label')}
            data-testid="add-transform"
        />
    );
};
const TrxHelpModal = ({ callback }: { callback: () => void }) => {
    const { t } = useTranslation();
    const handleLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
        event.preventDefault();
        window.open(event.currentTarget.href, '_blank');
    };
    return (
        <Modal.Root isOpen={true} onClose={callback} size="md">
            <Modal.Header>
                <Modal.Title>{t('panel-help.formula.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Modal.Content style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <span style={{ fontSize: '13px', color: 'var(--neo-text-secondary, #c4c4c4)' }}>
                        <Trans
                            i18nKey="panel-help.formula.description"
                            components={{
                                mathLink: (
                                    <a
                                        href="https://docs.machbase.com/neo/tql/utilities/#math"
                                        onClick={handleLink}
                                        style={{ color: 'var(--neo-accent-text, #4199ff)', cursor: 'pointer', textDecoration: 'underline' }}
                                    />
                                ),
                            }}
                        />
                    </span>
                    <span style={{ fontSize: '12px', color: 'var(--neo-text-muted, #818181)', marginTop: '4px' }}>{t('panel-help.examples.label')}</span>
                    <Page.CopyBlock pContent={TRX_FORMULA_EX.EX_1} pHover />
                    <Page.CopyBlock pContent={TRX_FORMULA_EX.EX_2} pHover />
                    <Page.CopyBlock pContent={TRX_FORMULA_EX.EX_3} pHover />
                </Modal.Content>
            </Modal.Body>
        </Modal.Root>
    );
};
