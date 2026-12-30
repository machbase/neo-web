import { CanceledError } from 'axios';
import request from '@/api/core';
import { getLogin } from '@/api/repository/login';
import { beginExperimentCheck, isExperimentOn } from '@/hooks/useExperiment';
import { isPkgName, pkgVersionId, readVersionMeta, type PkgVersionInfo } from '@/utils/version/utils';
import { readNeoTypes, type APP_INFO, type GITHUB_LICENSE } from '@/extensions/jobTypes';

/** Check the owning login immediately before dispatch, including an authentication retry. */
export function postPackageJob(tql: string, params: Record<string, string> | undefined, isCurrent: () => boolean) {
    return request({
        method: 'POST', url: '/api/tql/pkg', data: tql, params,
        canRetryFileRequest: isCurrent,
        transformRequest: (body: string) => {
            if (!isCurrent()) throw new CanceledError('Login session changed.');
            return body;
        },
    });
}

/** Get pkgs list */
export const getSearchPkgs = (name?: string | undefined, possible: number | undefined = 100) => {
    let sParameter: string = '';
    if (!name) sParameter = 'search';
    else sParameter = `search?name=${name}&possibles=${possible}`;
    return request({
        method: 'GET',
        url: `/api/pkgs/${sParameter}`,
    });
};
/** Update request pkgs */
export const getPkgsSync = () => {
    return request({
        method: 'GET',
        url: `/api/pkgs/update`,
    });
};

// THE HUB FILE FOLLOWS THE SERVER'S EXPERIMENT MODE (issue #1584).
//
// The hub publishes two lists. packages.json holds the released packages only —
// the hub's sync writes an entry there only when it is not `experiment`.
// packages-all.json holds every package, the ones still under validation tagged
// `experiment: true`; apart from that tag, the entries both files share are
// identical. A server in experiment mode reads packages-all.json, any other server
// packages.json, so unreleased packages show on experiment servers only.
//
// The rule is WHICH FILE is read, never a per-card flag: an archive placed on the
// server is listed whatever its hub entry says (issue #1525), and the hub leg does
// not decide what the local sources show. ONE file per fetch — the other one is not
// a fallback when the chosen one fails.
//
// A package missing from the hub catalog can still be installed from an archive
// placed on the server; that path never consults the hub.
const PKG_HUB_BASE_URL = 'https://raw.githubusercontent.com/machbase/neo-pkg-hub/main/';
export const PKG_HUB_URL = `${PKG_HUB_BASE_URL}packages.json`;
export const PKG_HUB_ALL_URL = `${PKG_HUB_BASE_URL}packages-all.json`;

// issue #1452 — offline hardening of the hub leg.
//
// On an air-gapped server `fetch` to raw.githubusercontent does not fail fast: it
// hangs until the browser's own connect timeout (tens of seconds on some proxy
// setups), and there is no way to shorten that other than aborting it ourselves.
/** Per-request abort deadline. */
export const HUB_FETCH_TIMEOUT_MS = 4000;
/**
 * How long the hub leg stays "known down" after a complete failure.
 *
 * The App Store re-runs the whole catalog build on a 500ms search debounce, so
 * without this every keystroke would pay the abort deadline before the local sources could render. The window is deliberately
 * much longer than the debounce and shorter than a plausible "I plugged the
 * network back in" gap; a manual Refresh clears it outright via
 * `resetPkgHubBackoff`.
 *
 * NOTE: `navigator.onLine` is NOT part of this decision and must never be. A
 * machine on a corporate LAN reports online while GitHub is unreachable, and a
 * VPN-only host can report offline while the hub is proxied and fine. The only
 * signal that means anything here is whether the fetch itself succeeded.
 */
export const HUB_FAILURE_BACKOFF_MS = 30000;
/** Thrown (not fetched) while the backoff window is open. */
export const HUB_BACKOFF_MESSAGE = 'pkg hub unreachable (backoff)';

export type PkgHubIssue =
    | { kind: 'http'; status: number }
    | { kind: 'malformed'; url: string }
    | { kind: 'backoff' | 'unreachable' };

/** Only errors created here carry an issue. Preserve the original diagnostic for callers. */
export class PkgHubError extends Error {
    constructor(message: string, readonly issue: PkgHubIssue) {
        super(message);
    }
}

let hubBackoffUntil = 0;
/** Which request is the latest: one that fails after a newer one was made says nothing about now (issue #1587). */
let hubAsk = 0;

