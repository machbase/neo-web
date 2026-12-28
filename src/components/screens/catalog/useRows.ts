import { readLatestRows } from '@/api/repository/catalog';
import { isTimeType } from '../shared/cellTime';
import { formatNanos } from './catalogModel';
import { useRead } from './useRead';
import type { TableState } from './useTableData';

/** The columns shown: the engine's own ones stay out, except a log table's arrival time. */
export const shownColumns = ({ data: { schema } }: Pick<TableState, 'data'>) =>
    (schema?.columns ?? []).filter(({ name }) => !name.startsWith('_') || name === schema?.axis?.column).map(({ name }) => name);

export const useRows = (aState: TableState, aLimit: number) => {
    const { data, shown } = aState;
    const { table, schema, tags, version, extent } = data;
    const sIsReady = !!schema && (table.kind === 'VIEW' || !!extent) && (!schema.tag || tags.length > 0);
    return useRead(sIsReady ? JSON.stringify([tags, shown, aLimit, version]) : null, async () => {
        const sAnswer = await readLatestRows({ table, schema: schema!, columns: shownColumns(aState), tags, range: shown }, aLimit);
        // times as they are shown, so that the filter and the statistics work on what is on screen
        const sTimes = sAnswer.types.map(isTimeType);
        return { ...sAnswer, rows: sAnswer.rows.map((aRow) => aRow.map((aCell, i) => (sTimes[i] && aCell !== null ? formatNanos(aCell) : aCell))) };
    });
};
