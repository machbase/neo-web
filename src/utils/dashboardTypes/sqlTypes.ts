import { VARIABLE_REGEX } from '../dashboardVariableText';
export { dataKind as SqlResDataType } from './panelSpecs';

export const ADMIN_ID = 'sys';

export const CombineTableUser = (table: string, customTable: boolean = false) => {
    // Typing table
    if (customTable) return table;
    // Variable
    if (table.match(VARIABLE_REGEX)) return table;
    // Admin
    if (table.split('.').length === 1) return `${ADMIN_ID.toUpperCase()}.${table}`;
    else return table;
};

export const getChartSeriesName = ({ alias, table, column, aggregator }: { alias: string; table: string; column: string; aggregator: string }) => {
    if (alias) return alias;
    else return `${table}_${column}(${aggregator})`;
};
