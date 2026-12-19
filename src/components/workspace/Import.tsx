import { useEffect, useMemo, useRef, useState } from 'react';
import { LuChartSpline, LuCheck, LuCloudUpload, LuDownload, LuFile, LuFileInput, LuPlay, LuX } from 'react-icons/lu';
import Papa from 'papaparse';
import { extractionExtension, getId, getUserName } from '@/utils';
import { getCurrentDatabaseName } from '@/utils/currentDatabaseState';
import { sqlIdentifier } from '@/utils/queryText';
import request from '@/api/core';
import { Toast } from '@/design-system/components';
import { IMPORT_FILE_ACCEPT, parseOpenedFile } from '../newBoard/openFileContent';
import ResultChart from '../chart';
import type { Grid } from '../sql/results';
import { downloadCsv } from '../sql/downloadCsv';
import { useWorkspace, type WorkspacePage } from './workspace';
import { workspaceApi } from './api';
import { columnSql, parseColumns, readableGrid, useGrid, useTables } from './catalog';
import { TablePicker } from './TablePicker';
import { DataGrid, Empty, PageTitle, Dialog } from './ui';
import {
    batchBody,
    createSQL,
    FILE_LIMIT,
    mappings,
    parseFile,
    suggestedMode,
    suggestedUnit,
    validateInput,
    type Mapping,
    type Mode,
    type Records,
    type Unit,
    type Validated,
} from './importData';

export function Import({ info, active }: { info: WorkspacePage; active: boolean }) {
    const [file, choose] = useState<File | undefined>(info.file);
    const [text, load] = useState<string>();
    const [reason, setError] = useState('');
    const [drag, setDrag] = useState(false);
    const [busy, setBusy] = useState(false);
    const [header, check] = useState(true);
    const [delimiter, split] = useState('');
    const { open } = useWorkspace();
    useEffect(() => {
        let disposed = false;
        setError('');
        load(undefined);
        check(true);
        split('');
        if (file) {
            if (file.size > FILE_LIMIT) {
                setError('Choose a file no larger than 8 MiB.');
                return;
            }
            file.text()
                .then((raw) => {
                    if (!disposed) load(raw);
                })
                .catch(() => {
                    if (!disposed) setError('Could not read the file.');
                });
        }
        return () => {
            disposed = true;
        };
    }, [file]);
    const records = useMemo(() => {
        if (!file || text === undefined) return {};
        try {
            return { data: parseFile(text, file.name, header, delimiter) };
        } catch (e) {
            return { error: String(e) };
        }
    }, [file, text, header, delimiter]);
    const raw = () => {
        if (text === undefined || !file) return;
        const id = getId(),
            ext = extractionExtension(file.name);
        const parsed = parseOpenedFile(['jsonl', 'ndjson', 'tsv'].includes(ext) ? 'txt' : ext, text, file.name, id);
        if (!parsed.ok) {
            Toast.error(parsed.error);
            return;
        }
        const fields = parsed.mode === 'replace' ? parsed.board : parsed.fields;
        open({ ...fields, id, type: fields.type, name: file.name, path: '' });
    };
    return (
        <>
            <PageTitle
                title="Import data"
                group="Collect"
                description="Open a file, query it in place or load validated rows into a table."
                actions={
                    file ? (
                        <button className="nw-btn" disabled={busy} onClick={() => choose(undefined)}>
                            <LuX />
                            Choose another file
                        </button>
                    ) : undefined
                }
            />
            {!file ? (
                <label
                    className={'nw-upload' + (drag ? ' is-drag' : '')}
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDrag(true);
                    }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={(e) => {
                        e.preventDefault();
                        setDrag(false);
                        choose(e.dataTransfer.files[0]);
                    }}
                >
                    <LuCloudUpload />
                    <h2>Drop a data file here</h2>
                    <p>CSV, TSV, JSON or JSON Lines · 8 MiB · 50,000 rows maximum</p>
                    <span className="nw-btn primary">
                        <LuFileInput />
                        Choose file
                    </span>
                    <input
                        data-testid="import-file"
                        type="file"
                        accept={IMPORT_FILE_ACCEPT}
                        onChange={(e) => choose(e.target.files?.[0])}
                    />
                </label>
            ) : (
                <div className="nw-stack">
                    <div className="nw-between nw-card">
                        <div className="nw-line">
                            <LuFile />
                            <strong>{file.name}</strong>
                            <small>{(file.size / 1024).toFixed(1)} KiB</small>
                            {records.data && (
                                <small>
                                    {records.data.rows.length.toLocaleString()} rows · {records.data.fields.length} columns
                                </small>
                            )}
                        </div>
                        <div className="nw-line">
                            {!/\.(json|jsonl|ndjson)$/i.test(file.name) && (
                                <>
                                    <label className="nw-check">
                                        <input
                                            type="checkbox"
                                            disabled={busy}
                                            checked={header}
                                            onChange={(e) => check(e.target.checked)}
                                        />
                                        Header row
                                    </label>
                                    <select
                                        disabled={busy}
                                        aria-label="Delimiter"
                                        value={delimiter}
                                        onChange={(e) => split(e.target.value)}
                                    >
                                        <option value="">Auto delimiter</option>
                                        <option value=",">Comma</option>
                                        <option value=";">Semicolon</option>
                                        <option value={'\t'}>Tab</option>
                                        <option value="|">Pipe</option>
                                    </select>
                                </>
                            )}
                            <button disabled={text === undefined} className="nw-btn" onClick={raw}>
                                Open original
                            </button>
                        </div>
                    </div>
                    {(reason || records.error) && <Empty error>{reason || records.error}</Empty>}
                    {records.data && (
                        <Wizard
                            key={file.name + header + delimiter}
                            data={records.data}
                            fileName={file.name}
                            info={info}
                            active={active}
                            setBusy={setBusy}
                        />
                    )}
                </div>
            )}
        </>
    );
}

