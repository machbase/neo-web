import { useEffect, useState } from 'react';
import { LuArrowUpRight, LuClock, LuFilePenLine, LuNotebookText, LuSave } from 'react-icons/lu';
import moment from 'moment';
import { Toast } from '@/design-system/components';
import { workspaceApi } from './api';
import { useWorkspace } from './workspace';
import { Dialog, Empty } from './ui';
import { Summary } from './Summary';
import {
    type Snapshot,
    type SavedAnalysis as Saved,
    parseSnapshot,
    intervalTitle,
    compareTitle,
    snapshotWindow,
    snapshotDiff,
} from './snapshot';
import './snapshot.scss';

type AnalysisDocument = {
    id: string;
    role: Saved['role'];
    name: string;
    version: number;
    revision: number;
    content: string;
};
function Stamp({ s }: { s: Snapshot }) {
    return (
        <div className="ns-stamp">
            <span>
                {s.table} · {s.value} · {intervalTitle(s)}
            </span>
            <strong>{snapshotWindow(s)}</strong>
            {s.shift > 0 && (
                <span>
                    {compareTitle(s)} · {snapshotWindow(s, s.shift)}
                </span>
            )}
            <small>
                {s.zone} · End excluded · {s.stats.length} {s.stats.length === 1 ? 'signal' : 'signals'}
            </small>
        </div>
    );
}

export function SaveAnalysis({
    snapshot: s,
    saved,
    close,
    onSaved,
}: {
    snapshot: Snapshot;
    saved?: Saved;
    close: () => void;
    onSaved?: (doc: AnalysisDocument) => void;
}) {
    const { page } = useWorkspace();
    const [revision, update] = useState(!!saved && saved.role !== 'viewer');
    const [name, rename] = useState(
        saved?.name ||
            [s.asset || s.table.split('.').at(-1), moment(s.start).format('MMM D HH:mm')].join(' · ').slice(0, 96),
    );
    const [notes, write] = useState(saved?.snapshot.notes || s.notes);
    const [asset, edit] = useState(s.asset);
    const [error, fail] = useState('');
    const [busy, wait] = useState(false);
    const existing = revision ? saved : undefined;
    const submit = async () => {
        if (busy) return;
        wait(true);
        fail('');
        try {
            const doc = await workspaceApi<AnalysisDocument>(
                existing ? 'docs/' + existing.id : 'docs',
                existing ? 'PUT' : 'POST',
                {
                    action: 'save',
                    kind: 'analysis',
                    name: existing?.name || name.trim(),
                    expected: existing?.version || 0,
                    content: JSON.stringify({ ...s, asset: asset.trim(), notes: notes.trim() }),
                },
            );
            Toast.success('Analysis saved as a draft.');
            close();
            if (onSaved && existing) onSaved(doc);
            else page('library', { target: doc.id, view: 'analysis' });
        } catch (e) {
            fail(e instanceof Error ? e.message : String(e));
        } finally {
            wait(false);
        }
    };
    return (
        <Dialog
            title={existing ? 'Save analysis revision' : 'Save analysis'}
            onClose={() => {
                if (!busy) close();
            }}
        >
            {saved && saved.role !== 'viewer' && (
                <label className="nw-check">
                    <input type="checkbox" disabled={busy} checked={revision} onChange={(e) => update(e.target.checked)} />
                    Save a revision of {saved.name}
                </label>
            )}
            {!existing && (
                <label>
                    Analysis name
                    <input
                        autoFocus
                        aria-label="Analysis name"
                        disabled={busy}
                        maxLength={180}
                        value={name}
                        onChange={(e) => rename(e.target.value)}
                    />
                </label>
            )}
            <label>
                Equipment or location
                <input
                    placeholder="Optional"
                    value={asset}
                    maxLength={512}
                    disabled={busy}
                    onChange={(e) => edit(e.target.value)}
                />
            </label>
            <Stamp s={s} />
            <small className="ns-tags">{s.stats.map((v) => v.tag).join(' · ')}</small>
            <label>
                Handover notes
                <textarea
                    aria-label="Handover notes"
                    rows={3}
                    maxLength={3000}
                    value={notes}
                    disabled={busy}
                    onChange={(e) => write(e.target.value)}
                    placeholder="What changed, and what should the next shift check?"
                />
            </label>
            <small>
                {existing
                    ? 'Editors can see this draft. Viewers keep the published version.'
                    : 'Private until you share it in My workspace.'}{' '}
                Includes summary values, signal names and notes. Raw readings and SQL are excluded.
            </small>
            {error && (
                <p role="alert" className="nw-error">
                    {error}
                </p>
            )}
            <div className="nw-between">
                <button disabled={busy} className="nw-btn" onClick={close}>
                    Cancel
                </button>
                <button disabled={busy || (!existing && !name.trim())} className="nw-btn primary" onClick={submit}>
                    <LuSave />
                    {busy ? 'Saving…' : existing ? 'Save revision' : 'Save privately'}
                </button>
            </div>
        </Dialog>
    );
}

