import { useEffect, useMemo, useState } from 'react';
import { useRecoilState } from 'recoil';
import {
    LuClipboard,
    LuFilePenLine,
    LuHistory,
    LuSquare,
    LuTrash2,
    LuRefreshCw,
    LuSearch,
    LuArrowUpRight,
    LuTimer,
    LuWorkflow,
} from 'react-icons/lu';
import moment from 'moment';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { getUserName } from '@/utils';
import { queryLog, stopQuery } from './queryLog';
import { labelElapsed, rowCount } from './results';
import { PageTitle, Empty } from '../workspace/ui';
import { useWorkspace } from '../workspace/workspace';
import { workspaceApi } from '../workspace/api';
import { type Archive, type RecordedRun, historyEntries, executionKey, historyMatch, milestones } from './historyModel';
import { Profile } from './ResultPane';
import './history.scss';

const serverTime = (ms: number) => ms.toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' ms';

function RecordedPlan({ record, active }: { record: RecordedRun; active: boolean }) {
    const [lines, set] = useState<string[]>([]);
    const [error, fail] = useState('');
    useEffect(() => {
        if (!active) return;
        const ctl = new AbortController();
        workspaceApi<{ plan: string }>('history/' + record.id, 'GET', undefined, ctl.signal)
            .then((data) => {
                if (!ctl.signal.aborted) {
                    set(data.plan.split('\n'));
                    fail('');
                }
            })
            .catch((e) => {
                if (!ctl.signal.aborted) fail(e.message);
            });
        return () => ctl.abort();
    }, [active, record.id]);
    if (error) return <Empty error>{error}</Empty>;
    if (!lines.length) return <Empty>Loading recorded plan…</Empty>;
    return (
        <div className="nw-results nh-plan" data-testid="recorded-plan">
            <Profile
                run={{
                    at: record.at,
                    elapsed: record.elapsedMs + 'ms',
                    data: { columns: ['PLAN'], types: ['string'], rows: lines.map((v) => [v]) },
                }}
            />
        </div>
    );
}

function Timings({ record }: { record: RecordedRun }) {
    return (
        <section className="nh-timings" data-testid="recorded-performance">
            <div className="nw-between">
                <h2>
                    <LuTimer /> Execution timeline
                </h2>
                <small>{record.bytes.toLocaleString()} response bytes</small>
            </div>
            {milestones(record).map(({ label, ms }) => (
                <div className="nh-milestone" key={label}>
                    <span>{label}</span>
                    <div>
                        <i style={{ width: Math.min(100, (100 * ms) / Math.max(0.001, record.elapsedMs)) + '%' }} />
                    </div>
                    <strong>{serverTime(ms)}</strong>
                </div>
            ))}
            <small>Elapsed time from the server request. These measurements overlap.</small>
        </section>
    );
}

