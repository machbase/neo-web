import { showTranslatedToast } from '@/i18n/LiveText';
import type { VARIABLE_TYPE } from '@/utils/dashboardTypes/variableTypes';
import { useDashboardVariables } from './useDashboardVariables';
import { Toast } from '@/design-system/components';
import { VariableChoices, type VariableHeaderProps } from '../controls/VariableChoices';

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
