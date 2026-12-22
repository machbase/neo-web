import { showTranslatedToast } from '@/i18n/LiveText';
import { VARIABLE_ITEM_TYPE, VARIABLE_TYPE } from '.';
import { useDashboardVariables } from './useDashboardVariables';
import { Page, Dropdown, Button, Toast } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface VariableHeaderProps {
    pBoardInfo: any;
    pSelectVariable: string;
    pViewMode?: boolean;
    callback?: (item: VARIABLE_TYPE[]) => void;
}

export const VariableHeader = (props: VariableHeaderProps) =>
    props.pViewMode ? <VariableChoices {...props} /> : <OwnedVariableHeader {...props} />;

function OwnedVariableHeader(props: VariableHeaderProps) {
    const updateVariables = useDashboardVariables(props.pBoardInfo.id, {
        onSaveFailed: () => showTranslatedToast(Toast.error, t => t('markdown-copy.save-failed.error')),
    });
    const apply = (variables: VARIABLE_TYPE[]) => {
        if (updateVariables(() => variables)) props.callback?.(variables);
    };
    return <VariableChoices {...props} callback={apply} />;
}

function VariableChoices({ pBoardInfo, pSelectVariable, callback }: VariableHeaderProps) {
    const { t } = useTranslation();
    const [sUpdateVarList, setUpdateVarList] = useState<VARIABLE_TYPE[]>(pBoardInfo?.dashboard?.variables ?? []);

    // Built on the choices made so far in this window: starting again from the board's saved
    // variables put back every value picked before the last one (#1566).
    const handleValueUse = (variable: VARIABLE_TYPE, item: VARIABLE_ITEM_TYPE) => {
        setUpdateVarList((aPrev) => aPrev.map((varInfo: VARIABLE_TYPE) => (variable.id === varInfo.id ? { ...varInfo, use: item } : varInfo)));
    };

    useEffect(() => {
        setUpdateVarList(pBoardInfo?.dashboard?.variables ?? []);
    }, [pBoardInfo?.dashboard?.variables]);

    return (
        <Page.Body fullHeight style={{ padding: 0 }}>
            {sUpdateVarList &&
                sUpdateVarList.map((variable: VARIABLE_TYPE, idx: number) => {
                    if (pSelectVariable === 'ALL' || variable.id === pSelectVariable)
                        return (
                            <Page.ContentBlock pHoverNone key={'board-variable-item-' + variable.id + idx.toString()} style={{ padding: '8px 0', gap: '4px' }}>
                                <Dropdown.Root
                                    options={variable.valueList.map((value) => ({
                                        label: value.value,
                                        value: value.value,
                                        testId: `variable-option-${encodeURIComponent(value.value)}`,
                                    }))}
                                    value={variable.use.value}
                                    onChange={(value) => {
                                        const selectedItem = variable.valueList.find((v) => v.value === value);
                                        if (selectedItem) handleValueUse(variable, selectedItem);
                                    }}
                                    label={variable.label}
                                    labelPosition="left"
                                >
                                    <Dropdown.Trigger data-testid={`variable-${encodeURIComponent(variable.id)}`} />
                                    <Dropdown.Menu>
                                        <Dropdown.List />
                                    </Dropdown.Menu>
                                </Dropdown.Root>
                            </Page.ContentBlock>
                        );
                    else return null;
                })}
            <Page.ContentBlock pHoverNone style={{ padding: '12px 0 0 0' }}>
                <Button variant="primary" onClick={() => callback?.(sUpdateVarList)} style={{ width: '100%' }} data-testid="variables-apply">
                    {t('common.apply.label')}
                </Button>
            </Page.ContentBlock>
        </Page.Body>
    );
}
