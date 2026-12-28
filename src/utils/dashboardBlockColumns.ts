import { isNumberTypeColumn } from './dashboardTypes/columnTypes';
import { isTaglessTableType } from './dashboardTableKind';
import { expandedTagFilters } from './dashboardConditions';
import { normalizeFilterOperator, tagNameColumn } from './dashboardFilterOperators';
import { isJsonTypeColumn, normalizeJsonPath, parseJsonValueField } from './dashboardJsonValue';
import { DATETIME_COLUMN_TYPE, getDefaultTimeFieldColumn, isBaseTimeColumn, isNumericBaseTimeBlock, isTimeFieldColumn } from './timeFieldColumns';

const columnName = (aColumn: any) => String(aColumn?.[0] ?? '');
const columnType = (aColumn: any) => Number(aColumn?.[1]);

const findColumn = (aColumns: any[] = [], aName: string) => {
    const sName = String(aName ?? '').toUpperCase();
    return aColumns.find((aColumn) => columnName(aColumn).toUpperCase() === sName);
};

const valueColumnName = (aValue: string) => parseJsonValueField(aValue)?.column ?? String(aValue ?? '');
const jsonKeyFromValue = (aValue: string, aJsonKey?: string) => normalizeJsonPath(aJsonKey || parseJsonValueField(aValue)?.path || '');

const isValueColumn = (aColumn: any) => !isBaseTimeColumn(aColumn) && (isNumberTypeColumn(columnType(aColumn)) || isJsonTypeColumn(columnType(aColumn)));
const isFilterColumn = (aColumn: any) => columnType(aColumn) === 5;

const getDefaultNameColumn = (aColumns: any[] = []) => {
    return columnName(aColumns.find(isFilterColumn) ?? aColumns[0]);
};

const getDefaultValueColumn = (aColumns: any[] = []) => {
    return columnName(aColumns.find((aColumn) => !isBaseTimeColumn(aColumn) && isNumberTypeColumn(columnType(aColumn))) ?? aColumns.find(isValueColumn));
};

const repairValue = (aValue: string, aJsonKey: string | undefined, aColumns: any[], aDefaultValue: string) => {
    const sColumn = valueColumnName(aValue);
    const sColumnInfo = findColumn(aColumns, sColumn);
    if (sColumn && sColumnInfo && isValueColumn(sColumnInfo)) {
        return {
            value: sColumn,
            jsonKey: isJsonTypeColumn(columnType(sColumnInfo)) ? jsonKeyFromValue(aValue, aJsonKey) : '',
        };
    }

    return {
        value: aDefaultValue,
        jsonKey: '',
    };
};

