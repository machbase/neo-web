import { useTranslation } from 'react-i18next';
import { Close, GoPencil, PlusCircle } from '@/assets/icons/Icon';
import { Page, Button, InputSelect, Input as DSInput } from '@/design-system/components';
import { FILTER_OPERATORS, normalizeFilterOperator } from '@/utils/dashboardFilterOperators';

const Filter = ({ pFilterInfo, pChangeValueOption, pAddFilter, pRemoveFilter, pIdx, pBlockInfo, pColumnList }: any) => {
    const { t } = useTranslation();
    const sIsVarchar = pColumnList.find((aItem: any) => aItem[0] === pFilterInfo.column)?.[1] === 5;
    // A board saved before the defaults carried an operator - and a block the column repair never
    // reached - still holds `''` here. `??` let that through as a blank select; the normalizer shows
    // the same operator the query would be built from, and Block writes it back on the next edit.
    const sOperator = normalizeFilterOperator(pFilterInfo.operator);

    return (
        <Page.DpRow style={{ gap: '4px', flexFlow: 'wrap' }} data-testid={`filter-${encodeURIComponent(pFilterInfo.id)}`}>
            {pFilterInfo.useTyping ? (
                <div style={{ flex: 1, minWidth: '160px', maxWidth: '456px' }}>
                    <DSInput
                        data-testid="typing-value"
                        label={
                            <>
                                {t('panel-editor-ui.filter.label')}
                                {pIdx === pBlockInfo.filter.length - 1 ? (
                                    <>
                                        {pIdx !== 0 && <Button size="icon" variant="ghost" icon={<Close />} onClick={() => pRemoveFilter(pFilterInfo.id)} data-testid="remove" />}
                                        <Button size="icon" variant="ghost" icon={<PlusCircle />} onClick={() => pAddFilter()} data-testid="add-filter" />
                                    </>
                                ) : (
                                    <Button size="icon" variant="ghost" icon={<Close />} onClick={() => pRemoveFilter(pFilterInfo.id)} data-testid="remove" />
                                )}
                            </>
                        }
                        labelPosition="left"
                        labelAlign="right"
                        type="text"
                        value={pFilterInfo.typingValue}
                        onChange={(aEvent: any) => pChangeValueOption('typingValue', aEvent, pFilterInfo.id, 'filter')}
                        size="md"
                        fullWidth
                    />
                </div>
            ) : (
                <>
                    <InputSelect
                        data-testid="column"
                        menuTestId="dashboard-panel-editor-select-menu"
                        label={
                            <>
                                {t('panel-editor-ui.filter.label')}
                                {pIdx === pBlockInfo.filter.length - 1 ? (
                                    <>
                                        {pIdx !== 0 && <Button size="icon" variant="ghost" icon={<Close />} onClick={() => pRemoveFilter(pFilterInfo.id)} data-testid="remove" />}
                                        <Button size="icon" variant="ghost" icon={<PlusCircle />} onClick={() => pAddFilter()} data-testid="add-filter" />
                                    </>
                                ) : (
                                    <Button size="icon" variant="ghost" icon={<Close />} onClick={() => pRemoveFilter(pFilterInfo.id)} data-testid="remove" />
                                )}
                            </>
                        }
                        labelPosition="left"
                        labelAlign="right"
                        type="text"
                        options={pColumnList.map((aItem: any) => ({ label: aItem[0], value: aItem[0] }))}
                        value={pFilterInfo.column}
                        onChange={(aEvent: any) => pChangeValueOption('column', aEvent, pFilterInfo.id, 'filter')}
                        selectValue={pFilterInfo.column}
                        onSelectChange={(value: string) => pChangeValueOption('column', { target: { value } }, pFilterInfo.id, 'filter')}
                        disabled={!pColumnList[0]}
                        size="md"
                        style={{ width: '160px' }}
                    />

                    <InputSelect
                        type="text"
                        data-testid="operator"
                        menuTestId="dashboard-panel-editor-select-menu"
                        options={FILTER_OPERATORS.map((opt: string) => ({ label: opt, value: opt }))}
                        value={sOperator}
                        onChange={(aEvent: any) => pChangeValueOption('operator', aEvent, pFilterInfo.id, 'filter')}
                        selectValue={sOperator}
                        onSelectChange={(value: string) => pChangeValueOption('operator', { target: { value } }, pFilterInfo.id, 'filter')}
                        size="md"
                        style={{ width: '128px' }}
                    />

                    <DSInput
                        type="text"
                        data-testid="value"
                        value={pFilterInfo.value}
                        onChange={(aEvent: any) => pChangeValueOption('value', aEvent, pFilterInfo.id, 'filter')}
                        size="md"
                        style={{ width: '160px' }}
                        {...((sOperator === 'in' || sIsVarchar) && {
                            addonBefore: <span style={{ color: 'var(--neo-text-muted, #818181)' }}>{`${sOperator === 'in' ? '(' : ''}${sIsVarchar ? "'" : ''}`}</span>,
                            addonAfter: <span style={{ color: 'var(--neo-text-muted, #818181)' }}>{`${sIsVarchar ? "'" : ''}${sOperator === 'in' ? ')' : ''}`}</span>,
                        })}
                    />
                </>
            )}
            <Button
                size="icon"
                variant={pFilterInfo.useTyping ? 'primary' : 'ghost'}
                icon={<GoPencil size={14} />}
                onClick={() => pChangeValueOption('useTyping', { target: { value: !pFilterInfo.useTyping } }, pFilterInfo.id, 'filter')}
                data-testid="typing-toggle"
                isToolTip
                toolTipContent={t(pFilterInfo.useTyping ? 'panel-block.selecting.label' : 'panel-block.typing.label')}
            />
        </Page.DpRow>
    );
};

export default Filter;
