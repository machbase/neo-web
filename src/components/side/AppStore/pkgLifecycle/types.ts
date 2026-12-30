// Public types shared across the PKG lifecycle pipeline — plus the two string
// constants that are part of the `StepResult` contract rather than of any one
// module (see below).

import type { ManifestReadReason, PkgSource } from '@/utils/version/utils';

/** Why a directory removal was refused before any server call. */
export type StrayRemoveRefusal = 'unsafe_directory_name' | 'known_package_directory';

export type PkgIssue =
    | { kind: StrayRemoveRefusal; dir: string }
    | { kind: 'no-version'; name: string }
    | { kind: 'unexpected' | 'services-running' | 'hub-unreachable' | 'server-unread' }
    | { kind: 'shell-not-run'; command: string }
    | { kind: 'exit-code'; exit: string; diagnostic?: string }
    | { kind: 'copy-failed'; source: string; detail: StepFailure }
    | { kind: 'command-failed'; script: string; detail: StepFailure }
    | { kind: 'manifest-read'; detail: ManifestReadReason }
    | { kind: 'missing-script'; script: 'start' | 'stop' }
    | { kind: 'empty-copy'; source: string; path: string }
    | { kind: 'package-remains' | 'directory-remains' | 'archive-missing'; path: string }
    | { kind: 'script-no-output' | 'script-aborted' | 'script-failed' | 'script-error' }
    | { kind: 'shell-failed' | 'shell-error' }
    | { kind: 'archive-scan-failed' | 'incomplete-manifest' };

export interface StepFailure {
    needsRecovery?: boolean;
    /** An uninstall removed the files even though one of the steps failed. */
    gone?: true;
    /** Original diagnostic. Only browser checks provide structured details for display. */
    reason: string;
    issue?: PkgIssue;
}

export type LocalLogLine =
    | { kind: 'install' | 'update' | 'uninstall'; name: string }
    | { kind: 'read' | 'verify' | 'verify-removed' | 'extract-archive'; path: string }
    | { kind: 'extract' | 'merge'; name: string; version: string; path: string }
    | { kind: 'files-found' | 'files-missing' | 'directory-found' | 'directory-missing' | 'removed' | 'still-present' | 'unreadable' | 'nothing-running' }
    | { kind: 'failure' | 'error'; issue: PkgIssue };

export interface PackageLog {
    /** Preserve the diagnostic string for non-UI callers. Raw entries can contain multiple lines. */
    log: string;
    entries?: (string | LocalLogLine)[];
}

export type StepResult = PackageLog & ({ ok: true } | ({ ok: false } & StepFailure));

/**
 * The row prefix a server-side script uses to say "I failed, and here is why"
 * (issue #1452).
 *
 * WHY IT EXISTS: TQL answers `success: true` even for a script that threw, and
 * only the rows yielded BEFORE the throw come back — so a reason has to leave as
 * a ROW or not at all. `runScript` (script.ts) turns a row starting with this
 * prefix into `{ ok: false, reason }`; `failScript` (archiveScript.ts) is the one
 * writer. The full measurement is in the doc comment of `runScript`.
 *
 * WHY IT LIVES HERE, next to `StepResult`, and not in script.ts: the producer
 * (the script source) and the consumer (`runScript`) must agree on one spelling,
 * and this is the module both can import without either depending on the other.
 *
 * DELIBERATELY UNMISTAKABLE. A plain prefix (`ERROR:`, `failed:`) would collide
 * with a package's own log output, and the collision fails CLOSED — a healthy
 * install reported as a failure.
 */
export const SCRIPT_ERROR_SENTINEL = '__PKG_SCRIPT_ERROR__';

/**
 * What an empty row set means. With `success` useless as a signal (see above),
 * "the script printed literally nothing" is the only evidence left that it died
 * before reaching its first `$.yield`.
 */
export const SCRIPT_NO_OUTPUT_REASON = 'script produced no output (it likely threw before yielding)';

export interface PkgManifest {
    neoExtensions?: unknown;
    name?: string;
    version?: string;
    /**
     * issue #1452 — OPTIONAL. Both installed packages measured on a real server
     * (neo-pkg-opcua-client 1.0.8, neo-pkg-replication 1.0.6) ship without it, so
     * every consumer must default it rather than require it.
     */
    description?: string;
    /**
     * issue #1452 — the server floor, spelled `minServerVersion` HERE (package.json)
     * and `minServer` on the hub/card side (`PkgVersionInfo`). The rename happens
     * where the two meet: the archive scan in `api/repository/onpremCatalog.ts`.
     * Absent means "no constraint" — see `isEligible`.
     */
    minServerVersion?: string;
    /** issue #1587 — server ceiling (`8.9.x`, `8.9.3`); `maxServer` on the hub/card side. */
    maxServerVersion?: string;
    /** issue #1587 — other neo packages this one needs: name → semver range. */
    neoDependencies?: Record<string, string>;
    /** issue #1587 — what the package is: `app` and/or `library` (pkgTypes.ts). */
    neoTypes?: unknown;
    scripts?: {
        install?: unknown;
        uninstall?: unknown;
        start?: unknown;
        stop?: unknown;
    };
    packageService?: {
        managed: boolean;
        reason?: string;
    };
    /** A theme package's declaration (design-system/theme `parseThemeManifest`). */
    neoTheme?: unknown;
}

export interface ReleaseOptions {
    force?: boolean;
    /** Runs only after a managed update has checked the entire staged tree. */
    beforeMerge?: () => Promise<StepResult | undefined>;
}

export interface LifecycleContext {
    session?: string;
    job?: import('@/extensions/jobTypes').JobIdentity;
    releaseManifest?: PkgManifest;
    retryPublication?: boolean;
    regularRetry?: boolean;
    appName: string;
    /** Only the requested package may establish ownership from an old Hub receipt. */
    dependency?: boolean;
    /** Version displayed before an update or service command. */
    expectedVersion?: string;
    /** Version the user saw when confirming removal, including a directory scan result. */
    removalVersion?: string;
    fullName: string;
    // THE VERSION, as its source spells it (`PkgOrigin.ref`): the release tag, or what
    // the archive's package.json states. Set for install and update.
    // Appended as `@<tag>` to `pkg copy github.com/<full_name>` on the hub path,
    // and matched against every archive's root package.json on the local path
    // (`steps/archiveExtract.ts`).
    tag?: string;
    /**
     * issue #1452 — where the bytes for `tag` come from.
     *   'hub'    → `pkg copy github.com/<fullName>@<tag>`
     *   'local'  → find and extract the archive holding `<appName>@<tag>`
     * Read off the plan step (`PkgOrigin.from`), which has it from the catalog row.
     *
     * THE ONLY ROUTING INPUT the browser supplies, and it has to be: it is a UI
     * choice, not a fact about the server. There is deliberately no archive path
     * next to it — the server re-finds the zip from `appName` + `tag`.
     */
    source?: PkgSource;
    manifest?: PkgManifest;
    logs: string[];
    localLogs?: Map<number, LocalLogLine>;
    onProgress?: (label: string) => void;
}
