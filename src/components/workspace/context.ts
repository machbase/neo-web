import type { GBoardListType } from '@/recoil/recoil';
import { qualifyTableName } from '@/utils/qualifiedTableName';
import { getCurrentDatabaseName } from '@/utils/currentDatabaseState';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { parseRangeInputValue } from '../tagAnalyzer/rangeExpression/rangeInput';
import { isTagAnalyzerEligibleBlock } from '@/utils/tagAnalyzerFields';
import type { Source } from './workspace';

function fixedBounds(input?: { start: string | number; end: string | number }) {
    if (input?.start == null || input?.end == null) return undefined;
    if (String(input.start).includes('last') || String(input.end).includes('last')) return undefined;
    const ms = timeMinMaxConverter(input.start, input.end, { min: NaN, max: NaN });
    const start = ms?.min ?? parseRangeInputValue(String(input.start), 'time');
    const end = ms?.max ?? parseRangeInputValue(String(input.end), 'time');
    return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < end ? { start, end } : undefined;
}

export function boardSources(board: GBoardListType): Source[] {
    const sources: Source[] = [];
    const add = (entry: Source, range?: { start: string | number; end: string | number }, exclusiveEndMs?: number) => {
        if (!entry.table || !entry.tag || entry.tag.includes('{{')) return;
        const table = entry.table.split('.').length === 2 ? getCurrentDatabaseName() + '.' + entry.table : entry.table;
        const bounds = fixedBounds(range);
        if (bounds && bounds.end === exclusiveEndMs) bounds.end -= 1;
        sources.push({ ...entry, table, zone: board.sourceContext?.zone || 'LOCAL', ...bounds });
    };
    // Read the current axis and series, not just the interval used when the tab opened.
    if (board.type === 'dsh' && Array.isArray(board.dashboard?.panels)) {
        for (const p of board.dashboard.panels) {
            if (!Array.isArray(p?.blockList)) continue;
            for (const b of p.blockList) {
                if (!b || !isTagAnalyzerEligibleBlock(b)) continue;
                add(
                    {
                        table: qualifyTableName(b.userName, b.table),
                        tag: b.tag,
                        name: b.name,
                        time: b.time,
                        value: b.value,
                        aggregate: b.aggregator,
                    },
                    p.useCustomTime ? p.timeRange : board.dashboard.timeRange,
                    b.exclusiveEndMs,
                );
            }
        }
    }
    if (board.type === 'taz') {
        for (const panel of board.panels || []) {
            const interval = panel?.time?.lastViewedRange?.mainRange || panel?.time?.rangeInput;
            if (!Array.isArray(panel?.query?.tagSet)) continue;
            for (const item of panel.query.tagSet) {
                if (!item?.sourceColumns || item.sourceColumns.timeType !== 6) continue;
                add(
                    {
                        table: item.table,
                        name: item.sourceColumns.name,
                        time: item.sourceColumns.time,
                        value: item.sourceColumns.value,
                        tag: item.sourceTagName,
                        aggregate: item.calculationMode?.toLowerCase(),
                    },
                    interval,
                    item.sourceColumns.exclusiveEndMs,
                );
            }
        }
    }
    if (!sources.length && board.sourceContext) sources.push(board.sourceContext);
    return sources;
}
