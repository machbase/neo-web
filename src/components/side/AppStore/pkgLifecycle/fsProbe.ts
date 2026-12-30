import { getFiles } from '@/api/repository/fileTree';
import { getFileRequestFailure, getFileResponseBody } from '@/utils/fileRequestResult';
import { SERVER_FS } from '@/extensions/serverFs';
import { runScript } from './script';
// What is under /public/, asked of the same api the file explorer uses.
//
// "It could not be read" is an answer of its own (`undefined`, issue #1587). Taken for
// "it is not there", a removal that did not happen was reported as done, and one failed
// listing showed every installed package as not installed.

import { readTargetDir } from '@/utils/fileExistence';
import { answerWithin, READ_TIMEOUT_MS } from './answerWithin';

type Entry = { name: string; isDir?: boolean };

async function entriesOf(dir: string): Promise<Entry[] | undefined> {
    const res = await answerWithin(READ_TIMEOUT_MS, readTargetDir(dir)).catch(() => undefined);
    if (!res?.ok) return undefined;
    return res.dir.missing ? [] : res.dir.children;
}

/** The directories under /public/, by name — `undefined` when that could not be read. */
export async function listPublicDirs(): Promise<Set<string> | undefined> {
    // A malformed listing must not be treated as proof that a package was removed.
    const res = await answerWithin(READ_TIMEOUT_MS, getFiles('/public/')).catch(() => undefined);
    if (res?.status === 404) return new Set();
    if (getFileRequestFailure(res)) return undefined;
    const listing = getFileResponseBody(res);
    if (listing?.success === false || listing?.isDir !== true) return undefined;
    if (listing.children === undefined) return new Set();
    if (!Array.isArray(listing.children)) return undefined;
    return new Set<string>(listing.children.filter((c: Entry) => c?.isDir).map((c: Entry) => c.name));
}

/** Whether /public/<name> is there — `undefined` when that could not be read. */
const isPkgInstalled = async (appName: string): Promise<boolean | undefined> => (await listPublicDirs())?.has(appName);

// issue #1570 F-152 — a directory is not proof of an install: a copy that fetched
// nothing leaves an empty one. A directory with something in it is.
const isPkgPopulated = async (appName: string): Promise<boolean> => ((await entriesOf(`/public/${appName}/`))?.length ?? 0) > 0;

// TQL SHELL can return before the command's filesystem side effects are
// observable via /api/files — so a single probe right after `pkg copy` or
// `rm -rf` may read stale state. Poll until the expected state is reached
// or the attempt budget runs out.
const DEFAULT_ATTEMPTS = 30;
const DEFAULT_DELAY_MS = 300;

/**
 * Polling budget for the offline archive path (issue #1452), kept separate from
 * the `pkg copy` defaults above (30 × 300ms ≈ 9s).
 *
 * Extracting a local archive is a single synchronous unzip of a file that can be
 * tens of megabytes, and the whole tree is written before the final rename makes
 * the directory appear — so the observable state flips late and all at once,
 * unlike `pkg copy`'s incremental fetch. 60 × 500ms ≈ 30s.
 */
export const ARCHIVE_PROBE_ATTEMPTS = 60;
export const ARCHIVE_PROBE_DELAY_MS = 500;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function pollUntil(predicate: () => Promise<boolean>, attempts: number, delayMs: number): Promise<boolean> {
    for (let i = 0; i < attempts; i++) {
        if (await predicate()) return true;
        if (i < attempts - 1) await delay(delayMs);
    }
    return false;
}

export function waitForPkgInstalled(appName: string, opts: { attempts?: number; delayMs?: number } = {}): Promise<boolean> {
    const attempts = opts.attempts ?? DEFAULT_ATTEMPTS;
    const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS;
    return pollUntil(async () => (await isPkgInstalled(appName)) === true, attempts, delayMs);
}

export function waitForPkgPopulated(appName: string, opts: { attempts?: number; delayMs?: number } = {}): Promise<boolean> {
    const attempts = opts.attempts ?? DEFAULT_ATTEMPTS;
    const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS;
    return pollUntil(() => isPkgPopulated(appName), attempts, delayMs);
}

export function waitForPkgRemoved(appName: string, opts: { attempts?: number; delayMs?: number } = {}): Promise<boolean> {
    const attempts = opts.attempts ?? DEFAULT_ATTEMPTS;
    const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS;
    return pollUntil(async () => (await isPkgInstalled(appName)) === false, attempts, delayMs);
}

export type PathProbe =
    | { status: 'exists'; kind: 'file' | 'directory' | 'other' }
    | { status: 'missing' }
    | { status: 'error'; reason: string };

export const PROBE = `
function probe(path) {
    const st = statPath(path);
    return st ? { status: "exists", kind: st.isFile() ? "file" : st.isDirectory() ? "directory" : "other" } : { status: "missing" };
}
`;

export async function probePath(path: string): Promise<PathProbe> {
    const result = await runScript(SERVER_FS + PROBE + `
        const path = String($.params.path);
        try { $.yield(JSON.stringify({ path, result: probe(path) })); }
        catch (e) { $.yield(JSON.stringify({ path, result: { status: "error", reason: String(e) } })); }
    `, { path });
    if (!result.ok) return { status: 'error', reason: result.reason };
    try {
        const record = JSON.parse(result.log);
        if (record.path === path && ['missing', 'exists', 'error'].includes(record.result.status)) return record.result;
    } catch { /* missing completion */ }
    return { status: 'error', reason: 'Incomplete filesystem probe.' };
}
