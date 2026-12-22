import i18n from '@/i18n';
import { axisValue, pathOf, rowsSql, type CatalogRange, type CatalogSchema, type CatalogTable, type CatalogTag } from '@/api/repository/catalog';
import { sqlString } from '@/utils/queryText';
import { nameSql } from '../import/newTable';
import { tqlSqlLiteral } from '@/utils/sqlFormatter';
import { formatCount, formatDuration, formatRange, formatValue, localZone, sharedStep, spokenRange, valueRange } from './catalogModel';
import type { TagStats } from './RangeStats';

// A range of some tags as worksheet cells (#1610): the .wrk format the worksheet editor already opens and runs.

export interface WorksheetSource {
    table: CatalogTable;
    schema: CatalogSchema;
    tags: readonly string[];
    value: string;
    range: CatalogRange;
    /** What is known of each tag, in the same order. */
    known: readonly (CatalogTag | undefined)[];
}

const ROW_LIMIT = 1000;
const inMarkdown = (aText: string) => aText.replace(/[\\`*_{}[\]<>|#~]/g, '\\$&').replace(/[\r\n]+/g, ' ');

/** Each tag's average over the range, as one line each. */
export const chartTql = ({ table, schema, tags, value, range, known }: WorksheetSource): string => {
    const { column, kind } = schema.axis!;
    const sAxis = nameSql(column);
    const sTag = nameSql(schema.tag!);
    const sStep = sharedStep(kind, range, known);
    const sBin =
        kind === 'distance'
            ? `FLOOR(${sAxis} / ${sStep}) * ${sStep}`
            : sStep < 1000
              ? `DATE_BIN('msec', ${sStep}, ${sAxis})`
              : `DATE_BIN('second', ${sStep / 1000}, ${sAxis})`;
    const sSql = [
        `SELECT ${sBin} AS AT,`,
        tags.map((aTag) => `    AVG(CASE WHEN ${sTag} = ${sqlString(aTag)} THEN ${nameSql(value)} END)`).join(',\n'),
        `FROM ${pathOf(table)}`,
        `WHERE ${sTag} IN (${tags.map(sqlString).join(', ')})`,
        `  AND ${sAxis} BETWEEN ${axisValue(kind, range[0])} AND ${axisValue(kind, range[1])}`,
        'GROUP BY AT',
        'ORDER BY AT',
    ].join('\n');
    const sOption = {
        animation: false,
        tooltip: { trigger: 'axis' },
        legend: {},
        xAxis: { type: kind === 'time' ? 'time' : 'value', min: range[0], max: range[1] },
        yAxis: { type: 'value', scale: true },
    };
    const sSeries = tags.map((aTag, i) => `            { type: "line", showSymbol: false, name: ${JSON.stringify(aTag)}, data: column(${i + 1}) }`);
    return [
        `SQL(${tqlSqlLiteral(sSql)})`,
        ...tags.map((_, i) => `MAPVALUE(${i + 1}, list(value(0), value(${i + 1})))`),
        'CHART(',
        '    size("100%", "320px"),',
        '    chartOption({',
        ...Object.entries(sOption).map(([aKey, aOption]) => `        ${aKey}: ${JSON.stringify(aOption)},`),
        '        series: [',
        sSeries.join(',\n'),
        '        ]',
        '    })',
        ')',
    ].join('\n');
};

export const rowsStatement = ({ table, schema, tags, range }: WorksheetSource): string =>
    `${rowsSql({ table, schema, columns: schema.columns.filter(({ name }) => !name.startsWith('_')).map(({ name }) => name), tags, range })}\nLIMIT ${ROW_LIMIT};`;

const cell = (type: 'mrk' | 'tql' | 'sql', contents: string) => ({ type, contents, minimal: type !== 'sql' });

/** The chart and the rows under it. */
export const rangeCells = (aSource: WorksheetSource) => [
    cell('mrk', `# ${inMarkdown(aSource.table.name)}\n\n${inMarkdown(aSource.tags.join(', '))}, ${formatRange(aSource.schema.axis!.kind, aSource.range)}`),
    cell('tql', chartTql(aSource)),
    cell('sql', rowsStatement(aSource)),
];

export interface AnalysisNotes {
    title: string;
    unit?: string;
    stats: readonly TagStats[];
    note: string;
}

/** The same with what was found in the range: each tag's numbers, and a note for whoever reads it next. */
export const analysisCells = (aSource: WorksheetSource, { title, unit, stats, note }: AnalysisNotes) => {
    const { table, schema, value, range } = aSource;
    const isTime = schema.axis!.kind === 'time';
    const sSpan = isTime ? spokenRange('time', range) : valueRange(range[0], range[1]);
    const sHeads = [
        i18n.t('workspace.catalog.tag.label'),
        i18n.t('workspace.catalog.samples.label'),
        i18n.t('workspace.catalog.average.label'),
        i18n.t('workspace.catalog.minimum.label'),
        i18n.t('workspace.catalog.maximum.label'),
        i18n.t('workspace.catalog.deviation.label'),
        i18n.t('workspace.catalog.change.label'),
    ];
    const sText = [
        `# ${inMarkdown(title)}`,
        '',
        `- ${i18n.t('workspace.worksheet.table.label', { name: inMarkdown(`${table.database}.${table.user}.${table.name}`) })}`,
        `- ${i18n.t('workspace.worksheet.value.label', { name: `${inMarkdown(value)}${unit ? ` (${inMarkdown(unit)})` : ''}` })}`,
        `- ${
            isTime
                ? i18n.t('workspace.worksheet.period.label', { range: `${sSpan} (${formatDuration(range[1] - range[0])}, ${localZone()})` })
                : i18n.t('workspace.worksheet.range.label', { range: sSpan })
        }`,
        '',
        `| ${sHeads.join(' | ')} |`,
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...stats.map(
            ({ tag, count, average, min, max, deviation, change }) =>
                `| ${inMarkdown(tag)} | ${formatCount(count)} | ${[average, min, max, deviation].map(formatValue).join(' | ')} | ${formatChange(change)} |`,
        ),
        ...(note.trim() ? ['', `## ${i18n.t('workspace.catalog.notes.label')}`, '', note.trim()] : []),
    ].join('\n');
    return [cell('mrk', sText), ...rangeCells(aSource).slice(1)];
};

export const formatChange = (aChange: number | undefined) => (aChange === undefined ? '–' : `${aChange > 0 ? '+' : ''}${formatValue(aChange)}`);
