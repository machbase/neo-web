import { useMemo, useState } from 'react';
import { useRecoilState } from 'recoil';
import { LuClipboard, LuFilePenLine, LuHistory, LuSquare, LuTrash2 } from 'react-icons/lu';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { queryLog, stopQuery } from './queryLog';
import { hhmmss, labelElapsed, rowCount } from './results';
import { PageTitle, Empty } from '../workspace/ui';
import { useWorkspace } from '../workspace/workspace';

export function History({ target }: { target?: string }) {
    const [log, setLog] = useRecoilState(queryLog);
    const [text, search] = useState('');
    const [status, filter] = useState('');
    const [board, choose] = useState(target || '');
    const [id, select] = useState('');
    const { sql } = useWorkspace();
    const files = new Map(log.map((r) => [r.boardId, r.file]));
    const list = useMemo(
        () =>
            log.filter(
                (r) =>
                    (!status || r.status === status) &&
                    (!board || r.boardId === board) &&
                    [r.file, r.query.text, r.error, r.query.env?.use, r.id].some((t) =>
                        t?.toLowerCase().includes(text.toLowerCase()),
                    ),
            ),
        [log, status, board, text],
    );
    const run = list.find((r) => r.id === id) || list[0];
    return (
        <>
            <PageTitle
                title="Query history"
                group="Monitor"
                description="SQL editor · last 100 statements in this session. Results stay in their original tabs."
                actions={
                    <button
                        className="nw-btn"
                        onClick={() => {
                            if (window.confirm('Clear completed entries in this session?')) {
                                setLog((old) => old.filter((r) => r.status === 'Running'));
                                choose('');
                            }
                        }}
                        disabled={!log.length}
                    >
                        <LuTrash2 />
                        Clear history
                    </button>
                }
            />
            <div className="nw-line nw-form">
                <input
                    type="search"
                    aria-label="Search SQL and errors"
                    placeholder="Search SQL, files, errors…"
                    value={text}
                    onChange={(e) => search(e.target.value)}
                />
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
            </div>
            {run ? (
                <div className="nw-history">
                    <div className="nw-card">
                        {list.map((r) => (
                            <button key={r.id} aria-pressed={r.id === run.id} onClick={() => select(r.id)}>
                                <div className="nw-between">
                                    <strong className={'nw-status-' + r.status}>{r.status}</strong>
                                    <small>
                                        {hhmmss(r.at)} · {labelElapsed(r.elapsed)}
                                    </small>
                                </div>
                                <code>{r.query.text}</code>
                                <small>
                                    {r.file} · L{r.query.beginLine}–{r.query.endLine}
                                    {r.count != null ? ' · ' + rowCount(r.count) + (r.partial ? ' loaded' : '') : ''}
                                </small>
                            </button>
                        ))}
                    </div>
                    <div className="nw-card nw-stack">
                        <h2>
                            <LuHistory />
                            {run.file}
                        </h2>
                        <small>
                            {new Date(run.at).toLocaleString()} · {run.id} · {run.zone} · {run.format}
                        </small>
                        <pre>{run.query.text}</pre>
                        {Object.keys(run.query.env || {}).length > 0 && (
                            <details>
                                <summary>Execution options</summary>
                                <pre>{JSON.stringify(run.query.env, null, 2)}</pre>
                            </details>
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
                            <button className="nw-btn" onClick={() => ClipboardCopy(run.query.text)}>
                                <LuClipboard />
                                Copy SQL
                            </button>
                        </div>
                    </div>
                </div>
            ) : (
                <Empty>{log.length ? 'No matching statements.' : 'Run SQL to see its history here.'}</Empty>
            )}
        </>
    );
}
