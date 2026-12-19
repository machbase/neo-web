import { useMemo, useState } from 'react';
import {
    LuArrowLeft,
    LuArrowRight,
    LuChartSpline,
    LuCloudUpload,
    LuCopy,
    LuDatabase,
    LuDownload,
    LuRefreshCw,
    LuSearch,
    LuSquareTerminal,
} from 'react-icons/lu';
import { Toast } from '@/design-system/components';
import { sqlIdentifierPath, sqlString, sqlContains, sqlIdentifier } from '@/utils/queryText';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { buildRetentionQuery, CheckIndexFlag, describeTablePrivilege } from '../side/DBExplorer/utils';
import { filterRows, type Grid } from '../sql/results';
import { downloadCsv } from '../sql/downloadCsv';
import { Stats } from '../sql/ResultPane';
import {
    type Table,
    type Column,
    columnSql,
    displayTime,
    parseColumns,
    readableGrid,
    sourceSQL,
    previewSQL,
    tableDDL,
    tableSource,
    useGrid,
    useTables,
} from './catalog';
import { useWorkspace, type WorkspacePage } from './workspace';
import { Empty, PageTitle, DataGrid, Dialog } from './ui';
import { fixedWindow } from './catalog';
import { Handoff } from './Handoff';
import { Analyze } from './Analyze';
import { isImportKind } from './importSchema';
import { matchTarget, useDataSearch, canReadTable } from './dataSearch';
import { SearchLabel, SearchStatus, SearchIcon } from './SearchLabel';
import './explorer.scss';
import { TablePicker } from './TablePicker';
import request from '@/api/core';

export function Catalog({ active, info }: { active: boolean; info: WorkspacePage }) {
    const [rev, reload] = useState(0);
    const { tables, table, select, key, error, busy } = useTables(active, rev, info.table);
    const [search, set] = useState('');
    const [kind, filter] = useState('');
    const { page, side } = useWorkspace();
    const intent = info.view === 'Analyze';
    const available = useMemo(() => (intent ? tables.filter(canReadTable) : tables), [tables, intent]);
    const choices = useMemo(() => available.filter((t) => !kind || t.kind === kind), [available, kind]);
    const matches = useDataSearch(choices, !table && active && !busy && !error ? search : '');
    const [count, limit] = useState(80);
    return (
        <>
            <PageTitle
                title={table?.name || 'Data explorer'}
                group="Data"
                description={
                    table
                        ? undefined
                        : intent
                          ? 'Choose a table or find a signal to start an analysis.'
                          : 'Search tables, columns, tags and equipment available to this account.'
                }
                actions={
                    <>
                        {table && (
                            <>
                                <button className="nw-text" onClick={() => select('')}>
                                    <LuArrowLeft />
                                    All tables
                                </button>
                                <TablePicker items={available} value={key} onChange={select} />
                            </>
                        )}
                        <button className="nw-icon" aria-label="Refresh tables" onClick={() => reload((n) => n + 1)}>
                            <LuRefreshCw />
                        </button>
                        <button className="nw-btn" onClick={() => side('DBEXPLORER')}>
                            <LuDatabase />
                            Database tree
                        </button>
                        {!table && (
                            <button className="nw-btn primary" onClick={() => page('import')}>
                                <LuCloudUpload />
                                Import data
                            </button>
                        )}
                    </>
                }
            />
            {error && <Empty error>{error}</Empty>}
            {table ? (
                <div className="nw-stack">
                    <TableDetail
                        key={table.full}
                        table={table}
                        active={active}
                        revision={rev}
                        initialTag={info.source?.table === table.full ? info.source.tag : undefined}
                        initialSignals={info.table === table.full ? info.signals : undefined}
                        initialTab={!info.table || info.table === table.full ? info.view : undefined}
                        initialColumn={info.table === table.full ? info.target : undefined}
                        saved={info.table === table.full ? info.saved : undefined}
                        asset={info.table === table.full ? info.asset : undefined}
                    />
                </div>
            ) : (
                <>
                    <div className="nw-line nw-search">
                        <LuSearch />
                        <input
                            type="search"
                            placeholder="Search tables, columns, tags or equipment"
                            maxLength={120}
                            aria-label="Find tables, columns, tags or equipment"
                            value={search}
                            onChange={(e) => set(e.target.value)}
                        />
                        <select aria-label="Table type" value={kind} onChange={(e) => filter(e.target.value)}>
                            <option value="">All types</option>
                            {[...new Set(available.map((t) => t.kind))].map((k) => (
                                <option key={k}>{k}</option>
                            ))}
                        </select>
                        <small>{search.trim() ? matches.hits.length + ' matches' : choices.length + ' objects'}</small>
                    </div>
                    {!busy && key && (
                        <p className="nw-warn">
                            The selected table is no longer available. Check the database and your SELECT access.
                        </p>
                    )}
                    {busy ? (
                        <Empty>Reading catalog…</Empty>
                    ) : search.trim() ? (
                        <div className="ne-match-list">
                            {matches.hits.slice(0, count).map((hit) => (
                                <div key={hit.kind + ':' + hit.table.full + ':' + hit.title} className="ne-match-item">
                                    <button onClick={() => page('catalog', matchTarget(hit, intent || !!hit.tags))}>
                                        <SearchIcon hit={hit} />
                                        <SearchLabel hit={hit} />
                                    </button>
                                    {hit.tags || intent ? (
                                        <button className="nw-text" onClick={() => page('catalog', matchTarget(hit, false))}>
                                            {hit.kind === 'Column' ? 'Columns' : 'Preview'}
                                        </button>
                                    ) : (
                                        <button className="nw-text" onClick={() => page('catalog', matchTarget(hit, true))}>
                                            <LuChartSpline />
                                            Analyze
                                        </button>
                                    )}
                                </div>
                            ))}
                            <SearchStatus data={matches} loading={busy} error={error} empty={!matches.hits.length} />
                        </div>
                    ) : !choices.length ? (
                        <Empty>
                            {tables.length ? 'No matching tables.' : 'No user tables yet. Import a file to begin.'}
                        </Empty>
                    ) : (
                        <div className="nw-catalog">
                            {choices.slice(0, count).map((t) => (
                                <button key={t.full} onClick={() => select(t.full)} data-testid={'table-' + t.name}>
                                    <LuDatabase />
                                    <span>
                                        <strong>{t.name}</strong>
                                        <small>
                                            {t.db} / {t.owner}
                                        </small>
                                    </span>
                                    <small>{t.kind}</small>
                                    <LuArrowRight />
                                </button>
                            ))}
                        </div>
                    )}
                    {count < (search.trim() ? matches.hits.length : choices.length) && (
                        <button className="nw-text" onClick={() => limit((n) => n + 80)}>
                            Show more
                        </button>
                    )}
                </>
            )}
        </>
    );
}

