import { boardSources } from './context';
import type { GBoardListType } from '@/recoil/recoil';
import { useState } from 'react';
import { LuArrowUpRight, LuChartSpline, LuLayoutDashboard, LuNotebookText, LuSquareTerminal } from 'react-icons/lu';
import { Toast } from '@/design-system/components';
import { generateUUID, getId } from '@/utils';
import { createDefaultTagTableOption } from '@/utils/dashboardUtil';
import { DefaultChartOption, getDefaultSeriesOption } from '@/utils/eChartHelper';
import { createTazBoardFromTimeRange } from '../tagAnalyzer/board/boardModel';
import { createPanelSeriesDefinition, PanelSeriesCalculationMode } from '../tagAnalyzer/seriesModel';
import { columnSql, parseColumns, sourceSQL, tableSource, useGrid, useTables } from './catalog';
import { sqlIdentifierPath } from '@/utils/queryText';
import { type Source, useWorkspace } from './workspace';
import { TablePicker } from './TablePicker';
import { Dialog } from './ui';

const types = {
    avg: PanelSeriesCalculationMode.Average,
    min: PanelSeriesCalculationMode.Minimum,
    max: PanelSeriesCalculationMode.Maximum,
    sum: PanelSeriesCalculationMode.Sum,
};
const axis = (time: number) => new Date(time).toISOString();

function boardFor(s: Source, target: 'wrk' | 'dsh' | 'taz', tableInfo: unknown[][]) {
    const { name, time, tag, value, table, start, end } = s;
    const title = tag || table;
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
        return { type: 'wrk', name: title + '.wrk', sheet: [cell], sourceContext: s };
    }
    if (!tag || !name || !time || !value || start === undefined || end === undefined || end <= start)
        throw new Error('Choose a time-based tag, numeric value and a valid range.');
    const mode = types[s.aggregate as keyof typeof types] || types.avg;
    if (target === 'taz') {
        const series = createPanelSeriesDefinition({
            key: getId(),
            table,
            tagName: tag,
            calculationMode: mode,
            columns: { name, time, value, timeType: 6, timeBaseTime: true },
        });
        return {
            ...createTazBoardFromTimeRange({
                id: getId(),
                path: '',
                name: title + '.taz',
                chartTitle: title,
                seriesList: [series],
                timeRange: { start: axis(start), end: axis(end) },
            }),
            sourceContext: s,
        };
    }
    const tableParts = table.split('.');
    const [base] = createDefaultTagTableOption(tableParts[1], ['', '', '', table], 'tag', tag);
    const block = {
        ...base,
        tableInfo,
        id: generateUUID(),
        name,
        time,
        value,
        aggregator: s.aggregate || 'avg',
        timeType: 6,
        timeBaseTime: true,
        values: base.values.map((v: any) => ({ ...v, value, aggregator: s.aggregate || 'avg' })),
    };
    const defaults = structuredClone(DefaultChartOption);
    const panel = {
        ...defaults,
        id: generateUUID(),
        title,
        commonOptions: { ...defaults.commonOptions, title },
        blockList: [block],
        chartOptions: structuredClone(getDefaultSeriesOption(DefaultChartOption.type)),
        w: 12,
        h: 9,
    };
    return {
        type: 'dsh',
        name: title + '.dsh',
        sourceContext: s,
        dashboard: {
            variables: [],
            title,
            panels: [panel],
            timeRange: { start, end, refresh: 'Off' },
            distanceRange: { start: '', end: '' },
        },
    };
}

