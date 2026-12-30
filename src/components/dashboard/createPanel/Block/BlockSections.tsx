import { useTranslation } from 'react-i18next';
import { Refresh } from '@/assets/icons/Icon';
import { Button, Page, InputSelect, Input as DSInput, Textarea } from '@/design-system/components';
import { SEPARATE_DIFF } from '@/utils/dashboardUtil';
import { DIFF_LIST } from '@/utils/aggregatorConstants';
import { useEffect, useRef } from 'react';
import { TableInputSelect } from '../TableInputSelect';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { FULL_TYPING_QUERY_PLACEHOLDER } from '@/utils/constants';
import { BadgeStatus } from '@/components/badge';
import { MdOutlineOpenInNew } from 'react-icons/md';
import { isJsonTypeColumn } from '@/utils/dashboardJsonValue';
import { FIELD_ALIGN_SPACER_STYLE, FIELD_ROW_STYLE, FIELD_STACK_STYLE, FIELD_STYLE, WIDE_FIELD_STYLE } from '../layout';
import fieldStyles from '../fields.module.scss';
import type { BlockView } from './BlockBodies';

export function BlockSections({ view }: { view: BlockView }) {
    const { t } = useTranslation();
    const { pBlockInfo, HandleTable, sIsLoadingRollup, getTableList, changedOption, sValueFieldColumnList,
        getValueFieldFromValue, changeValueOption, sHasNoValueField, renderJsonKey, sTimeFieldColumnList, sHasNoTimeField,
        changedOptionFullTyping, sIsValidCustomQuery, sSelectedTableType, getJsonColumnFromValue,
        sIsTaglessTable, sHasMissingTag, setIsTagDialogOpen, getAggregatorList,
        pShouldFocusTag } = view;
    const sTagInputRef = useRef<HTMLInputElement | null>(null);
    useEffect(() => {
        if (!pShouldFocusTag) return;
        sTagInputRef.current?.focus();
        sTagInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }, [pShouldFocusTag]);
    const sIsVirtualStatTable = sSelectedTableType === 'vir_tag';
    const sPrimaryValue = pBlockInfo.values?.[0];
    const sPrimaryJsonColumn = sPrimaryValue ? getJsonColumnFromValue(sPrimaryValue.value) : '';

    return (
        <>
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
                            onCommit={view.commitTable}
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
                                {renderJsonKey(0)}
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
                <div style={{ position: 'relative' }}>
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
                            onCommit={view.commitTable}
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
                            {renderJsonKey()}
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
                            value={pBlockInfo.alias ?? ''}
                            onChange={(e) => changedOption('alias', e)}
                            size="md"
                            style={FIELD_STYLE}
                        />
                    </Page.DpRow>
                </div>
            ) : (
                <></>
            )}
        </>
    );
}
