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
import { columnDefinition } from './columnDefinition';
import { ImportFields, TimeOptions } from './ImportFields';
import {
    fieldUnit,
    importKinds,
    isImportKind,
    mappedColumns,
    mappingProblem,
    schemaColumns,
    toggleAutoId,
    updateMapping,
} from './importSchema';
import { TablePicker } from './TablePicker';
import { DataGrid, Empty, PageTitle, Dialog } from './ui';
import {
    batchBody,
    createSQL,
    FILE_LIMIT,
    mappings,
    parseFile,
    suggestedMode,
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
    const [name, rename] = useState(() => {
        const stem = fileName
            .replace(/\.[^.]+$/, '')
            .toUpperCase()
            .replace(/[^A-Z0-9_]/g, '_')
            .replace(/^_+|_+$/g, '');
        return (!stem ? 'IMPORT_DATA' : /^\d/.test(stem) ? 'IMPORT_' + stem : stem).slice(0, 40);
    });
    const steps = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const page = steps.current?.closest('.nw-page');
        if (page) page.scrollTop = 0;
    }, [section]);
    const [map, configure] = useState<Mapping[]>(() => mappings(data, initial, []));
    const [zone, setZone] = useState<'local' | 'utc'>('local');
    const [unit, setUnit] = useState<Unit>(() => fieldUnit(data, map.find((m) => m.type === 'DATETIME')?.index ?? -1));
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
    const eligible = catalog.tables.filter((t) => t.writable && isImportKind(t.kind));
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
        setUnit(fieldUnit(data, fields.find((m) => m.type === 'DATETIME')?.index ?? -1));
    }, [mode, meta.data, data]);
    const visible = mappedColumns(map);
    const resetMap = (next: Mode) => {
        const result = mappings(data, next, next === 'existing' ? parseColumns(meta.data) : []);
        configure(result);
        setUnit(fieldUnit(data, result.find((m) => m.type === 'DATETIME')?.index ?? -1));
    };
    const destination =
        mode === 'existing' && table
            ? [table.db, table.owner, table.name]
            : [getCurrentDatabaseName(), String(getUserName()).toUpperCase(), name];
    const target = destination.join('.');
    const kind = mode === 'existing' ? table?.kind : mode;
    const schema = schemaColumns(map);
    const keys = schema.filter((m) => m.role === 'key' || m.role === 'auto');
    const volatile = kind === 'VOLATILE';
    const problem =
        mode === 'existing' && !table
            ? 'Choose a writable table to append to.'
            : mode !== 'existing' && !/^[A-Z][A-Z0-9_]{0,39}$/.test(name)
              ? 'Use a table name starting with a letter, up to 40 characters.'
              : mode !== 'existing' && catalog.tables.some((t) => t.full === target)
                ? 'This table exists. Choose another name or append to it.'
                : mode === 'existing' && !meta.data
                  ? 'Reading the destination schema…'
                  : mappingProblem(mode, map);
    const ddl = problem ? '' : createSQL(target, mode, map);
    const checked = useMemo(
        () => (section === 'review' ? validateInput(data, map, unit, zone) : []),
        [data, map, unit, zone, section],
    );
    const good = checked.filter((r) => !r.error),
        bad = checked.filter((r) => r.error);
    const update = (i: number, patch: Partial<Mapping>) => {
        const before = visible.find((m) => m.type === 'DATETIME');
        const next = updateMapping(data, mode, map, i, patch);
        configure(next);
        const after = mappedColumns(next).find((m) => m.type === 'DATETIME');
        if (after && before?.index !== after.index) setUnit(fieldUnit(data, after.index));
    };
    const blocked = catalog.error || meta.error || problem || (catalog.busy ? 'Checking destination…' : '');
    const review = section === 'review';
    const reason = blocked || (review && !good.length ? 'No valid rows. Correct the errors in the file or mapping.' : '');
    const load = () => {
        if (reason || running.current) return;
        if (!review) stage('review');
        ask(true);
    };
    const backToMap = () => {
        ask(false);
        stage('map');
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
            <div className="nw-steps" ref={steps}>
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
                    <div className="nw-line ni-actions ni-preview">
                        <button className="nw-btn primary" onClick={backToMap}>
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
                                    resetMap(next);
                                }}
                            >
                                {importKinds.map((kind) => (
                                    <option key={kind} value={kind}>
                                        New {kind} table
                                    </option>
                                ))}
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
                                    <TimeOptions />
                                </select>
                            </label>
                        )}
                        {visible.some((m) => m.type === 'DATETIME' && (m.unit || unit) === 'iso') && (
                            <label>
                                Dates without offset
                                <select value={zone} onChange={(e) => setZone(e.target.value as 'local' | 'utc')}>
                                    <option value="local">{Intl.DateTimeFormat().resolvedOptions().timeZone}</option>
                                    <option value="utc">UTC</option>
                                </select>
                            </label>
                        )}
                    </div>
                    {volatile && (
                        <p className="nw-warn" role="status">
                            VOLATILE holds rows in memory. Restarting the server clears these rows and keeps the table
                            definition.
                        </p>
                    )}
                    <ImportFields
                        mode={mode}
                        fields={map}
                        data={data}
                        update={update}
                        reset={() => resetMap(mode)}
                        toggleAuto={(enabled) => configure(toggleAutoId(map, enabled))}
                    />
                    {ddl && !problem && (
                        <details>
                            <summary>Preview CREATE TABLE · {schema.length} columns</summary>
                            <pre data-testid="import-ddl">{ddl}</pre>
                        </details>
                    )}
                </>
            )}
            {section === 'review' && (
                <>
                    <div className="nw-between">
                        <h2>{target}</h2>
                        <strong>
                            {good.length} valid · {bad.length} invalid · {visible.length} columns
                        </strong>
                    </div>
                    {ddl && <pre>{ddl}</pre>}
                    {good.length > 0 && (
                        <DataGrid
                            columns={visible.map(
                                (m) => m.name + ' · ' + columnDefinition(m) + (m.type === 'DATETIME' ? ' (ns)' : ''),
                            )}
                            rows={good.slice(0, 10).map((r) => r.values.map((v) => (typeof v === 'bigint' ? String(v) : v)))}
                        />
                    )}
                    {bad.length > 0 && failureList(bad)}
                    <p>
                        The preview checks field types and required values. The server validates permissions and table rules
                        during import.
                    </p>
                </>
            )}
            {(section === 'map' || review) && (
                <div className="ni-actions" data-testid="import-actions">
                    {status ? (
                        <>
                            <strong role="status">{status}</strong>
                            <button
                                className="nw-btn danger"
                                onClick={() => {
                                    cancel.current = true;
                                    progress('Stopping after this batch…');
                                }}
                            >
                                Stop after batch
                            </button>
                        </>
                    ) : (
                        <>
                            <div className="ni-summary" aria-live="polite">
                                {reason ? (
                                    <span className="nw-warn">{reason}</span>
                                ) : (
                                    <>
                                        <strong>
                                            {mode === 'existing' ? 'Append to' : 'Create'} {kind} · {destination[2]}
                                        </strong>
                                        <small>
                                            {review
                                                ? good.length.toLocaleString() +
                                                  ' valid · ' +
                                                  bad.length.toLocaleString() +
                                                  ' invalid'
                                                : data.rows.length.toLocaleString() +
                                                  ' rows · ' +
                                                  visible.length +
                                                  ' mapped columns'}
                                            {keys.some((k) => k.role === 'auto') ? ' · Auto ID' : ''}
                                        </small>
                                    </>
                                )}
                            </div>
                            <div className="ni-buttons">
                                <button className="nw-text" onClick={review ? backToMap : back}>
                                    {review ? 'Back to mapping' : 'Back'}
                                </button>
                                {!review && (
                                    <button
                                        className="nw-btn"
                                        disabled={!!blocked}
                                        onClick={() => {
                                            ask(false);
                                            stage('review');
                                        }}
                                    >
                                        Validate rows
                                    </button>
                                )}
                                <button
                                    className="nw-btn primary"
                                    data-testid="import-load"
                                    disabled={!!reason}
                                    onClick={load}
                                >
                                    <LuCloudUpload />
                                    Load data
                                </button>
                            </div>
                        </>
                    )}
                </div>
            )}
            {review && confirm && good.length > 0 && (
                <Dialog title="Confirm data load" onClose={() => ask(false)}>
                    <div className="ni-destination">
                        <small>
                            {ddl ? 'Create' : 'Append to'} {kind} table
                        </small>
                        <strong>{target}</strong>
                        {keys.length > 0 && (
                            <small>
                                Primary key · {keys.map((k) => k.name).join(', ')}
                                {keys.some((k) => k.role === 'auto') ? ' (auto-increment)' : ''}
                            </small>
                        )}
                    </div>
                    <p>
                        {good.length.toLocaleString()} of {data.rows.length.toLocaleString()} rows passed validation.{' '}
                        {visible.length} mapped columns.
                    </p>
                    {bad.length > 0 && (
                        <p className="nw-warn">
                            {bad.length.toLocaleString()} invalid rows will be skipped. Cancel to inspect the errors before
                            loading.
                        </p>
                    )}
                    {volatile && <p className="nw-warn">VOLATILE rows are cleared when the server restarts.</p>}
                    <small>
                        Rows are inserted in batches. Existing rows are never replaced. Stopping the load keeps any rows
                        already written.
                    </small>
                    <div className="nw-between ni-confirm">
                        <button className="nw-btn" onClick={() => ask(false)}>
                            Cancel
                        </button>
                        <button data-testid="confirm-load" className="nw-btn primary" disabled={!!reason} onClick={submit}>
                            <LuCloudUpload />
                            Load {good.length.toLocaleString()} {good.length === 1 ? 'row' : 'rows'}
                        </button>
                    </div>
                </Dialog>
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
