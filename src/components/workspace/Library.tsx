import { useEffect, useState, useRef } from 'react';
import { PublishReview, SavedAnalysisView } from './SavedAnalysis';
import { useRecoilValue } from 'recoil';
import {
    LuArrowUpRight,
    LuBookMarked,
    LuCheck,
    LuClipboard,
    LuCloudUpload,
    LuFileClock,
    LuFolderLock,
    LuHistory,
    LuPlus,
    LuRefreshCw,
    LuShare2,
    LuTrash2,
    LuUsers,
    LuX,
} from 'react-icons/lu';
import { gBoardList, type GBoardListType } from '@/recoil/recoil';
import { Toast } from '@/design-system/components';
import { getId } from '@/utils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { encodeTazBoard } from '../tagAnalyzer/persistence/tazFormat';
import type { BoardInfo } from '../tagAnalyzer/board/boardModel';
import { parseOpenedFile, DOCUMENT_EXTENSIONS } from '../newBoard/openFileContent';
import { workspaceApi } from './api';
import { type WorkspacePage, useWorkspace } from './workspace';
import { PageTitle, Empty, Dialog } from './ui';

type Role = 'owner' | 'editor' | 'viewer';
type Summary = {
    id: string;
    name: string;
    kind: string;
    version: number;
    published: number;
    updated: string;
    role: Role;
    owner: string;
};
type Change = { revision: number; author: string; at: string; action: string };
type Access = Record<string, 'viewer' | 'editor'>;
type Doc = Summary & { content: string; changes: Change[]; revision: number; grants?: Access };
type Command = { action: 'save' | 'share' | 'restore' | 'publish'; content?: string; grants?: Access; revision?: number };

function payload(board: GBoardListType) {
    switch (board.type) {
        case 'dsh':
            return JSON.stringify({ dashboard: board.dashboard }, null, 2);
        case 'taz':
            return JSON.stringify(encodeTazBoard(board as unknown as BoardInfo), null, 2);
        case 'wrk':
            return JSON.stringify({ data: board.sheet }, null, 2);
        default:
            return typeof board.code === 'string' ? board.code : JSON.stringify(board.code, null, 2);
    }
}