function Wizard({
    data,
    fileName,
    info,
    active,
    setBusy,
}: {
    data: Records;
    fileName: string;
    info: WorkspacePage;
    active: boolean;
    setBusy: (busy: boolean) => void;
}) {
    const { page } = useWorkspace();
    const initial = info.table ? 'existing' : suggestedMode(data);
    const [section, stage] = useState<'preview' | 'query' | 'map' | 'review' | 'done'>('preview');
    const [mode, change] = useState<Mode>(initial);
    const [name, rename] = useState(
        fileName
            .replace(/\.[^.]+$/, '')
            .toUpperCase()
            .replace(/[^A-Z0-9_]/g, '_')
            .slice(0, 40),
    );
    const [map, configure] = useState<Mapping[]>(() => mappings(data, initial, []));
    const [zone, setZone] = useState<'local' | 'utc'>('local');
    const [unit, setUnit] = useState<Unit>(() =>
        suggestedUnit(data.rows[0]?.[map.find((m) => m.type === 'DATETIME')?.index ?? -1]),
    );
    const [status, progress] = useState('');
    const [confirm, ask] = useState(false);
    const [report, finish] = useState<{
        ok: number;
        failed: Validated[];
        remaining: number;
        target: string;
        message: string;
    }>();
    const cancel = useRef(false),
        running = useRef(false),
        disposed = useRef(false);
    const catalog = useTables(active && section !== 'done', 0, info.table);
    const eligible = catalog.tables.filter((t) => t.writable && ['LOG', 'TAG'].includes(t.kind));
    const table = eligible.find((t) => t.full === catalog.key);
    const meta = useGrid(table && mode === 'existing' ? columnSql(table) : undefined);
    useEffect(() => {
        disposed.current = false;
        return () => {
            disposed.current = true;
            cancel.current = true;
        };
    }, []);
    useEffect(() => {
        if (mode !== 'existing') return;
        const fields = mappings(data, mode, parseColumns(meta.data));
        configure(fields);
        setUnit(suggestedUnit(data.rows[0]?.[fields.find((m) => m.type === 'DATETIME')?.index ?? -1]));
    }, [mode, meta.data, data]);
    const visible = map.filter((m) => m.index >= 0);
    const destination =
        mode === 'existing' && table
            ? [table.db, table.owner, table.name]
            : [getCurrentDatabaseName(), String(getUserName()).toUpperCase(), name];
    const target = destination.join('.');
    const ddl = createSQL(target, mode, map);
    const problem =
        mode === 'existing' && !table
            ? 'Choose a writable LOG or TAG table.'
            : mode !== 'existing' && !/^[A-Z][A-Z0-9_]{0,39}$/.test(name)
              ? 'Use a table name starting with a letter, up to 40 characters.'
              : mode !== 'existing' && catalog.tables.some((t) => t.full === target)
                ? 'This table exists. Choose another name or append to it.'
                : !visible.length
                  ? 'Map at least one column.'
                  : map.some((m) => m.required && m.index < 0)
                    ? 'Map all required columns.'
                    : new Set(visible.map((m) => m.name.toUpperCase())).size !== visible.length
                      ? 'Duplicate target names. Rename the columns.'
                      : mode !== 'existing' && visible.some((m) => !/^[A-Z_][A-Z0-9_]{0,39}$/.test(m.name))
                        ? 'Use letters, numbers or underscores for column names (up to 40).'
                        : '';
    const checked = useMemo(
        () => (section === 'review' ? validateInput(data, map, unit, zone) : []),
        [data, map, unit, zone, section],
    );
    const good = checked.filter((r) => !r.error),
        bad = checked.filter((r) => r.error);
    const update = (i: number, patch: Partial<Mapping>) => {
        const next = map.map((m, j) => (j === i ? { ...m, ...patch } : m));
        configure(next);
        if (next[i].type === 'DATETIME') setUnit(suggestedUnit(data.rows[0][next[i].index]));
    };
    const submit = async () => {
        if (running.current || problem || !good.length || report || catalog.busy || catalog.error || meta.error) return;
        ask(false);
        setBusy(true);
        running.current = true;
        cancel.current = false;
        const failed = bad.slice();
        let ok = 0,
            processed = 0,
            created = false,
            message = '';
        progress('Preparing ' + target);
        try {
            if (ddl) {
                const response: any = await request({ method: 'POST', url: '/api/query', data: { q: ddl } });
                if (!response?.success)
                    throw new Error(
                        response?.data?.reason || response?.reason || 'Creation could not be confirmed. Check the catalog.',
                    );
                created = true;
            }
            for (let offset = 0; offset < good.length && !cancel.current; offset += 100) {
                const group = good.slice(offset, offset + 100);
                progress(`Writing rows · ${processed} / ${good.length}`);
                const result = await workspaceApi<{ errors: string[] }>(
                    'import',
                    'POST',
                    batchBody(
                        destination,
                        visible.map((m) => m.name),
                        group,
                    ),
                );
                if (!Array.isArray(result.errors) || result.errors.length !== group.length)
                    throw new Error('Incomplete batch response.');
                result.errors.forEach((reason, i) => {
                    if (reason) failed.push({ ...group[i], error: reason });
                    else ok++;
                });
                processed += group.length;
            }
            if (cancel.current) message = 'Stopped after the current batch.';
        } catch (e) {
            message = String(e) + ' Check the table before retrying. Unconfirmed rows may have been written.';
        } finally {
            if (!disposed.current) {
                setBusy(false);
                running.current = false;
                progress('');
                finish({
                    ok,
                    failed,
                    remaining: good.length - processed,
                    target,
                    message: (created ? 'Table created. ' : '') + message,
                });
                stage('done');
            }
        }
    };
    const back = () => stage('preview');
    const failureList = (list: Validated[]) => (
        <div className="nw-stack">
            <div className="nw-between">
                <h2>Rows with errors · {list.length}</h2>
                <button
                    className="nw-btn"
                    onClick={() =>
                        downloadCsv(
                            {
                                columns: ['Record', 'Reason', ...data.fields],
                                rows: list.map((r) => [r.number, r.error, ...r.source]),
                            },
                            'failed-rows',
                        )
                    }
                >
                    <LuDownload />
                    Download failures
                </button>
            </div>
            <DataGrid
                columns={['Record', 'Reason', ...data.fields]}
                rows={list.slice(0, 50).map((r) => [r.number, r.error, ...r.source])}
            />
        </div>
    );
    return (
        <>
            <div className="nw-steps">
                {['Preview', 'Map fields', 'Review', 'Report'].map((title, i) => (
                    <span
                        key={title}
                        aria-current={['preview', 'map', 'review', 'done'][i] === section ? 'step' : undefined}
                    >
                        <b>{i + 1}</b>
                        {title}
                    </span>
                ))}
            </div>
            {section === 'preview' && (
                <>
                    <div className="nw-between">
                        <h2>First 20 records</h2>
                        <small>Only read by this browser so far</small>
                    </div>
                    <DataGrid columns={data.fields} rows={data.rows.slice(0, 20)} />
                    <div className="nw-line">
                        <button className="nw-btn primary" onClick={() => stage('map')}>
                            Map and import
                        </button>
                        <button className="nw-btn" onClick={() => stage('query')}>
                            <LuChartSpline />
                            Query file
                        </button>
                    </div>
                </>
            )}
            {section === 'query' && <QueryFile data={data} back={back} />}
            {section === 'map' && (
                <>
                    <div className="nw-fields">
                        <label>
                            Destination
                            <select
                                value={mode}
                                onChange={(e) => {
                                    const next = e.target.value as Mode;
                                    change(next);
                                    const result = mappings(data, next, []);
                                    configure(result);
                                    setUnit(
                                        suggestedUnit(data.rows[0][result.find((m) => m.type === 'DATETIME')?.index ?? -1]),
                                    );
                                }}
                            >
                                <option value="TAG">New TAG table</option>
                                <option value="LOG">New LOG table</option>
                                <option value="existing">Append to a table</option>
                            </select>
                        </label>
                        <label>
                            Target table
                            {mode === 'existing' ? (
                                <TablePicker
                                    label="Target table"
                                    items={eligible}
                                    value={catalog.key}
                                    onChange={catalog.select}
                                />
                            ) : (
                                <input
                                    aria-label="Target table"
                                    value={name}
                                    onChange={(e) => rename(e.target.value.toUpperCase())}
                                />
                            )}
                        </label>
                        {visible.some((m) => m.type === 'DATETIME') && (
                            <label>
                                Time format
                                <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
                                    <option value="iso">Calendar / ISO 8601</option>
                                    {['s', 'ms', 'us', 'ns'].map((u) => (
                                        <option value={u} key={u}>
                                            Epoch ({u})
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}
                        {unit === 'iso' && visible.some((m) => m.type === 'DATETIME') && (
                            <label>
                                Dates without offset
                                <select value={zone} onChange={(e) => setZone(e.target.value as 'local' | 'utc')}>
                                    <option value="local">{Intl.DateTimeFormat().resolvedOptions().timeZone}</option>
                                    <option value="utc">UTC</option>
                                </select>
                            </label>
                        )}
                    </div>
                    <div className="nw-grid">
                        <table>
                            <thead>
                                <tr>
                                    <th>Source</th>
                                    <th>Sample value</th>
                                    <th>Destination</th>
                                    <th>Type</th>
                                </tr>
                            </thead>
                            <tbody>
                                {map.map((m, i) => (
                                    <tr key={i}>
                                        <td>
                                            <select
                                                aria-label={'Map ' + m.name}
                                                value={m.index}
                                                onChange={(e) => update(i, { index: +e.target.value })}
                                            >
                                                <option value="-1">Skip</option>
                                                {data.fields.map((f, n) => (
                                                    <option key={n} value={n}>
                                                        {f}
                                                    </option>
                                                ))}
                                            </select>
                                        </td>
                                        <td>{data.rows[0][m.index]?.slice(0, 50) || '—'}</td>
                                        <td>
                                            {mode === 'LOG' ? (
                                                <input
                                                    aria-label={'New column ' + (i + 1)}
                                                    value={m.name}
                                                    onChange={(e) => update(i, { name: e.target.value.toUpperCase() })}
                                                />
                                            ) : (
                                                m.name + (m.required ? ' *' : '')
                                            )}
                                        </td>
                                        <td>
                                            {mode === 'LOG' ? (
                                                <select
                                                    aria-label={'Type of ' + m.name}
                                                    value={m.type}
                                                    onChange={(e) => update(i, { type: e.target.value })}
                                                >
                                                    {['VARCHAR', 'DATETIME', 'DOUBLE', 'LONG', 'INTEGER'].map((k) => (
                                                        <option key={k}>{k}</option>
                                                    ))}
                                                </select>
                                            ) : (
                                                m.type
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {data.fields.some((_, i) => !visible.some((m) => m.index === i)) && (
                        <p className="nw-warn">
                            Excluded fields · {data.fields.filter((_, i) => !visible.some((m) => m.index === i)).join(', ')}
                        </p>
                    )}
                    {(problem || meta.error || catalog.error) && (
                        <p className="nw-warn">{catalog.error || meta.error || problem}</p>
                    )}
                    <div className="nw-line">
                        <button className="nw-btn" onClick={back}>
                            Back
                        </button>
                        <button
                            className="nw-btn primary"
                            disabled={!!problem || !!catalog.error || catalog.busy || !!meta.error}
                            onClick={() => stage('review')}
                        >
                            Validate rows
                        </button>
                    </div>
                </>
            )}
            {section === 'review' && (
                <>
                    <div className="nw-between">
                        <h2>{target}</h2>
                        <strong>
                            {good.length} valid · {bad.length} invalid
                        </strong>
                    </div>
                    {ddl && <pre>{ddl}</pre>}
                    {good.length > 0 && (
                        <DataGrid
                            columns={visible.map((m) => m.name + (m.type === 'DATETIME' ? ' · ns' : ''))}
                            rows={good.slice(0, 10).map((r) => r.values.map((v) => (typeof v === 'bigint' ? String(v) : v)))}
                        />
                    )}
                    {bad.length > 0 && failureList(bad)}
                    <p>
                        The preview checks field types and required values. The server validates permissions and table rules
                        during import.
                    </p>
                    {status ? (
                        <div className="nw-line">
                            <strong>{status}</strong>
                            <button
                                className="nw-btn danger"
                                onClick={() => {
                                    cancel.current = true;
                                    progress('Stopping after this batch…');
                                }}
                            >
                                Stop after batch
                            </button>
                        </div>
                    ) : (
                        <div className="nw-line">
                            <button className="nw-btn" onClick={() => stage('map')}>
                                Back to mapping
                            </button>
                            <button
                                disabled={!!problem || !good.length || catalog.busy || !!catalog.error || !!meta.error}
                                className="nw-btn primary"
                                onClick={() => ask(true)}
                            >
                                Review import
                            </button>
                        </div>
                    )}
                    {confirm && (
                        <Dialog title="Confirm import" onClose={() => ask(false)}>
                            <p>
                                {ddl ? 'Create' : 'Append to'} {target}. Insert {good.length} records and skip {bad.length}{' '}
                                invalid records. Written rows cannot be rolled back.
                            </p>
                            <div className="nw-line">
                                <button className="nw-btn" onClick={() => ask(false)}>
                                    Cancel
                                </button>
                                <button
                                    className="nw-btn primary"
                                    disabled={!!problem || catalog.busy || !!catalog.error || !!meta.error}
                                    onClick={submit}
                                >
                                    Import {good.length} records
                                </button>
                            </div>
                        </Dialog>
                    )}
                </>
            )}
            {section === 'done' && report && (
                <>
                    <h2>
                        <LuCheck />
                        Import report · {report.target}
                    </h2>
                    <div className="nw-summary">
                        {[
                            ['Inserted', report.ok],
                            ['Failed or skipped', report.failed.length],
                            ['Not confirmed', report.remaining],
                        ].map(([k, n]) => (
                            <div key={k} className="nw-card">
                                <small>{k}</small>
                                <h1>{n}</h1>
                            </div>
                        ))}
                    </div>
                    {report.message && <p className={report.remaining ? 'nw-warn' : ''}>{report.message}</p>}
                    {report.failed.length > 0 && failureList(report.failed)}
                    <div className="nw-line">
                        <button className="nw-btn primary" onClick={() => page('catalog', { table: report.target })}>
                            Verify in Data explorer
                        </button>
                    </div>
                </>
            )}
        </>
    );
}

function QueryFile({ data, back }: { data: Records; back: () => void }) {
    const [grid, set] = useState<Grid>();
    const [chart, plot] = useState(false);
    const [columns, pick] = useState(data.fields);
    const [error, fail] = useState('');
    const [busy, wait] = useState(false);
    const [point, focus] = useState(0);
    const run = async () => {
        wait(true);
        fail('');
        set(undefined);
        try {
            const csv = Papa.unparse({ fields: data.fields, data: data.rows });
            const res = await workspaceApi<Grid>('preview', 'POST', {
                csv,
                fields: columns.length === data.fields.length ? [] : columns,
            });
            set(readableGrid(res));
            focus(0);
        } catch (e) {
            fail(String(e));
        } finally {
            wait(false);
        }
    };
    return (
        <>
            <h2>Direct file query</h2>
            <p>
                Send a temporary CSV projection to Neo. The server removes the file after the READ query. No table is
                created.
            </p>
            <div className="nw-line">
                {data.fields.map((c) => (
                    <label className="nw-check" key={c}>
                        <input
                            type="checkbox"
                            checked={columns.includes(c)}
                            disabled={busy}
                            onChange={(e) => {
                                set(undefined);
                                pick(
                                    e.target.checked
                                        ? data.fields.filter((k) => k === c || columns.includes(k))
                                        : columns.filter((k) => k !== c),
                                );
                            }}
                        />
                        {c}
                    </label>
                ))}
            </div>
            <pre>
                SELECT {columns.map(sqlIdentifier).join(', ')} FROM READ(&apos;preview.csv&apos;, &apos;header=true&apos;)
                LIMIT 200
            </pre>
            <div className="nw-line">
                <button className="nw-btn" onClick={back}>
                    Back
                </button>
                <button className="nw-btn primary" disabled={!columns.length || busy} onClick={run}>
                    <LuPlay />
                    {busy ? 'Reading…' : 'Run file query'}
                </button>
                {grid && (
                    <button className="nw-btn" onClick={() => plot(!chart)}>
                        {chart ? 'Table' : 'Chart'}
                    </button>
                )}
            </div>
            {grid &&
                (chart ? (
                    <div className="nw-card nw-file-chart">
                        <ResultChart grid={grid} selected={point} onSelect={focus} />
                    </div>
                ) : (
                    <DataGrid columns={grid.columns} rows={grid.rows} />
                ))}
            {error && <Empty error>{error}</Empty>}
        </>
    );
}