/**
 * Drop the failure backoff so the very next call hits the network again.
 *
 * Wired to the catalog's explicit Refresh button: an unprompted retry storm is
 * what the backoff exists to prevent, but a user who just reconnected and
 * pressed Refresh is asking for exactly one retry and must not be told to wait.
 * Also used by tests to isolate the module-level window.
 */
export const resetPkgHubBackoff = () => {
    hubAsk++;
    hubBackoffUntil = 0;
};

/** True while the hub is being skipped because a recent attempt failed. */
export const isPkgHubBackedOff = () => Date.now() < hubBackoffUntil;

/** One published version as the hub's file has it: `version` is the release tag, the rest unchecked. */
export interface PkgHubVersion {
    version: string;
    minServer?: string;
    released_at?: string;
    maxServer?: unknown;
    neoDependencies?: unknown;
}

// Exported for issue #1452 (offline catalog): the local-archive index publishes
// entries in exactly this shape, and `onpremCatalog.ts` aliases this type rather
// than restating it so the two cannot drift apart.
export interface PkgHubEntry {
    name: string;
    description: string;
    version?: string;
    icon?: string;
    docs?: string;
    homepage?: string;
    github: {
        organization: string;
        repo: string;
        full_name: string;
        html_url: string;
        default_branch: string;
        language: string;
        license: GITHUB_LICENSE | null;
        stargazers_count: number;
        forks_count: number;
    };
    // Migration: hub will switch from `pushed_at` to `released_at`. Accept both
    // until rollout completes.
    released_at?: string;
    pushed_at?: string;
    // issue #1369: per-version minServer map. Present on the migrated hub schema.
    // The top-level `version`/`released_at` above stay as a mirror of the latest
    // entry for transition-window compatibility with the pre-versions[] code path.
    versions?: PkgHubVersion[];
    /** issue #1587 — what the package is (`app` / `library`), package-level; checked by `readNeoTypes`. */
    neoTypes?: unknown;
}

/** What the panel prints or searches is text or not there: anything else in one entry took the whole panel down. */
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/**
 * Map a catalog entry (hub OR local archive, issue #1452) to the card model.
 *
 * Exported so the offline merge reuses this exact function. Writing a second
 * mapper for local entries is the trap: the only place `entry.description`
 * reaches the UI is `github.description` below — the source entry has the field
 * at the top level, the card model has it nested. A hand-rolled mapper that
 * copies `github` across verbatim leaves `github.description` undefined, and
 * `AppStore/index.tsx:101` (and `usePkgCommand.ts:163`) call
 * `pkg.github.description.toLowerCase()` with no guard, so the catalog renders
 * fine and then throws a TypeError the moment anyone types in the search box.
 */
export const mapHubEntry = (entry: PkgHubEntry): APP_INFO => {
    // Transition window: a hub still on the old single-`version` shape has no
    // versions[]. Synthesize a one-element list with an empty minServer (no
    // constraint → always eligible) so downstream eligibility logic is uniform.
    const published: PkgHubVersion[] =
        Array.isArray(entry.versions) && entry.versions.length > 0
            ? entry.versions
            : entry.version
              ? [{ version: entry.version, released_at: entry.released_at ?? entry.pushed_at }]
              : [];
    // A row without a version, or with one that is not text, is no version of anything.
    const isVersion = (raw: unknown): raw is string => typeof raw === 'string' && raw !== '';
    const versions: PkgVersionInfo[] = published
        .filter((v) => isVersion(v?.version))
        .map((v) => ({
            version: pkgVersionId(v.version),
            origin: { from: 'hub', ref: v.version },
            minServer: typeof v.minServer === 'number' ? String(v.minServer) : (text(v.minServer) ?? ''),
            released_at: text(v.released_at),
            // issue #1587: the ceiling and the dependencies ride on every version row.
            ...readVersionMeta(v.maxServer, v.neoDependencies),
        }));
    return {
        name: entry.name,
        icon: text(entry.icon),
        docs: text(entry.docs),
        latest_version: isVersion(entry.version) ? pkgVersionId(entry.version) : (versions[0]?.version ?? ''),
        published_at: text(entry.released_at) ?? text(entry.pushed_at) ?? '',
        versions,
        neoTypes: readNeoTypes(entry.neoTypes),
        github: {
            organization: text(entry.github.organization) ?? '',
            repo: text(entry.github.repo) ?? '',
            full_name: entry.github.full_name,
            description: text(entry.description) ?? '',
            default_branch: text(entry.github.default_branch) ?? '',
            forks_count: entry.github.forks_count,
            homepage: text(entry.homepage),
            language: text(entry.github.language) ?? '',
            stargazers_count: entry.github.stargazers_count,
            license: entry.github.license && typeof entry.github.license === 'object' && text(entry.github.license.name) !== undefined ? entry.github.license : null,
        },
    };
};

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isHubEntry = (entry: any): entry is PkgHubEntry => isPkgName(entry?.name) && isText(entry.github?.full_name);