export const repairDashboardBlockForTableColumns = (
    aBlock: any, aColumns: any[] = [], aTableType: string, tagColumn?: string, migrateFirstFilter = false
) => {
    const sameTag = aTableType === 'tag' && aBlock?.type === 'tag';
    const sDefaultName = tagColumn ?? (sameTag ? tagNameColumn(aBlock) : getDefaultNameColumn(aColumns));
    const sDefaultTime = getDefaultTimeFieldColumn(aColumns);
    const sDefaultValue = getDefaultValueColumn(aColumns);
    const sName = tagColumn ?? (findColumn(aColumns, aBlock?.name) ? aBlock.name : sDefaultName);
    const sTimeColumn = findColumn(aColumns, aBlock?.time);
    const sTime = sTimeColumn && isTimeFieldColumn(sTimeColumn) ? aBlock.time : sDefaultTime;
    // Persist the base column's type/flag so its kind (time vs. distance) can be judged on reload
    // without the full tableInfo. Consumed by convertDashboardMinMaxRows and downstream range/axis logic.
    const sSelectedTimeColumn = findColumn(aColumns, sTime);
    const sValue = repairValue(aBlock?.value, aBlock?.jsonKey, aColumns, sDefaultValue);
    // Switching *into* an expand-only type drops the filter the previous type left behind: a tag
    // block's filter names its NAME column, which the new table does not have.
    const sShouldClearInheritedFilter = isTaglessTableType(aTableType) && aBlock?.type !== aTableType;
    const sValueList =
        aBlock?.values?.length > 0
            ? aBlock.values
            : [
                  {
                      id: aBlock?.id,
                      alias: aBlock?.alias ?? '',
                      value: aBlock?.value,
                      jsonKey: aBlock?.jsonKey,
                      diff: aBlock?.diff ?? 'none',
                      aggregator: aBlock?.aggregator ?? 'avg',
                  },
              ];

    return {
        ...aBlock,
        type: aTableType,
        useCustom: isTaglessTableType(aTableType) ? true : aBlock?.useCustom,
        name: sName,
        time: sTime,
        timeType: sSelectedTimeColumn ? columnType(sSelectedTimeColumn) : DATETIME_COLUMN_TYPE,
        timeBaseTime: sSelectedTimeColumn ? isBaseTimeColumn(sSelectedTimeColumn) : false,
        value: sValue.value,
        jsonKey: sValue.jsonKey,
        tableInfo: aColumns,
        values: sValueList.map((aValue: any) => {
            const sRepairedValue = repairValue(aValue?.value, aValue?.jsonKey, aColumns, sDefaultValue);
            // Rows without a unique ID use object identity to keep an in-progress JSON key.
            if (sRepairedValue.value === aValue?.value && sRepairedValue.jsonKey === aValue?.jsonKey) return aValue;
            return {
                ...aValue,
                value: sRepairedValue.value,
                jsonKey: sRepairedValue.jsonKey,
            };
        }),
        filter: (aBlock?.filter?.length ? aBlock.filter : [{}]).map((aFilter: any, index: number) => {
            if (index === 0 && migrateFirstFilter && tagColumn) {
                const [row] = expandedTagFilters({ ...aBlock, name: tagColumn, tag: aFilter.value });
                return { ...row, useTyping: aFilter.useTyping };
            }
            // A catalog refresh cannot infer what a hand-written condition meant.
            const column = findColumn(aColumns, aFilter?.column);
            if (sameTag && !column && (aFilter?.useTyping || aFilter?.useFilter || aFilter?.value || aFilter?.typingValue)) return aFilter;
            const sColumn = column ? aFilter.column : sDefaultName;
            const sShouldClear = sShouldClearInheritedFilter || sColumn !== aFilter?.column;
            return {
                ...aFilter,
                column: sColumn,
                // Heals the blank operator every `Default*TableOption` used to seed, and any board
                // saved with one. It cannot change what a board charts: a filter reaches the WHERE
                // clause only through `useFilter`, which the editor never sets without an operator.
                operator: normalizeFilterOperator(aFilter?.operator),
                value: sShouldClear ? '' : aFilter?.value,
                useFilter: sShouldClear ? false : aFilter?.useFilter ?? false,
                useTyping: sShouldClear ? false : aFilter?.useTyping ?? false,
                typingValue: sShouldClear ? '' : aFilter?.typingValue,
            };
        }),
    };
};

export const convertDashboardMinMaxRows = (aRows: any[] | undefined, aBlock: any): { min: number; max: number } | undefined => {
    // A SQL aggregate over no rows returns NULL. Number(null) would make it a real zero.
    if (aRows?.[0]?.[0] == null || aRows[0][1] == null) return;
    const sMin = Number(aRows[0][0]);
    const sMax = Number(aRows[0][1]);
    if (!Number.isFinite(sMin) || !Number.isFinite(sMax)) return undefined;

    const sUseNumericBaseTime = isNumericBaseTimeBlock(aBlock);

    if (sUseNumericBaseTime) {
        return {
            min: sMin,
            max: sMax,
        };
    }

    return {
        min: Math.floor(sMin / 1000000),
        max: Math.floor(sMax / 1000000),
    };
};
