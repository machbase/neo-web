import { VariableParser, variableValueConverter } from './DashboardQueryParser';
import { VARIABLE_REGEX } from './CheckDataCompatibility';
import { literalReplacement } from '@/utils/dashboardVariableText';

export const TqlChartParser = (
    aTqlChartInfo: any,
    aTimeParams: { start: number | string; end: number | string; exactMilliseconds?: boolean },
    aInterval: { IntervalType: string; IntervalValue: number },
    aVariableList: Parameters<typeof VariableParser>[0]
) => {
    const time = { ...aTimeParams, interval: aInterval };
    const valueConverter = (name: string) => variableValueConverter(`{{${name.slice(1)}}}`, time);
    const paramsFilter = (aParamList: any, aVariableList: Parameters<typeof VariableParser>[0]) => {
        const parsedVariableList = VariableParser(aVariableList, time);
        const useParamList = aParamList.filter((aParam: any) => aParam.name !== '' && aParam.value !== '');
        let parsedParamList = useParamList.map((bParam: any) => {
            if (HIDDEN_PARAM_LIST.includes(bParam.name)) return `${bParam.value}=${valueConverter(bParam.name)}`;
            else return `${bParam.value}=${bParam.name}`;
        });
        parsedParamList = parsedParamList.map((parsedParam: string) => {
            let tmpParam = parsedParam;
            if (parsedParam.match(VARIABLE_REGEX)) {
                const sortedVariables = parsedVariableList.sort((a, b) => b.key.length - a.key.length);
                sortedVariables.map((parsedVariable) => {
                    if (parsedParam.match(parsedVariable.regEx)) tmpParam = tmpParam.replaceAll(parsedVariable.regEx, literalReplacement(parsedVariable.value));
                });
            }
            return tmpParam;
        });
        return `?${parsedParamList.join('&')}`;
    };

    const sResult = `${aTqlChartInfo?.path ?? ''}${paramsFilter(aTqlChartInfo?.params ?? [], aVariableList)}`;
    return sResult;
};

export const HIDDEN_PARAM_LIST = [
    '$from_str',
    '$from_s',
    '$from_ms',
    '$from_us',
    '$from_ns',
    '$to_str',
    '$to_s',
    '$to_ms',
    '$to_us',
    '$to_ns',
    '$period',
    '$period_unit',
    '$period_value',
];

export const SHOW_PARAM_LIST = [
    '{{from_str}}',
    '{{from_s}}',
    '{{from_ms}}',
    '{{from_us}}',
    '{{from_ns}}',
    '{{to_str}}',
    '{{to_s}}',
    '{{to_ms}}',
    '{{to_us}}',
    '{{to_ns}}',
    '{{period}}',
    '{{period_unit}}',
    '{{period_value}}',
];
