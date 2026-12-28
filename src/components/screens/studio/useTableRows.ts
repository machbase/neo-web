import { useMemo } from 'react';
import { baseSourceKey, listTimeTables, STUDIO_TABLE_KINDS, type StudioSource } from '@/api/repository/studio';
import { useRead } from '../catalog/useRead';

/** Until a column is resolved, the reader defaults to the first numeric one. */
export const unusedValues = (aSource: StudioSource, aValues: readonly string[], aOthers: readonly StudioSource[]) => {
    const sKey = baseSourceKey(aSource);
    const sUsed = aOthers.filter((aOther) => baseSourceKey(aOther) === sKey).map(({ value }) => value ?? aValues[0]);
    return aValues.filter((aName) => !sUsed.includes(aName));
};

/** Search the columns already returned by the listing, without reading any table's rows. */
export const useTableRows = (aText: string) => {
    const { data, loading, error, reload } = useRead('time-tables', async () =>
        (await listTimeTables()).filter(({ table, times, values }) => table.readable && STUDIO_TABLE_KINDS.has(table.kind) && times.length && values.length),
    );
    const sText = aText.trim().toLowerCase();
    const tables = useMemo(() => {
        if (!sText) return data ?? [];
        const matches = (aName: string) => aName.toLowerCase().includes(sText);
        return (data ?? []).filter(({ table: { database, user, name, kind }, times, values }) =>
            [database, user, name, kind].some(matches) || times.some(matches) || values.some(matches),
        );
    }, [data, sText]);
    return { tables, count: data?.length, loading, error, reload };
};
