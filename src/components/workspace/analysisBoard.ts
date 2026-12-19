import { generateUUID, getId } from '@/utils';
import { createDefaultTagTableOption } from '@/utils/dashboardUtil';
import { DefaultChartOption, getDefaultSeriesOption } from '@/utils/eChartHelper';
import { createTazBoardFromTimeRange } from '../tagAnalyzer/board/boardModel';
import { createPanelSeriesDefinition, PanelSeriesCalculationMode } from '../tagAnalyzer/seriesModel';
import { NAME_CHARS } from '@/utils/fileName';
import { ChartSeriesColorList, GRID_LAYOUT_COLS } from '@/utils/constants';
import { type Interval, DAY } from './trend';
import { sourceSQL } from './catalog';
import type { Source } from './workspace';

export const types = {
    avg: PanelSeriesCalculationMode.Average,
    min: PanelSeriesCalculationMode.Minimum,
    max: PanelSeriesCalculationMode.Maximum,
    sum: PanelSeriesCalculationMode.Sum,
    count: PanelSeriesCalculationMode.Count,
};
const axis = (time: number) => new Date(time).toISOString();

export function boardFor(
    s: Source,
    target: 'wrk' | 'dsh' | 'taz',
    tableInfo: unknown[][],
    options?: {
        tags: string[];
        kind: string;
        interval?: Interval;
        shift?: number;
    },
) {
    const { name, time, tag, value, table, start } = s;
    // The shared Source contract includes the last millisecond. Only Explorer
    // hands off a half-open window and needs an exclusive axis endpoint.
    const end = options && s.end !== undefined ? s.end + 1 : s.end;
    const tags = options?.tags.length ? options.tags : [tag || ''];
    const title = tags.length > 1 ? table.split('.').at(-1) + ' · ' + value : tag || table;
    const file =
        title
            .replace(/\s+/g, ' ')
            .replace(new RegExp('[^' + NAME_CHARS + ']+', 'g'), '-')
            .replace(/^[. ]+/, '')
            .slice(0, 72) || 'Analysis';
    if (target === 'wrk') {
        const sql = sourceSQL(s);
        const cell = {
            id: getId(),
            contents: sql,
            height: 200,
            type: 'sql',
            lang: [
                ['markdown', 'Markdown'],
                ['SQL', 'SQL'],
                ['javascript', 'TQL'],
            ],
            minimal: false,
            result: '',
            status: true,
        };
        return { type: 'wrk', name: file + '.wrk', sheet: [cell], sourceContext: s };
    }
    const tagged = !options || options.kind === 'tag';
    if (
        ((tagged || target === 'taz') && (!tag || !name)) ||
        !time ||
        !value ||
        start === undefined ||
        end === undefined ||
        end <= start
    )
        throw new Error('Choose a time-based tag, numeric value and a valid range.');
    const mode = types[s.aggregate as keyof typeof types] || types.avg;
    if (target === 'taz') {
        const series = tags.map((signal) =>
            createPanelSeriesDefinition({
                key: getId(),
                table,
                tagName: signal,
                calculationMode: mode,
                columns: {
                    name: name!,
                    time,
                    value,
                    timeType: 6,
                    timeBaseTime: true,
                    ...(options ? { exclusiveEndMs: end } : {}),
                },
            }),
        );
        return {
            ...createTazBoardFromTimeRange({
                id: getId(),
                path: '',
                name: file + '.taz',
                chartTitle: title,
                seriesList: series,
                timeRange: { start: axis(start), end: axis(end) },
            }),
            sourceContext: s,
        };
    }
    const aggregator = s.aggregate === 'raw' ? 'value' : s.aggregate || 'avg';
    const panelFor = (shift: number) => {
        const blockList = tags.map((signal, i) => {
            const [base] = createDefaultTagTableOption(
                table.split('.')[1],
                ['', '', '', table],
                options?.kind || 'tag',
                signal,
            );
            return {
                ...base,
                tableInfo,
                ...(options ? { exclusiveEndMs: end - shift } : {}),
                id: generateUUID(),
                name: name || '',
                time,
                value,
                aggregator,
                timeType: 6,
                timeBaseTime: tagged,
                color: ChartSeriesColorList[i % ChartSeriesColorList.length],
                values: base.values.map((v: any) => ({ ...v, id: generateUUID(), value, aggregator })),
            };
        });
        const defaults = structuredClone(DefaultChartOption);
        const label = title + (shift ? ' · ' + (shift === DAY ? 'Previous day' : 'Previous week') : '');
        const interval = options?.interval;
        return {
            ...defaults,
            id: generateUUID(),
            title: label,
            commonOptions: { ...defaults.commonOptions, title: label },
            blockList,
            ...(interval
                ? {
                      isAxisInterval: true,
                      axisInterval: { IntervalType: interval.unit, IntervalValue: String(interval.size) },
                  }
                : {}),
            ...(shift ? { useCustomTime: true, timeRange: { start: start - shift, end: end - shift, refresh: 'Off' } } : {}),
            chartOptions: structuredClone(getDefaultSeriesOption(DefaultChartOption.type)),
            w: options ? GRID_LAYOUT_COLS : 12,
            h: options?.shift ? 7 : 9,
            y: shift ? 7 : 0,
        };
    };
    const panels = [panelFor(0)];
    if (options?.shift) panels.push(panelFor(options.shift));
    return {
        type: 'dsh',
        name: file + '.dsh',
        sourceContext: s,
        dashboard: {
            variables: [],
            title,
            panels,
            timeRange: { start, end, refresh: 'Off' },
            distanceRange: { start: '', end: '' },
        },
    };
}