export function SavedAnalysisView({ doc, onSaved }: { doc: AnalysisDocument; onSaved: (doc: AnalysisDocument) => void }) {
    const [editing, edit] = useState(false);
    const { page } = useWorkspace();
    const s = parseSnapshot(doc.content);
    if (!s) return <Empty error>Unsupported or incomplete analysis. Check the document version.</Empty>;
    const saved: Saved = { id: doc.id, role: doc.role, version: doc.version, name: doc.name, snapshot: s };
    const query = (latest: boolean) => {
        const tags = s.name ? s.stats.map((r) => r.tag) : [];
        page('catalog', {
            table: s.table,
            view: 'Analyze',
            signals: tags,
            source: { table: s.table, tag: tags[0] },
            asset: s.asset,
            saved: { ...saved, latest },
        });
    };
    return (
        <section className="ns-archive nw-stack" data-testid="saved-analysis">
            <div className="nw-between">
                <h2>
                    <LuClock />
                    Saved summary
                </h2>
                <small>
                    Captured {new Date(s.captured).toLocaleString(undefined, { timeZone: s.zone, timeZoneName: 'short' })}
                </small>
            </div>
            {s.asset && <strong className="ns-tags">{s.asset}</strong>}
            <Stamp s={s} />
            <Summary stats={s.stats} prior={s.prior} />
            <div className="nw-between">
                <h2>
                    <LuNotebookText />
                    Handover notes
                </h2>
                {doc.role !== 'viewer' && (
                    <button className="nw-text" onClick={() => edit(true)}>
                        <LuFilePenLine />
                        Edit notes
                    </button>
                )}
            </div>
            <p className="ns-notes">{s.notes || 'No notes recorded.'}</p>
            <small>
                These values were saved with the document. Querying the source uses your current database permissions and can
                return different readings.
            </small>
            <div className="nw-line">
                <button className="nw-btn primary" onClick={() => query(false)}>
                    <LuArrowUpRight />
                    Requery saved range
                </button>
                <button className="nw-btn" onClick={() => query(true)}>
                    Query latest window
                </button>
            </div>
            {editing && <SaveAnalysis snapshot={s} saved={saved} close={() => edit(false)} onSaved={onSaved} />}
        </section>
    );
}

type Publication = AnalysisDocument & { kind: string; published: number; grants?: Record<string, string> };
export function PublishReview({ doc }: { doc: Publication }) {
    const [old, read] = useState<string>();
    const [error, fail] = useState('');
    const s = doc.kind === 'analysis' ? parseSnapshot(doc.content) : undefined;
    useEffect(() => {
        if (!doc.published) return;
        const ctl = new AbortController();
        workspaceApi<AnalysisDocument>('docs/' + doc.id + '?revision=' + doc.published, 'GET', undefined, ctl.signal)
            .then((result) => {
                if (!ctl.signal.aborted) read(result.content);
            })
            .catch((e) => {
                if (!ctl.signal.aborted) fail(e.message);
            });
        return () => ctl.abort();
    }, [doc.id, doc.published]);
    const before = s && old ? parseSnapshot(old) : undefined;
    const changes = before && s ? snapshotDiff(before, s) : [];
    const accounts = Object.entries(doc.grants || {});
    return (
        <div className="ns-review" data-testid="publication-review">
            <strong>Audience</strong>
            <p>{accounts.length ? accounts.map(([name, role]) => name + ' (' + role + ')').join(' · ') : 'Only you'}</p>
            {s && (
                <>
                    <small className="nw-warn">
                        Recipients can read the saved statistics and notes even if they cannot query the source table.
                    </small>
                    <Stamp s={s} />
                    <Summary stats={s.stats} prior={s.prior} />
                    {s.notes && <p className="ns-notes">{s.notes}</p>}
                </>
            )}
            {!!doc.published && (
                <>
                    <strong>Changes since v{doc.published}</strong>
                    {error ? (
                        <p className="nw-error">{error}</p>
                    ) : old === undefined ? (
                        <small>Reading published version…</small>
                    ) : before && s ? (
                        changes.length ? (
                            <div className="nw-grid">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Field</th>
                                            <th>Published</th>
                                            <th>Draft</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {changes.map(({ field, before, after }, i) => (
                                            <tr key={i}>
                                                <td>{field}</td>
                                                <td>{before || '—'}</td>
                                                <td>{after || '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <small>Same settings, notes and statistics.</small>
                        )
                    ) : old === doc.content ? (
                        <small>Content is unchanged.</small>
                    ) : (
                        <div className="ns-sides">
                            <div>
                                <small>Published</small>
                                <pre>{old}</pre>
                            </div>
                            <div>
                                <small>Draft</small>
                                <pre>{doc.content}</pre>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