function TableDetail({
    table: t,
    active,
    revision,
    saved,
    asset,
    initialTag,
    initialSignals,
    initialTab,
    initialColumn,
}: {
    table: Table;
    active: boolean;
    revision: number;
    initialTag?: string;
    initialSignals?: string[];
    saved?: WorkspacePage['saved'];
    asset?: string;
    initialTab?: string;
    initialColumn?: string;
}) {
    const readable = canReadTable(t);
    const [tab, choose] = useState(initialTab || 'Preview');
    const [visited, visit] = useState(tab === 'Analyze');
    const [tag, setTag] = useState(initialTag || '');
    const pick = (next: string) => {
        if (next !== tag) visit(false);
        setTag(next);
    };
    const { data: meta, error } = useGrid(columnSql(t), revision);
    const columns = parseColumns(meta);
    const source = tableSource(t, columns, tag);
    const [search, set] = useState('');
    const [tagSearch, find] = useState('');
    const [exporting, exportDialog] = useState(false);
    const { open, sql, page } = useWorkspace();
    const table = sqlIdentifierPath(t.full);
    const isTag = t.kind === 'TAG';
    const since = isTag && source.time ? sqlIdentifierPath(t.db, t.owner, 'V$' + t.name + '_STAT') : '';
    const timestamp = source.time ? sqlIdentifier(source.time) : t.kind === 'LOG' ? '_ARRIVAL_TIME' : undefined;
    const preview = previewSQL(
        { ...source, time: source.time || (t.kind === 'LOG' ? '_ARRIVAL_TIME' : undefined) },
        columns,
    );
    const tabs = [
        'Preview',
        ...(readable ? ['Analyze'] : []),
        'Overview',
        'Columns',
        ...(since ? ['Tags'] : []),
        'Statistics',
        'Indexes',
        'Rollups',
        'Retention',
        'DDL',
        'Permissions',
    ];
    const queries: Record<string, string> = {
        Preview: preview,
        Statistics: preview,
        Columns: preview,
        Overview: since
            ? `SELECT SUM(ROW_COUNT), MIN(MIN_TIME), MAX(MAX_TIME) FROM ${since}${tag ? ' WHERE NAME = ' + sqlString(tag) : ''}`
            : `SELECT COUNT(*)${timestamp ? ', MIN(' + timestamp + '), MAX(' + timestamp + ')' : ''} FROM ${table}`,
        Tags: `SELECT NAME,ROW_COUNT,MIN_TIME,MAX_TIME,RECENT_ROW_TIME FROM ${since} ${tagSearch ? 'WHERE NAME LIKE ' + sqlContains(tagSearch) : ''} ORDER BY MAX_TIME DESC LIMIT 200`,
        Indexes: `SELECT I.NAME, I.TYPE, C.NAME AS COLUMN_NAME FROM M$SYS_INDEXES I INNER JOIN M$SYS_INDEX_COLUMNS C ON C.INDEX_ID=I.ID AND I.TABLE_ID=C.TABLE_ID AND I.DATABASE_ID=C.DATABASE_ID WHERE I.TABLE_ID=${t.id} AND I.DATABASE_ID=${t.dbId}`,
        Rollups: `SELECT ROLLUP_NAME,ROLLUP_TABLE,SOURCE_TABLE,COLUMN_NAME,INTERVAL_TIME,ENABLED,RUN_STATE FROM V$ROLLUP WHERE DATABASE_ID=${t.dbId} AND OWNER_NAME=${sqlString(t.owner)} AND ROOT_TABLE=${sqlString(t.name)}`,
        Retention: buildRetentionQuery({ databaseId: t.dbId, userName: t.owner, tableName: t.name }),
        Permissions: `SELECT USER_NAME,PRIV FROM M$SYS_USER_ACCESS WHERE DB_NAME=${sqlString(t.db)} AND OWNER_NAME=${sqlString(t.owner)} AND TABLE_NAME=${sqlString(t.name)}`,
    };
    const result = useGrid(active && meta ? queries[tab] : undefined, revision);
    const storage = useGrid(
        active && tab === 'Overview'
            ? `SELECT STORAGE_USAGE FROM V$STORAGE_TABLES WHERE ID=${t.id} AND TABLESPACE_ID=(SELECT TABLESPACE_ID FROM M$SYS_TABLES WHERE ID=${t.id} AND DATABASE_ID=${t.dbId})`
            : undefined,
        revision,
    );
    const data = result.data;
    const rows = data ? filterRows(readableGrid(data).rows, search) : [];
    const ddl = tableDDL(t, columns);
    const chart = () => {
        if (!source.time || !source.value) return;
        const window = fixedWindow(source);
        const statement = sourceSQL(window, 200)
            .replace('SELECT *', 'SELECT ' + sqlIdentifier(source.time) + ', ' + sqlIdentifier(source.value))
            .replace(' DESC', ' ASC');
        sql(statement, t.name + ' · 1h.sql', { source: window, view: 'chart', format: 'ns' }, true);
    };
    const summary = data?.rows[0];
    const body = () => {
        if (error || result.error) return <Empty error>{error || result.error}</Empty>;
        if (!meta) return <Empty>Reading columns…</Empty>;
        if (tab === 'DDL')
            return ['VIEW', 'FIXED'].includes(t.kind) ? (
                <Empty>Open the schema panel for the view definition.</Empty>
            ) : (
                <>
                    <p>
                        Generated from the current columns. Review storage options, defaults, constraints and indexes before
                        using this template.
                    </p>
                    <pre>{ddl}</pre>
                    <button className="nw-btn" onClick={() => ClipboardCopy(ddl)}>
                        <LuCopy />
                        Copy DDL
                    </button>
                </>
            );
        if (!data) return <Empty>Loading {tab.toLowerCase()}…</Empty>;
        if (tab === 'Overview') {
            const seconds = summary?.[1] && summary[2] ? (Number(summary[2]) - Number(summary[1])) / 1e9 : 0;
            return (
                <div className="nw-summary">
                    {[
                        ['Rows', Number(summary?.[0] ?? 0).toLocaleString()],
                        ['First sample', displayTime(summary?.[1])],
                        ['Last sample', displayTime(summary?.[2])],
                        ['Mean rate', seconds > 0 ? ((Number(summary?.[0]) - 1) / seconds).toPrecision(3) + ' rows/s' : '—'],
                        [
                            'Table storage',
                            storage.data?.rows?.[0]?.[0] != null
                                ? Number(storage.data.rows[0][0]).toLocaleString() + ' bytes'
                                : 'Unavailable',
                        ],
                    ].map(([name, val]) => (
                        <div className="nw-card" key={name}>
                            <small>{name}</small>
                            <strong>{val}</strong>
                        </div>
                    ))}
                </div>
            );
        }
        if (tab === 'Columns')
            return (
                <>
                    {initialColumn && (
                        <p>
                            Matched column · <strong className="nw-good">{initialColumn}</strong>
                        </p>
                    )}
                    <DataGrid
                        columns={['Column', 'Type', 'Length', 'Role', 'Required']}
                        rows={columns.map((c) => [c.name, c.type, c.size, c.desc || '—', c.required ? 'Yes' : 'No'])}
                    />
                    <p>Statistics for the {data.rows.length} preview rows</p>
                    <Stats data={data} />
                </>
            );
        if (tab === 'Statistics')
            return (
                <>
                    <p>Based on the {data.rows.length} preview rows. Time intervals use the selected time column.</p>
                    <Stats data={data} />
                    {source.time && <Intervals data={data} time={source.time} />}
                </>
            );
        if (tab === 'Permissions')
            return (
                <>
                    <p>Owner · {t.owner} · Explicit grants visible to this account</p>
                    <DataGrid
                        columns={['User', 'Privileges']}
                        rows={rows.map((r) => [r[0], describeTablePrivilege(r[1]) || r[1]])}
                    />
                </>
            );
        if (tab === 'Tags')
            return (
                <>
                    <form
                        className="nw-line"
                        onSubmit={(e) => {
                            e.preventDefault();
                            find(new FormData(e.currentTarget).get('q') as string);
                        }}
                    >
                        <input name="q" placeholder="Find a tag" defaultValue={tagSearch} />
                        <button className="nw-btn">Search tags</button>
                        <small>Choose a tag to open its preview · up to 200 matches</small>
                    </form>
                    {rows.length ? (
                        <DataGrid
                            columns={data.columns}
                            rows={rows}
                            onRow={(r) => {
                                pick(String(r[0]));
                                choose('Preview');
                            }}
                        />
                    ) : (
                        <Empty>No tags found.</Empty>
                    )}
                </>
            );
        if (tab === 'Preview')
            return (
                <>
                    <div className="nw-between">
                        <div className="nw-line">
                            <input
                                type="search"
                                placeholder="Filter preview rows"
                                aria-label="Filter preview rows"
                                value={search}
                                onChange={(e) => set(e.target.value)}
                            />
                            <small>
                                {rows.length} of {data.rows.length} · {timestamp ? 'latest' : 'first'} 100 max
                            </small>
                        </div>
                        <button
                            className="nw-text"
                            onClick={() => downloadCsv({ columns: data.columns, rows }, t.name + '-preview')}
                        >
                            <LuDownload />
                            Preview CSV
                        </button>
                    </div>
                    {rows.length ? (
                        <DataGrid columns={data.columns} rows={rows} />
                    ) : (
                        <Empty>{search ? 'No rows match this filter.' : 'The query returned 0 rows.'}</Empty>
                    )}
                </>
            );
        if (tab === 'Indexes')
            return rows.length ? (
                <DataGrid
                    columns={data.columns}
                    rows={rows.map((r) => [r[0], CheckIndexFlag(Number(r[1]), t.type) || r[1], r[2]])}
                />
            ) : (
                <Empty>No indexes to display.</Empty>
            );
        return rows.length ? (
            <DataGrid columns={data.columns} rows={rows} />
        ) : (
            <Empty>No {tab.toLowerCase()} configured.</Empty>
        );
    };
    return (
        <>
            {tab !== 'Analyze' && (
                <div className="nw-line">
                    {tag && (
                        <button className="nw-btn" aria-pressed onClick={() => pick('')}>
                            {tag} ×
                        </button>
                    )}
                    <button
                        className="nw-btn primary"
                        disabled={!meta}
                        onClick={() => sql(preview, t.name + '.sql', { source, format: 'ns' })}
                    >
                        <LuSquareTerminal />
                        Open SQL
                    </button>
                    {source.time && source.value && (
                        <button className="nw-btn" onClick={chart}>
                            <LuChartSpline />
                            Last hour
                        </button>
                    )}
                    <Handoff source={source} />
                    {since && (
                        <button className="nw-btn" onClick={() => page('assets', { table: t.full, source })}>
                            Equipment
                        </button>
                    )}
                    {t.writable && isImportKind(t.kind) && (
                        <button className="nw-btn" onClick={() => page('import', { table: t.full, source })}>
                            <LuCloudUpload />
                            Import
                        </button>
                    )}
                    <button className="nw-btn" disabled={!meta} onClick={() => exportDialog(true)}>
                        <LuDownload />
                        Export
                    </button>
                    <button
                        className="nw-text"
                        onClick={() =>
                            open({
                                type: 'DBTable',
                                name: 'TABLE: ' + t.name,
                                code: { curUserNm: t.owner, tableInfo: t.row },
                            })
                        }
                    >
                        Schema &amp; metadata
                    </button>
                </div>
            )}
            <div className="nw-tabs">
                {tabs.map((k) => (
                    <button
                        key={k}
                        aria-pressed={tab === k}
                        onClick={() => {
                            if (k === 'Analyze') visit(true);
                            choose(k);
                            set('');
                        }}
                    >
                        {k}
                    </button>
                ))}
            </div>
            {tab !== 'Analyze' && <div className="nw-stack">{body()}</div>}
            {tab === 'Analyze' && !readable && <Empty error>SELECT access is required for analysis.</Empty>}
            {visited && readable && (
                <div hidden={tab !== 'Analyze'}>
                    {error ? (
                        <Empty error>{error}</Empty>
                    ) : meta ? (
                        <Analyze
                            key={tag}
                            table={t}
                            meta={meta}
                            columns={columns}
                            active={active && tab === 'Analyze'}
                            initialColumn={initialColumn}
                            saved={tag === (initialTag || '') ? saved : undefined}
                            asset={tag === (initialTag || '') ? asset : undefined}
                            initialTags={tag && tag === initialTag ? initialSignals || [tag] : tag ? [tag] : []}
                        />
                    ) : (
                        <Empty>Reading columns…</Empty>
                    )}
                </div>
            )}
            {exporting && (
                <Export table={t} columns={columns} close={() => exportDialog(false)} tag={tag} tagField={source.name} />
            )}
        </>
    );
}
function Intervals({ data, time }: { data: Grid; time: string }) {
    const idx = data.columns.indexOf(time);
    const list = data.rows
        .map((r) => Number(r[idx]) / 1e6)
        .filter((t) => Number.isFinite(t) && t > 0)
        .sort((a, b) => a - b);
    const diffs = list.slice(1).map((v, i) => v - list[i]);
    if (!diffs.length) return <Empty>Two measurements are needed for an interval.</Empty>;
    const median = diffs.slice().sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
    const gaps = diffs.flatMap((n, i) =>
        median > 0 && n > median * 2
            ? [[new Date(list[i]).toISOString(), new Date(list[i + 1]).toISOString(), n.toFixed(2)]]
            : [],
    );
    return (
        <>
            <p>
                Median interval {median.toFixed(2)} ms · {gaps.length} gaps longer than twice the median
            </p>
            {!!gaps.length && <DataGrid columns={['From', 'To', 'Gap (ms)']} rows={gaps} />}
        </>
    );
}
function Export({
    table,
    columns,
    close,
    tag,
    tagField,
}: {
    table: Table;
    columns: Column[];
    close: () => void;
    tag: string;
    tagField?: string;
}) {
    const [format, change] = useState('csv');
    const [fields, set] = useState(columns.map((c) => c.name));
    const [busy, wait] = useState(false);
    const [reason, fail] = useState('');
    const save = async () => {
        wait(true);
        fail('');
        try {
            const result: any = await request({
                method: 'POST',
                url: '/api/workspace/export',
                responseType: 'blob',
                data: { table: [table.db, table.owner, table.name], fields, format, tag, tagField },
            });
            if (!(result instanceof Blob)) {
                const detail = result?.data instanceof Blob ? JSON.parse(await result.data.text()).reason : result?.message;
                throw new Error(detail || 'Could not export this selection.');
            }
            const url = URL.createObjectURL(result);
            const a = document.createElement('a');
            a.href = url;
            a.download = table.name + '.' + format;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            Toast.success('Export ready.');
            close();
        } catch (e) {
            fail(String(e));
        } finally {
            wait(false);
        }
    };
    return (
        <Dialog
            title="Export table"
            onClose={() => {
                if (!busy) close();
            }}
        >
            <p>
                Read all rows from {table.full}
                {tag ? ' for ' + tag : ''}. Preview filters do not apply.
            </p>
            <select aria-label="Export format" value={format} onChange={(e) => change(e.target.value)}>
                <option value="csv">CSV</option>
                <option value="parquet">Parquet</option>
            </select>
            <div className="nw-line">
                {columns.map((c) => (
                    <label className="nw-check" key={c.name}>
                        <input
                            type="checkbox"
                            checked={fields.includes(c.name)}
                            onChange={(e) =>
                                set(e.target.checked ? [...fields, c.name] : fields.filter((f) => f !== c.name))
                            }
                        />
                        {c.name} · {c.type}
                    </label>
                ))}
            </div>
            {reason && <p className="nw-error">{reason}</p>}
            <button className="nw-btn primary" disabled={!fields.length || busy} onClick={save}>
                {busy ? 'Exporting…' : 'Download ' + format.toUpperCase()}
            </button>
        </Dialog>
    );
}
