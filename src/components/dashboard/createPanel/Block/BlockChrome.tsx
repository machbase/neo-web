import { useTranslation } from 'react-i18next';
import { BsArrowsCollapse, BsArrowsExpand, Close, GoPencil, TbMath, TbMathOff } from '@/assets/icons/Icon';
import { Button, Page, Input as DSInput, ColorPicker } from '@/design-system/components';
import { isCollapsibleTableType } from '@/utils/dashboardTableKind';
import { createPortal } from 'react-dom';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { FullQueryHelper } from './FullQueryHelper';
import { VscEye, VscEyeClosed } from 'react-icons/vsc';
import { BadgeStatus } from '@/components/badge';
import fieldStyles from '../fields.module.scss';
import type { BlockView } from './BlockBodies';

export function BlockChrome({ view }: { view: BlockView }) {
    const { t } = useTranslation();
    const { pBlockInfo, changedOptionFullTyping, sMathRef, pPanelOption, handleFormulaIconBtn, sIsMath, portalRef,
        sMathPosition, handleEnterKey, changedOption, pBlockCount, setOption, sSelectedTableType, HandleFold,
        checkTransformDataUsage, deleteSeries } = view;

    return (
        <>
            <Page.DpRow style={{ width: '100%', justifyContent: 'end', paddingBottom: '8px' }}>
                <Button.Group>
                    <FullQueryHelper pIsShow={pBlockInfo.customFullTyping.use} />
                    <Button
                        size="side"
                        variant="ghost"
                        active={pBlockInfo.customFullTyping.use}
                        disabled={!view.rule?.fullTyping}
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
                            aria-label={t('panel-help.formula.label')}
                            isToolTip
                            toolTipContent={!pBlockInfo?.math || pBlockInfo?.math === '' ? t('panel-block.formula.label') : pBlockInfo?.math}
                        />
                        {sIsMath &&
                            createPortal(
                                <div
                                    ref={portalRef}
                                    className={`math-typing-wrap ${fieldStyles['formula-popup']}`}
                                    data-testid="dashboard-panel-editor-formula"
                                    style={{
                                        width: '200px',
                                        height: '26px',
                                        position: 'fixed',
                                        top: `${sMathPosition.top}px`,
                                        left: `${sMathPosition.left}px`,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        zIndex: 9999,
                                    }}
                                    onKeyDown={handleEnterKey}
                                >
                                    <DSInput
                                        type="text"
                                        autoFocus
                                        value={pBlockInfo?.math ?? ''}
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
                        disabled={!view.rule?.colorEnabled}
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
        </>
    );
}