const fetchHubEntries = async (url: string): Promise<unknown[]> => {
    // AbortController, not Promise.race: racing a timer would leave the socket
    // open and the response still arriving in the background, so an offline
    // server would accumulate one hung request per keystroke.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HUB_FETCH_TIMEOUT_MS);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new PkgHubError(`Failed to fetch pkg hub: ${res.status}`, { kind: 'http', status: res.status });
        const json = await res.json();
        if (!Array.isArray(json)) throw new PkgHubError(`Malformed pkg hub payload at ${url}`, { kind: 'malformed', url });
        return json;
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Whether the server runs in experiment mode, asked now (issue #1584).
 *
 * The answer shares the ordering of the home and periodic login checks.
 * When the server does not answer — or not in time: the list waits for this — the last
 * stored value decides.
 */
const readExperimentMode = async (): Promise<boolean> => {
    const applyExperiment = beginExperimentCheck();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), HUB_FETCH_TIMEOUT_MS)));
    const res: any = await Promise.race([getLogin().catch(() => undefined), tooLate]);
    clearTimeout(timer);
    // `request` resolves a failed call with the error response (or the network
    // error) instead of rejecting, so only a body that says success is an answer.
    if (res?.success === true) applyExperiment(res.experimentMode === true);
    return isExperimentOn();
};

/**
 * Fetch package list from neo-pkg-hub — packages-all.json on an experiment-mode
 * server, packages.json otherwise (see the note at the top).
 *
 * Every catalog build comes through here (panel open, search, Refresh, after an
 * install/uninstall/start/stop), so the mode is asked once per build, and only
 * here: the local sources in `buildCatalog` never wait for it. While the failure
 * backoff is open neither the server nor the hub is asked.
 *
 * STILL REJECTS when the hub cannot be read — but rejection no longer means "the
 * catalog is empty". `buildCatalog` (components/side/AppStore/catalog.ts) treats this
 * leg as one settled source among three and renders the local archive + installed
 * packages without it. Callers must not fall back to clearing the list (issue #1452).
 *
 * @param onSource - Told which of the two lists is asked for, as soon as the server has
 *                   said its mode: known without the hub (issue #1587).
 */
export const fetchPkgHubList = async (onSource?: (url: string) => void): Promise<APP_INFO[]> => {
    if (isPkgHubBackedOff()) throw new PkgHubError(HUB_BACKOFF_MESSAGE, { kind: 'backoff' });
    const url = (await readExperimentMode()) ? PKG_HUB_ALL_URL : PKG_HUB_URL;
    onSource?.(url);
    const ask = ++hubAsk;
    let entries: unknown[];
    try {
        entries = await fetchHubEntries(url);
    } catch (e) {
        // Assume the host is unreachable and stop hammering it until the window closes.
        if (ask === hubAsk) hubBackoffUntil = Date.now() + HUB_FAILURE_BACKOFF_MS;
        throw e;
    }
    hubBackoffUntil = 0; // reachable again
    // One entry that cannot be used costs itself, not the whole hub.
    return entries.filter(isHubEntry).map(mapHubEntry);
};
/** Install & Uninstall pkg */
export const getCommandPkgs = (command: INSTALL | UNINSTALL, name: string) => {
    return request({
        method: 'GET',
        url: `/api/pkgs/${command}/${name}`,
    });
};
/** Get pkg Markdown (raw.github) */
export const getPkgMarkdown = async (aPath: string) => {
    const gitRawUrl = `https://raw.githubusercontent.com/${aPath}`;
    return await fetch(gitRawUrl).then((res) => res.text());
};
/** Get Pkg action */
export const getPkgAction = async (aPkgName: string, aAction: PKG_ACTION) => {
    return request({
        method: 'GET',
        url: `/api/pkgs/process/${aPkgName}/${aAction}`,
    });
};

// TYPES
export type INSTALL = 'install';
export type UNINSTALL = 'uninstall';
export type PKG_STATUS = 'EXACT' | 'POSSIBLE' | 'BROKEN';
export type PKG_ACTION = 'status' | 'start' | 'stop';
export type { APP_INFO, APP_GITHUB, GITHUB_LICENSE, StrayDirCard } from '@/extensions/jobTypes';