export function Library({ info, active }: { info: WorkspacePage; active: boolean }) {
    const boards = useRecoilValue(gBoardList).filter((b) => DOCUMENT_EXTENSIONS.includes(b.type));
    const { tool, open } = useWorkspace();
    const [list, put] = useState<Summary[]>([]);
    const [doc, set] = useState<Doc>();
    const [filter, filterBy] = useState('all');
    const [search, find] = useState('');
    const [error, fail] = useState('');
    const [busy, wait] = useState(false);
    const [rev, refresh] = useState(0);
    const [dialog, show] = useState<'save' | 'update' | 'share' | 'copy' | 'remove' | 'publish' | 'restore'>();
    const [source, pick] = useState(info.target || '');
    const selected = useRef(info.view === 'analysis' ? info.target : undefined);
    const [name, rename] = useState('');
    const [user, account] = useState('');
    const [role, assign] = useState<'viewer' | 'editor'>('viewer');
    const [grants, grant] = useState<Access>({});
    const filtered = list.filter(
        (d) =>
            (filter === 'all' || (filter === 'mine' ? d.role === 'owner' : d.role !== 'owner')) &&
            (d.name + ' ' + d.owner + ' ' + d.kind).toLowerCase().includes(search.toLowerCase()),
    );
    const candidates = boards.filter((b) => dialog !== 'update' || b.type === doc?.kind);
    const board = candidates.find((b) => b.id === source);
    const owner = doc?.role === 'owner';
    const load = async (id: string, revision = 0) => {
        if (busy) return;
        selected.current = id;
        wait(true);
        fail('');
        try {
            set(await workspaceApi<Doc>('docs/' + id + '?revision=' + revision));
        } catch (e) {
            set(undefined);
            fail(String(e));
        } finally {
            wait(false);
        }
    };
    useEffect(() => {
        if (!active) return;
        const abort = new AbortController();
        wait(true);
        workspaceApi<Summary[]>('docs', 'GET', undefined, abort.signal)
            .then(async (items) => {
                if (abort.signal.aborted) return;
                put(items);
                fail('');
                const target = selected.current;
                if (target && items.some((i) => i.id === target)) {
                    const loaded = await workspaceApi<Doc>('docs/' + target, 'GET', undefined, abort.signal);
                    if (!abort.signal.aborted) set(loaded);
                } else
                    set((prev) =>
                        items.some((i) => i.id === prev?.id && i.version === prev.version && i.role === prev.role)
                            ? prev
                            : undefined,
                    );
            })
            .catch((e) => {
                if (!abort.signal.aborted) {
                    put([]);
                    set(undefined);
                    fail(String(e));
                }
            })
            .finally(() => {
                if (!abort.signal.aborted) wait(false);
            });
        return () => abort.abort();
    }, [active, rev]);
    const start = (mode: 'save' | 'update') => {
        const selected =
            boards.find((b) => b.id === info.target && (mode === 'save' || b.type === doc?.kind)) ||
            boards.find((b) => mode === 'save' || b.type === doc?.kind);
        pick(selected?.id || '');
        rename(selected?.name || '');
        show(mode);
    };
    const submit = async (command: Command | 'remove') => {
        if (busy) return;
        wait(true);
        fail('');
        const create = dialog === 'save';
        try {
            if (command === 'remove' && doc) {
                await workspaceApi('docs/' + doc.id, 'DELETE', { expected: doc.version });
                set(undefined);
            } else if (command !== 'remove') {
                if (!create && !doc) return;
                const content = command.action === 'save' && board ? payload(board) : undefined;
                const saved = await workspaceApi<Doc>(create ? 'docs' : 'docs/' + doc!.id, create ? 'POST' : 'PUT', {
                    ...command,
                    content,
                    expected: create ? 0 : doc!.version,
                    kind: board?.type,
                    name: name.trim(),
                });
                selected.current = saved.id;
                set(saved);
                filterBy('all');
                find('');
            }
            show(undefined);
            refresh((r) => r + 1);
            Toast.success('Workspace updated.');
        } catch (e) {
            fail(String(e));
        } finally {
            wait(false);
        }
    };
    const copy = () => {
        if (!doc) return;
        const id = getId();
        const title = doc.name.toLowerCase().endsWith('.' + doc.kind) ? doc.name : doc.name + '.' + doc.kind;
        const parsed = parseOpenedFile(doc.kind, doc.content, title, id);
        if (!parsed.ok) {
            fail(parsed.error);
            return;
        }
        const fields = parsed.mode === 'replace' ? parsed.board : parsed.fields;
        // Only transfer document content. Never restore a supplied file path or run-on-open flag.
        open({
            id,
            name: title,
            type: doc.kind,
            code: fields.code ?? '',
            path: '',
            savedCode: false,
            ...(doc.kind === 'wrk' ? { sheet: fields.sheet } : {}),
            ...(doc.kind === 'dsh' ? { dashboard: fields.dashboard } : {}),
            ...(doc.kind === 'taz'
                ? {
                      panels: fields.panels,
                      boardTimeRange: fields.boardTimeRange,
                      boardNumericRange: fields.boardNumericRange,
                      version: fields.version,
                  }
                : {}),
        });
        show(undefined);
    };
    const close = () => {
        if (!busy) {
            show(undefined);
            fail('');
        }
    };
    return (
        <>
            <PageTitle
                title="My workspace"
                group="Workspace"
                description="Save a private draft, review revisions and publish to named accounts."
                actions={
                    <>
                        <button
                            className="nw-icon"
                            title="Reload workspace"
                            aria-label="Reload workspace"
                            disabled={busy}
                            onClick={() => {
                                set(undefined);
                                refresh((n) => n + 1);
                            }}
                        >
                            <LuRefreshCw />
                        </button>
                        <button className="nw-btn primary" disabled={busy} onClick={() => start('save')}>
                            <LuPlus />
                            Save from tab
                        </button>
                    </>
                }
            />
            <div className="nw-between">
                <div className="nw-tabs">
                    {['all', 'mine', 'shared'].map((k) => (
                        <button
                            key={k}
                            aria-pressed={filter === k}
                            onClick={() => {
                                selected.current = undefined;
                                set(undefined);
                                filterBy(k);
                            }}
                        >
                            {k === 'all' ? 'All documents' : k === 'mine' ? 'Owned by me' : 'Shared with me'}
                        </button>
                    ))}
                </div>
                <input type="search" value={search} placeholder="Find a document" onChange={(e) => find(e.target.value)} />
            </div>
            {error && !dialog && <Empty error>{error}</Empty>}
            <div className="nw-library">
                <div className="nw-stack">
                    {filtered.map((d) => (
                        <button
                            key={d.id}
                            className="nw-document"
                            aria-pressed={d.id === doc?.id}
                            disabled={busy}
                            onClick={() => load(d.id)}
                        >
                            {d.role === 'owner' ? <LuFolderLock /> : <LuUsers />}
                            <div>
                                <strong>{d.name}</strong>
                                <small>
                                    {d.owner} · {d.kind.toUpperCase()} · {d.role}
                                </small>
                                <small>{new Date(d.updated).toLocaleString()}</small>
                            </div>
                            <span>{d.published ? 'Published v' + d.published : 'Draft'}</span>
                        </button>
                    ))}
                    {!busy && !filtered.length && !error && (
                        <Empty>
                            {list.length ? 'No matching documents.' : 'Save an open tab to start versioning your work.'}
                        </Empty>
                    )}
                </div>
                {doc ? (
                    <div className="nw-card nw-stack">
                        <div className="nw-between">
                            <h2>
                                <LuBookMarked />
                                {doc.name}
                            </h2>
                            <small>
                                {doc.role} · {doc.owner}
                            </small>
                        </div>
                        <div className="nw-line">
                            {doc.kind !== 'analysis' && (
                                <button className="nw-btn primary" onClick={() => show('copy')}>
                                    <LuArrowUpRight />
                                    Open a copy
                                </button>
                            )}
                            {doc.kind !== 'analysis' && doc.role !== 'viewer' && (
                                <button className="nw-btn" onClick={() => start('update')}>
                                    <LuCloudUpload />
                                    Save revision
                                </button>
                            )}
                            {owner && (
                                <>
                                    <button
                                        className="nw-btn"
                                        onClick={() => {
                                            grant(doc.grants || {});
                                            account('');
                                            show('share');
                                        }}
                                    >
                                        <LuShare2 />
                                        Share
                                    </button>
                                    <button
                                        className="nw-btn"
                                        disabled={doc.revision === doc.published}
                                        onClick={() => show('publish')}
                                    >
                                        Publish v{doc.revision}
                                    </button>
                                    <button
                                        aria-label="Delete document"
                                        title="Delete document"
                                        className="nw-icon"
                                        onClick={() => show('remove')}
                                    >
                                        <LuTrash2 />
                                    </button>
                                </>
                            )}
                        </div>
                        <div className="nw-between">
                            <span>
                                Preview v{doc.revision} · {doc.revision === doc.published ? 'Published' : 'Draft'}
                            </span>
                            <button className="nw-text" onClick={() => ClipboardCopy(doc.content)}>
                                <LuClipboard />
                                Copy content
                            </button>
                        </div>
                        {doc.kind === 'analysis' ? (
                            <SavedAnalysisView
                                key={doc.id + ':' + doc.revision}
                                doc={doc}
                                onSaved={() => refresh((r) => r + 1)}
                            />
                        ) : (
                            <pre>{doc.content || '(empty)'}</pre>
                        )}
                        <div className="nw-between">
                            <h2>
                                <LuHistory />
                                Version history
                            </h2>
                            {owner && doc.revision !== doc.version && (
                                <button className="nw-text" onClick={() => show('restore')}>
                                    Restore v{doc.revision} as draft
                                </button>
                            )}
                        </div>
                        <div className="nw-versions">
                            {doc.changes.map((c) => (
                                <button
                                    key={c.revision}
                                    aria-pressed={doc.revision === c.revision}
                                    disabled={busy}
                                    onClick={() => load(doc.id, c.revision)}
                                >
                                    <strong>
                                        v{c.revision} · {c.action}
                                    </strong>
                                    <span>{c.author}</span>
                                    <small>{new Date(c.at).toLocaleString()}</small>
                                </button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="nw-card nw-library-empty">
                        <LuFileClock />
                        <h2>{busy ? 'Loading workspace…' : 'Document history'}</h2>
                        <p>
                            Select a document to review a version or save a new draft. The latest published version stays
                            available to viewers while you edit.
                        </p>
                    </div>
                )}
            </div>
            {(dialog === 'save' || dialog === 'update') && (
                <Dialog title={dialog === 'save' ? 'Save a private draft' : 'New draft of ' + doc?.name} onClose={close}>
                    {!candidates.length ? (
                        <>
                            <p>
                                Open a matching tab first. SQL, TQL, worksheets, dashboards, Tag Analyzer and text files are
                                supported.
                            </p>
                            <button
                                className="nw-btn"
                                onClick={() => {
                                    close();
                                    tool('sql');
                                }}
                            >
                                New SQL
                            </button>
                        </>
                    ) : (
                        <>
                            <label>
                                Source tab
                                <select
                                    value={source}
                                    onChange={(e) => {
                                        pick(e.target.value);
                                        rename(candidates.find((c) => c.id === e.target.value)?.name || '');
                                    }}
                                >
                                    {candidates.map((b, i) => (
                                        <option key={b.id} value={b.id}>
                                            {i + 1} · {b.path}
                                            {b.name} ({b.type})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {dialog === 'save' && (
                                <label>
                                    Document name
                                    <input value={name} onChange={(e) => rename(e.target.value)} />
                                </label>
                            )}
                            {board && (
                                <details>
                                    <summary>Review contents before saving</summary>
                                    <pre>{payload(board)}</pre>
                                </details>
                            )}
                            <p>
                                This snapshot does not change the original file. Up to 24 versions are retained, including
                                the published version. Do not include credentials.
                            </p>
                            <button
                                className="nw-btn primary"
                                disabled={busy || !board || !name.trim()}
                                onClick={() => submit({ action: 'save' })}
                            >
                                Save draft
                            </button>
                        </>
                    )}
                    {error && <p className="nw-error">{error}</p>}
                </Dialog>
            )}
            {dialog === 'share' && doc && (
                <Dialog title="Manage access" onClose={close}>
                    {doc.kind === 'analysis' && (
                        <small className="nw-warn">
                            Access includes saved signal names, time ranges, summary values and notes. Querying raw data
                            requires separate database access.
                        </small>
                    )}
                    <p>
                        Viewers can open the published version. Editors can also read past versions and save drafts. Only the
                        owner can publish and grant access.
                    </p>
                    <form
                        className="nw-line"
                        onSubmit={(e) => {
                            e.preventDefault();
                            const key = user.trim().toUpperCase();
                            if (key && key !== doc.owner) {
                                grant({ ...grants, [key]: role });
                                account('');
                            }
                        }}
                    >
                        <input
                            aria-label="Account name"
                            placeholder="Account name"
                            value={user}
                            onChange={(e) => account(e.target.value)}
                        />
                        <select aria-label="Role" value={role} onChange={(e) => assign(e.target.value as typeof role)}>
                            <option value="viewer">Viewer</option>
                            <option value="editor">Editor</option>
                        </select>
                        <button
                            type="submit"
                            className="nw-btn"
                            disabled={!user.trim() || user.trim().toUpperCase() === doc.owner}
                        >
                            <LuPlus />
                            Add
                        </button>
                    </form>
                    {Object.entries(grants).map(([key, value]) => (
                        <div className="nw-between" key={key}>
                            <b>{key}</b>
                            {value}
                            <button
                                className="nw-icon"
                                aria-label={'Revoke ' + key}
                                onClick={() => {
                                    const next = { ...grants };
                                    delete next[key];
                                    grant(next);
                                }}
                            >
                                <LuX />
                            </button>
                        </div>
                    ))}
                    {!doc.published && (
                        <p className="nw-warn">Publish a version before granting viewers access to its content.</p>
                    )}
                    {error && <p className="nw-error">{error}</p>}
                    <button
                        className="nw-btn primary"
                        disabled={busy || !!user.trim()}
                        onClick={() => submit({ action: 'share', grants })}
                    >
                        <LuCheck />
                        Save access
                    </button>
                </Dialog>
            )}
            {dialog === 'copy' && doc && (
                <Dialog title={'Open v' + doc.revision + ' as a new tab?'} onClose={close}>
                    <p>
                        Review the source before opening. Dashboards and Tag Analyzer can query data as your account. The
                        copy is separate from the shared document.
                    </p>
                    {error && <p className="nw-error">{error}</p>}
                    <button className="nw-btn primary" onClick={copy}>
                        Open copy
                    </button>
                </Dialog>
            )}
            {doc && dialog && ['remove', 'publish', 'restore'].includes(dialog) && (
                <Dialog
                    title={
                        dialog === 'remove'
                            ? 'Delete all versions?'
                            : dialog === 'restore'
                              ? 'Restore as a new draft?'
                              : 'Publish this version?'
                    }
                    onClose={close}
                >
                    <p>
                        {doc.name} · v{doc.revision}
                    </p>
                    <p>
                        {dialog === 'remove'
                            ? 'This permanently removes the document and all shared revisions.'
                            : dialog === 'restore'
                              ? 'Viewers keep the current published version.'
                              : 'Viewers will see this snapshot. Editing the original file does not change the published copy.'}
                    </p>
                    {dialog === 'publish' && <PublishReview doc={doc} />}
                    {error && <p className="nw-error">{error}</p>}
                    <div className="nw-line">
                        <button className="nw-btn" onClick={close}>
                            Cancel
                        </button>
                        <button
                            className={'nw-btn ' + (dialog === 'remove' ? 'danger' : 'primary')}
                            disabled={busy}
                            onClick={() =>
                                submit(
                                    dialog === 'remove'
                                        ? 'remove'
                                        : { action: dialog as 'publish' | 'restore', revision: doc.revision },
                                )
                            }
                        >
                            Confirm {dialog}
                        </button>
                    </div>
                </Dialog>
            )}
        </>
    );
}