export function History({ target, active = true, execution }: { target?: string; active?: boolean; execution?: string }) {
    const [log, setLog] = useRecoilState(queryLog);
    const [text, search] = useState('');
    const [status, filter] = useState('');
    const [board, choose] = useState(target || '');
    const [span, period] = useState('');
    const [day, selectDay] = useState(() => moment().format('YYYY-MM-DD'));
    const [id, select] = useState(execution || '');
    const { sql } = useWorkspace();
    const [archive, receive] = useState<Archive>();
    const [revision, reload] = useState(0);
    const [error, fail] = useState('');
    const [busy, wait] = useState(false);
    const [show, more] = useState(60);
    const [clearing, clear] = useState(false);
    useEffect(() => {
        if (!active || clearing) return;
        const ctl = new AbortController();
        wait(true);
        workspaceApi<Archive>('history', 'GET', undefined, ctl.signal)
            .then((data) => {
                if (!ctl.signal.aborted) {
                    receive(data);
                    fail('');
                }
            })
            .catch((e) => {
                if (!ctl.signal.aborted) fail(e.message);
            })
            .finally(() => {
                if (!ctl.signal.aborted) wait(false);
            });
        return () => ctl.abort();
    }, [active, revision, log, clearing]);
    const all = useMemo(() => historyEntries(log, archive?.runs || []), [log, archive]);
    const files = new Map(all.map((r) => [r.boardId, r.file]));
    const now = Date.now();
    const list = all.filter(
        (r) =>
            (!status || r.status === status) &&
            (!board || r.boardId === board) &&
            (!span || (span === 'day' ? moment(r.at).format('YYYY-MM-DD') === day : r.at >= now - Number(span))) &&
            historyMatch(r, text),
    );
    const missingTarget = !!execution && id === execution && !all.some((r) => executionKey(r) === execution);
    const run = list.find((r) => executionKey(r) === id || r.id === id) || (missingTarget ? undefined : list[0]);
    const archived = run?.record;
    const related = run?.executionId
        ? all.filter(
              (r) => r.executionId && (r.record?.parentId === run.executionId || r.executionId === archived?.parentId),
          )
        : [];
    const reset = () => {
        search('');
        filter('');
        choose('');
        period('');
        more(60);
    };
    const jump = (key: string) => {
        reset();
        select(key);
        more(Math.max(60, all.findIndex((r) => executionKey(r) === key) + 1));
    };
    const wipe = async () => {
        if (
            !window.confirm(
                'Clear your completed SQL history on this server and in this session? Open result tabs will stay available.',
            )
        )
            return;
        clear(true);
        try {
            if (!archive?.disabled) await workspaceApi('history', 'DELETE');
            setLog((old) => old.filter((r) => r.status === 'Running'));
            receive(undefined);
            select('');
            reset();
            fail('');
        } catch (e) {
            fail(String(e));
        } finally {
            clear(false);
        }
    };
    return (
        <>
            <PageTitle
                title="Query history"
                group="Workspace"
                description={
                    getUserName() +
                    ' · SQL editor · ' +
                    (archive && !archive.disabled
                        ? 'Up to ' +
                          archive.days +
                          ' days and ' +
                          archive.limit.toLocaleString() +
                          ' executions. Result rows stay in their original tabs.'
                        : 'Current session · latest 100 statements')
                }
                actions={
                    <>
                        <button className="nw-btn" disabled={busy || clearing} onClick={() => reload((n) => n + 1)}>
                            <LuRefreshCw />
                            Refresh
                        </button>
                        <button
                            className="nw-btn"
                            disabled={busy || clearing || !all.some((r) => r.status !== 'Running') || (!!error && !archive)}
                            onClick={wipe}
                        >
                            <LuTrash2 />
                            Clear history
                        </button>
                    </>
                }
            />
            {error && (
                <p className="nw-warn" role="alert">
                    Could not refresh server history. {error}
                </p>
            )}
            {archive?.disabled && (
                <p className="nw-warn">History is disabled on the server. Only this session is available.</p>
            )}
            <div className="nw-line nw-form nh-search">
                <span>
                    <LuSearch />
                    <input
                        type="search"
                        aria-label="Search SQL and errors"
                        placeholder="Search SQL, files, errors or IDs"
                        value={text}
                        onChange={(e) => search(e.target.value)}
                    />
                </span>
                <select aria-label="Time period" value={span} onChange={(e) => period(e.target.value)}>
                    <option value="">All dates</option>
                    <option value="3600000">Last hour</option>
                    <option value="86400000">Last 24 hours</option>
                    <option value="604800000">Last 7 days</option>
                    <option value="day">Specific date</option>
                </select>
                {span === 'day' && (
                    <input type="date" aria-label="Execution date" value={day} onChange={(e) => selectDay(e.target.value)} />
                )}
                <select aria-label="Status" value={status} onChange={(e) => filter(e.target.value)}>
                    <option value="">All statuses</option>
                    {['Running', 'Completed', 'Failed', 'Cancelled'].map((s) => (
                        <option key={s}>{s}</option>
                    ))}
                </select>
                <select aria-label="Source file" value={board} onChange={(e) => choose(e.target.value)}>
                    <option value="">All tabs</option>
                    {[...files].map(([key, name]) => (
                        <option value={key} key={key}>
                            {name}
                        </option>
                    ))}
                </select>
                <small>
                    {list.length} of {all.length}
                </small>
                {(status || board || text || span) && (
                    <button className="nw-text" onClick={reset}>
                        Reset
                    </button>
                )}
            </div>
            {missingTarget && !busy ? (
                <Empty>
                    This execution is no longer in your history.{' '}
                    <button className="nw-text" onClick={() => select('')}>
                        Show recent queries
                    </button>
                </Empty>
            ) : run ? (
                <div className="nw-history">
                    <div className="nw-card" data-testid="execution-list">
                        {list.slice(0, show).map((r) => (
                            <button key={executionKey(r)} aria-pressed={run === r} onClick={() => select(executionKey(r))}>
                                <div className="nw-between">
                                    <strong className={'nw-status-' + r.status}>{r.status}</strong>
                                    <small>
                                        {moment(r.at).format('MMM D, HH:mm:ss')} ·{' '}
                                        {r.record ? serverTime(r.record.elapsedMs) : labelElapsed(r.elapsed)}
                                    </small>
                                </div>
                                <code>{r.query.text || 'Statement hidden'}</code>
                                <small>
                                    {r.file} · {r.local ? 'This session' : 'Saved'}
                                    {r.count != null ? ' · ' + rowCount(r.count) + (r.partial ? ' loaded' : '') : ''}
                                </small>
                            </button>
                        ))}
                        {show < list.length && (
                            <button className="nw-text" onClick={() => more((n) => n + 60)}>
                                Show more
                            </button>
                        )}
                    </div>
                    <div className="nw-card nw-stack nh-details" data-testid="execution-details">
                        <div className="nw-between">
                            <h2>
                                <LuHistory />
                                {run.file}
                            </h2>
                            <strong className={'nw-status-' + run.status}>{run.status}</strong>
                        </div>
                        <small>
                            {new Date(run.at).toLocaleString()} ·{' '}
                            {archived?.database || run.query.env?.use || 'Default database'} · Zone {run.zone} · Format{' '}
                            {run.format}
                        </small>
                        <button
                            className="nw-text nh-id"
                            title="Copy execution ID"
                            onClick={() => ClipboardCopy(executionKey(run))}
                        >
                            <LuClipboard />
                            {executionKey(run)}
                        </button>
                        {run.query.text && <pre>{run.query.text}</pre>}
                        {!run.local && (
                            <small>
                                {archived?.masked
                                    ? 'Literals and sensitive text are hidden. Replace any ? placeholders before running. '
                                    : ''}
                                Parameter values are not stored. Opening the editor does not run SQL.
                            </small>
                        )}
                        {!run.local && archived?.database === 'Bridge' && (
                            <p className="nw-warn">
                                The external connection was not saved. Configure it before running copied SQL.
                            </p>
                        )}
                        {run.error && <p className="nw-error">{run.error}</p>}
                        <div className="nw-line">
                            {run.status === 'Running' ? (
                                <button className="nw-btn danger" onClick={() => stopQuery(run.id)}>
                                    <LuSquare />
                                    Stop
                                </button>
                            ) : (
                                <button
                                    className="nw-btn primary"
                                    disabled={!run.query.text || (!run.local && archived?.database === 'Bridge')}
                                    onClick={() =>
                                        sql(run.query.text, 'Review.sql', {
                                            env: run.query.env,
                                            format: run.format,
                                            zone: run.zone,
                                            source: run.source,
                                        })
                                    }
                                >
                                    <LuFilePenLine />
                                    Edit and rerun
                                </button>
                            )}
                            <button
                                className="nw-btn"
                                disabled={!run.query.text}
                                onClick={() => ClipboardCopy(run.query.text)}
                            >
                                <LuClipboard />
                                Copy SQL
                            </button>
                        </div>
                        {run.local && Object.keys(run.query.env || {}).length > 0 && (
                            <details>
                                <summary>Execution options</summary>
                                <pre>
                                    {JSON.stringify(
                                        {
                                            ...run.query.env,
                                            named: run.query.env.named ? Object.keys(run.query.env.named) : undefined,
                                        },
                                        null,
                                        2,
                                    )}
                                </pre>
                            </details>
                        )}
                        {archived ? (
                            <>
                                <Timings record={archived} />
                                {archived.hasPlan ? (
                                    <RecordedPlan record={archived} key={archived.id} active={active} />
                                ) : (
                                    <small>
                                        <LuWorkflow /> Engine plan not collected for this execution.
                                    </small>
                                )}
                            </>
                        ) : (
                            run.status !== 'Running' && (
                                <small>
                                    {busy ? 'Loading recorded performance…' : 'This execution has no server record.'}
                                </small>
                            )
                        )}
                        {related.map((t) => (
                            <button className="nw-text" key={t.id} onClick={() => jump(executionKey(t))}>
                                <LuArrowUpRight />
                                {t.executionId === archived?.parentId
                                    ? 'Original execution'
                                    : t.record?.hasPlan
                                      ? 'Separate EXPLAIN run'
                                      : 'Related execution'}{' '}
                                · {moment(t.at).format('MMM D, HH:mm:ss')} ·{' '}
                                {t.record ? serverTime(t.record.elapsedMs) : labelElapsed(t.elapsed)}
                            </button>
                        ))}
                    </div>
                </div>
            ) : (
                <Empty>
                    {busy ? 'Reading history…' : all.length ? 'No matching statements.' : 'Run SQL to see its history here.'}
                </Empty>
            )}
        </>
    );
}