export function BoardLinks({ board }: { board: GBoardListType }) {
    const [options, set] = useState<Source[]>();
    const [index, pick] = useState(0);
    if (!board.sourceContext && board.type !== 'dsh' && board.type !== 'taz' && board.type !== 'wrk') return null;
    return (
        <div className="nw-context">
            <button
                className="nw-btn"
                onClick={() => {
                    set(boardSources(board));
                    pick(0);
                }}
            >
                <LuArrowUpRight />
                Linked data
            </button>
            {options && (
                <HandoffDialog
                    key={index}
                    source={options[index]}
                    close={() => set(undefined)}
                    picker={
                        options.length > 1 ? (
                            <label>
                                Signal
                                <select value={index} onChange={(e) => pick(+e.target.value)}>
                                    {options.map((s, i) => (
                                        <option key={i} value={i}>
                                            {s.table} · {s.tag}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        ) : null
                    }
                />
            )}
        </div>
    );
}
export function Handoff({
    source,
    label = 'Open in',
    selectedTime,
    initialSQL,
}: {
    source?: Source;
    label?: string;
    selectedTime?: number;
    initialSQL?: string;
}) {
    const [visible, set] = useState(false);
    return (
        <>
            <button className="nw-btn" onClick={() => set(true)}>
                <LuArrowUpRight />
                {label}
            </button>
            {visible && (
                <HandoffDialog
                    source={source}
                    initialSQL={initialSQL}
                    selectedTime={selectedTime}
                    close={() => set(false)}
                />
            )}
        </>
    );
}

function HandoffDialog({
    source,
    close,
    selectedTime,
    initialSQL,
    picker,
}: {
    picker?: React.ReactNode;
    source?: Source;
    close: () => void;
    selectedTime?: number;
    initialSQL?: string;
}) {
    const { open, sql } = useWorkspace();
    const { table, tables, key, select, error } = useTables(true, 0, source?.table);
    const { data, error: metadataError } = useGrid(table ? columnSql(table) : undefined);
    const columns = parseColumns(data);
    const [tag, pick] = useState(source?.tag || '');
    const [value, field] = useState(source?.value || '');
    const [aggregate, method] = useState(
        source?.aggregate && Object.keys(types).includes(source.aggregate) ? source.aggregate : 'avg',
    );
    const [start, from] = useState(() =>
        axis(selectedTime !== undefined ? selectedTime - 1000 : (source?.start ?? Date.now() - 3600000)),
    );
    const [end, to] = useState(() => axis(selectedTime !== undefined ? selectedTime + 1000 : (source?.end ?? Date.now())));
    const base = table && columns.length ? tableSource(table, columns, tag) : undefined;
    const stat =
        table && table.kind === 'TAG' && base?.time
            ? sqlIdentifierPath(table.db, table.owner, 'V$' + table.name + '_STAT')
            : undefined;
    const { data: tags, error: tagError } = useGrid(
        stat ? 'SELECT NAME FROM ' + stat + ' ORDER BY NAME LIMIT 500' : undefined,
    );
    const current = base
        ? {
              ...base,
              zone: source?.zone || 'LOCAL',
              start: Date.parse(start),
              end: Date.parse(end),
              aggregate,
              value: value || base.value,
          }
        : undefined;
    const valid = !!current && Number.isFinite(current.start) && Number.isFinite(current.end) && current.start < current.end;
    const canPlot =
        valid &&
        !!tag &&
        !!current?.value &&
        columns.some((c) => c.name === current.value) &&
        !!current?.time &&
        !!current.name;
    const navigate = (tool: 'sql' | 'wrk' | 'taz' | 'dsh') => {
        try {
            if (!current || !valid) return;
            if (tool === 'sql') sql(sourceSQL(current), 'Interval.sql', { source: current, zone: current.zone });
            else open(boardFor(current, tool, data!.rows));
            close();
        } catch (e) {
            Toast.error(String(e));
        }
    };
    return (
        <Dialog title="Open an analysis" onClose={close}>
            <p>
                Review the source and fixed interval. Charts read the source again. Times below are ISO timestamps, including
                the offset.
            </p>
            {picker}
            {source?.start === undefined && selectedTime === undefined && (
                <small>Review the proposed last hour. No unambiguous fixed interval was available.</small>
            )}
            <label>
                Source table
                <TablePicker
                    label="Source table"
                    items={tables}
                    value={key}
                    onChange={(name) => {
                        select(name);
                        pick('');
                        field('');
                    }}
                />
            </label>
            {(error || metadataError || tagError) && <p className="nw-error">{error || metadataError || tagError}</p>}
            {base?.name && (
                <div className="nw-fields">
                    <label>
                        Tag
                        <input
                            aria-label="Tag"
                            list="nw-tags"
                            placeholder="Select or enter a tag"
                            value={tag}
                            onChange={(e) => pick(e.target.value)}
                        />
                        <datalist id="nw-tags">
                            {tags?.rows.map((r) => <option key={String(r[0])}>{String(r[0])}</option>)}
                        </datalist>
                    </label>
                    <label>
                        Value
                        <select value={value || base.value || ''} onChange={(e) => field(e.target.value)}>
                            {columns
                                .filter(
                                    (c) => [4, 8, 12, 16, 20, 104, 108, 112].includes(c.code) && !c.desc.startsWith('base'),
                                )
                                .map((c) => (
                                    <option key={c.name}>{c.name}</option>
                                ))}
                        </select>
                    </label>
                    <label>
                        Chart aggregation
                        <select value={aggregate} onChange={(e) => method(e.target.value)}>
                            {Object.keys(types).map((m) => (
                                <option key={m}>{m}</option>
                            ))}
                        </select>
                    </label>
                </div>
            )}
            {base?.time && (
                <div className="nw-fields">
                    <label>
                        From
                        <input value={start} onChange={(e) => from(e.target.value)} />
                    </label>
                    <label>
                        To
                        <input value={end} onChange={(e) => to(e.target.value)} />
                    </label>
                </div>
            )}
            {!valid && current && <p className="nw-error">Enter a valid interval with an end after the start.</p>}
            {!canPlot && (
                <small>
                    For a dashboard or Tag Analyzer, select a time-based TAG table, a tag and a numeric measurement.
                </small>
            )}
            <div className="nw-line">
                <button className="nw-btn" disabled={!valid} onClick={() => navigate('sql')}>
                    <LuSquareTerminal />
                    SQL
                </button>
                <button className="nw-btn" disabled={!valid} onClick={() => navigate('wrk')}>
                    <LuNotebookText />
                    Worksheet
                </button>
                <button className="nw-btn primary" disabled={!canPlot} onClick={() => navigate('taz')}>
                    <LuChartSpline />
                    Tag Analyzer
                </button>
                <button className="nw-btn" disabled={!canPlot} onClick={() => navigate('dsh')}>
                    <LuLayoutDashboard />
                    Dashboard
                </button>
            </div>
            {initialSQL && (
                <button
                    className="nw-text"
                    onClick={() => {
                        const cell = {
                            id: getId(),
                            contents: initialSQL,
                            height: 220,
                            type: 'sql',
                            minimal: false,
                            result: '',
                            status: true,
                        };
                        open({ type: 'wrk', name: 'Query.wrk', sheet: [cell], sourceContext: source });
                        close();
                    }}
                >
                    Copy original SQL into a worksheet
                </button>
            )}
        </Dialog>
    );
}
