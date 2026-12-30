import { VariableParser } from './DashboardQueryParser';
import { variableMatcher } from './dashboardVariableText';

export type BlockTimeType = Parameters<typeof VariableParser>[1];
export const createTqlVariableReplacer = (variables: Parameters<typeof VariableParser>[0], time: BlockTimeType) =>
    variableMatcher(VariableParser(variables, time)).replace;

export const replaceVariablesInTql = (text: string, variables: Parameters<typeof VariableParser>[0], time: BlockTimeType): string =>
    createTqlVariableReplacer(variables, time)(text);
