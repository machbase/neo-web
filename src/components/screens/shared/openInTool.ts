import { createTagAnalyzerBoardFromPayload } from '@/components/tagAnalyzer/application/adapters';
import { generateUUID, getId } from '@/utils';
import { createDefaultTagTableOption } from '@/utils/dashboardUtil';
import { DefaultChartOption, DefaultCommonOption, getDefaultSeriesOption } from '@/utils/eChartHelper';
import { lineColors } from '@/utils/helpers/tags';
import { qualifyThreePart } from '@/utils/qualifiedTableName';
import { rangeCells, rowsStatement, type WorksheetSource } from '../catalog/analysisWorksheet';

// Some tags over a range, as a new tab of another tool (#1610). Each tool opens what it opens anyway: its own file's
// content, not saved yet.

export type OpenTool = 'sql' | 'taz' | 'wrk' | 'dsh';
/** The keys of the tools' names. */
export const TOOL_LABELS: Readonly<Record<OpenTool, string>> = {
    sql: 'workspace.nav.sql.label',
    taz: 'workspace.nav.taz.label',
    wrk: 'new-board.card.wrk.title',
    dsh: 'new-board.card.dsh.title',
};

const qualified = ({ table }: WorksheetSource) => qualifyThreePart(table.database, table.user, table.name);

/** The base column's type as the engine's own number: these tools tell a time from a distance by it. */
const axisType = ({ schema }: WorksheetSource) => Number(schema.listed.find(([aName]) => aName === schema.axis!.column)?.[1]);

const tagAnalyzer = (aSource: WorksheetSource) => {
    const { table, schema, tags, value, range } = aSource;
    const { column, kind } = schema.axis!;
    const [start, end] = kind === 'time' ? [Math.floor(range[0]), Math.ceil(range[1])] : range;
    const sResult = createTagAnalyzerBoardFromPayload({
        title: table.name,
        range: kind === 'time' ? { startEpochMs: start, endEpochMs: end } : { startValue: start, endValue: end },
        tags: tags.map((tagName) => ({
            tagName,
            table: qualified(aSource),
            calculationMode: 'avg',
            alias: '',
            weight: 1,
            colName: { name: schema.tag, time: column, value, timeType: axisType(aSource), timeBaseTime: true, jsonKey: '' },
        })),
    });
    if (sResult.status !== 'ok') return undefined;
    const { board } = sResult;
    // Left to itself the chart opens on the middle of the range. As the range last seen it opens on all of it, and still
    // follows the board's range: a range of its own would not.
    const lastViewedRange = { mainRange: { start, end }, navigatorRange: { start, end } };
    return { ...board, panels: board.panels.map((aPanel) => ({ ...aPanel, time: { ...aPanel.time, useLastViewedRange: true, lastViewedRange } })) };
};

const dashboard = (aSource: WorksheetSource) => {
    const { table, schema, tags, value, range } = aSource;
    const { column, kind } = schema.axis!;
    const isTime = kind === 'time';
    const blockList = tags.map((aTag, i) => ({
        ...createDefaultTagTableOption(table.user, ['', '', '', qualified(aSource)], 'tag', aTag)[0],
        id: getId(),
        name: schema.tag,
        time: column,
        timeType: axisType(aSource),
        timeBaseTime: true,
        value,
        tableInfo: schema.listed,
        color: lineColors[i],
    }));
    return {
        variables: [],
        timeRange: { start: isTime ? Math.floor(range[0]) : 'now-1h', end: isTime ? Math.ceil(range[1]) : 'now', refresh: 'Off' },
        distanceRange: isTime ? { start: '', end: '' } : { start: range[0], end: range[1] },
        title: table.name,
        // as wide as the board
        panels: [
            {
                ...structuredClone(DefaultChartOption),
                id: generateUUID(),
                commonOptions: { ...structuredClone(DefaultCommonOption), title: value },
                blockList,
                chartOptions: structuredClone(getDefaultSeriesOption('line')),
                w: 36,
                h: 12,
            },
        ],
    };
};

/** What a new tab of the tool holds. */
export const toolFields = (aTool: OpenTool, aSource: WorksheetSource): Record<string, unknown> | undefined => {
    if (aTool === 'sql') return { code: rowsStatement(aSource) };
    if (aTool === 'wrk') return { sheet: rangeCells(aSource) };
    if (aTool === 'dsh') return { dashboard: dashboard(aSource) };
    const sBoard = tagAnalyzer(aSource);
    return sBoard && { ...sBoard };
};
