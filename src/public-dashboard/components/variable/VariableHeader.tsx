import { VARIABLE_ITEM_TYPE, VARIABLE_TYPE } from '.';
import { Page, Dropdown, Button } from '../../../design-system/components';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const VariableHeader = ({
    pBoardInfo,
    pSelectVariable,
    callback = undefined,
}: {
    pBoardInfo: any;
    pSelectVariable: string;
    callback?: (item: VARIABLE_TYPE[]) => void;
}) => {
    const { t } = useTranslation();
    const [sUpdateVarList, setUpdateVarList] = useState<VARIABLE_TYPE[]>(pBoardInfo?.dashboard?.variables ?? []);

    const updateVariableCode = () => {
        callback && callback(sUpdateVarList);
    };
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
                                    }))}
                                    value={variable.use.value}
                                    onChange={(value) => {
                                        const selectedItem = variable.valueList.find((v) => v.value === value);
                                        if (selectedItem) handleValueUse(variable, selectedItem);
                                    }}
                                    label={variable.label}
                                    labelPosition="left"
                                >
                                    <Dropdown.Trigger />
                                    <Dropdown.Menu>
                                        <Dropdown.List />
                                    </Dropdown.Menu>
                                </Dropdown.Root>
                            </Page.ContentBlock>
                        );
                    else return null;
                })}
            <Page.ContentBlock pHoverNone style={{ padding: '12px 0 0 0' }}>
                <Button variant="primary" onClick={updateVariableCode} style={{ width: '100%' }}>
                    {t('common.apply.label')}
                </Button>
            </Page.ContentBlock>
        </Page.Body>
    );
};
