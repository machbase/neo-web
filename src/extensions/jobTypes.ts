import type { PkgVersionInfo, VersionMetaError } from '@/utils/version/utils';

export type JobAction = 'install' | 'update' | 'uninstall' | 'start' | 'stop';
export interface JobIdentity {
    installName: string;
    jobId: string;
    generation: string;
    owner: string;
    session?: string;
    action?: JobAction;
    registered?: boolean;
    removalVersion?: string;
}
export type RemovalPlan = 'ordinary' | 'no-hook' | 'hook';
export interface JobRecord extends JobIdentity {
    action: JobAction;
    stage: string;
    outcome: 'active' | 'pending_verification' | 'failed' | 'succeeded';
    startedAt: string;
    updatedAt: string;
    reason?: string;
    hookExitCode?: number | null;
    merge?: { previous: { hadStop: boolean; extension: boolean } };
    completedDependencyTargets?: string[];
    removalPlan?: RemovalPlan;
    markerConfirmed?: boolean;
}

export interface CorruptJob {
    installName: string;
    corrupt: true;
    reason: string;
    fingerprint?: string;
    blocked?: true;
    session?: string;
}

export type DiscoveredJob = JobRecord | CorruptJob;

export type CatalogMode = 'waiting' | 'online' | 'offline';

/** What the installed copy's own package.json says. */
export interface InstalledPkg {
    version: string;
    minServer?: string;
    maxServer?: string;
    neoDependencies?: Record<string, string>;
    invalid?: VersionMetaError;
    /** What it needs could not be read. Not the same as needing nothing. */
    needsUnread?: boolean;
}

export interface PlanPackage {
    pendingJob?: boolean;
    unpublished?: boolean;
    name: string;
    /** Every version that could be installed: hub ∪ the server's archives. */
    versions: PkgVersionInfo[];
    installed?: InstalledPkg;
    /** `owner/name` on GitHub. Only the hub says it, so an archive's package has none until then. */
    repo?: string;
}

export interface PlanState {
    serverVersion: string;
    /** What is known of the hub: `offline` rules its downloads out, `waiting` rules nothing out. */
    hub: CatalogMode;
    packages: Record<string, PlanPackage>;
    /** Archives on the server that hold the same version of a package as another one, by package: none of them is offered. */
    duplicates?: Record<string, string[]>;
}

/** `by` needs `range` of the package this is attached to. */
export interface Requirement {
    by: string;
    range: string;
}

/** The types a package can declare. A value outside this list is dropped where it is read. */
export const PKG_TYPES = ['app', 'library'] as const;
export type PkgType = (typeof PKG_TYPES)[number];

/** `neoTypes` as written → the known types in it, once each and in menu order; none → undefined. */
export function readNeoTypes(value: unknown): PkgType[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const known = PKG_TYPES.filter((t) => value.includes(t));
    return known.length > 0 ? known : undefined;
}

// INTERFACES
export interface APP_INFO {
    pendingJob?: DiscoveredJob;
    name: string;
    icon?: string;
    docs?: string;
    latest_version: string;
    published_at: string;
    github: APP_GITHUB;
    // issue #1369: per-version minServer map from the hub (or a synthesized
    // single element for the old single-version shape). Drives eligibility +
    // the version-selection picker.
    versions?: PkgVersionInfo[];
    installed_version?: string;
    installed_unpublished?: boolean;
    installed_frontend?: boolean;
    // issue #1587: what the INSTALLED copy's own package.json says — its server range
    // and the packages it needs. Set where `installed_version` is. These, not the
    // catalog rows, are what the reverse check and the card's status read: the hub
    // may no longer list the installed version at all.
    installed_minServer?: string;
    installed_maxServer?: string;
    installed_neoDependencies?: Record<string, string>;
    /** Why the installed package.json's `maxServerVersion` / `neoDependencies` cannot be read. */
    installed_invalid?: PkgVersionInfo['invalid'];
    /** Which packages the installed copy needs could not be read. `installed_invalid` alone may be about the server range. */
    installed_needsUnread?: boolean;
    // issue #1587: what the package is — `neoTypes`, known values only (pkgTypes.ts). The
    // catalog's (hub entry, or the newest server archive) and the installed copy's own;
    // `typesOf` reads the installed one first. Undefined: "Unspecified".
    neoTypes?: PkgType[];
    installed_neoTypes?: PkgType[];
    // Mirror of manifest.packageService — only populated for installed packages
    // by `pkgsSearch` (index.tsx) and post-command refresh (usePkgCommand.ts),
    // which read /public/{name}/package.json. Hub entries (fetchPkgHubList) and
    // not-installed packages leave this undefined. Consumed by item.tsx /
    // info.tsx to decide between the RunSwitch and the ServiceSummaryChip.
    installed_packageService?: { managed: boolean; reason?: string };
    // The installed copy declares `neoTheme` (a theme package): it has no service, so the card
    // shows no run switch. Set where installed_packageService is.
    installed_theme?: boolean;
    // issue #1452: FILE NAME of the icon shipped by the installed copy, e.g.
    // `icon.svg` — read off the server by the archive scan, never guessed from the
    // package name. Three-valued, exactly like the scan field it comes from
    // (`getInstalledIcons` in onpremCatalog.ts):
    //   'icon.svg'  → `/public/{name}/icon.svg`
    //   ''          → the scan looked and this package ships NO icon (no request)
    //   undefined   → not known (not installed, or no scan) → the `icon.png` guess
    // Consumed by item.tsx / info.tsx, which pass it to `PkgIcon`.
    installed_icon?: string;
    /**
     * issue #1452 — THIS CARD IS NOT AN INSTALL. Set only on the cards
     * `buildCatalog` synthesizes for a `/public/` directory that holds an
     * identifiable package which was never installed through the App Store (an
     * archive somebody unpacked by hand, or a developer's clone).
     *
     * `installed_frontend` IS DELIBERATELY LEFT UNSET on these. It drives
     * Uninstall / Start / Stop / Update everywhere in the panel, and none of those
     * mean anything for a tree whose `scripts.install` never ran — offering them
     * would be a lie about the server's state. `item.tsx` keys off THIS field to
     * render the stripped-down card instead.
     *
     * The rule that produces it lives in `strayDirs.ts`; see that file for why a
     * hand-unpacked copy is a live unmanaged backend and not a leftover.
     */
    stray?: StrayDirCard;
}

/** The `/public/` directory behind a stray card (issue #1452). */
export interface StrayDirCard {
    /**
     * The DIRECTORY name, which is NOT `APP_INFO.name` (that is what the package
     * calls itself). Everything about this card that touches the filesystem — the
     * path shown to the user, the icon lookup, the removal — must use this.
     */
    dir: string;
    /**
     * May the card offer `Remove directory`? False for a git clone and for any
     * directory whose `.git` state could not be established.
     */
    removable: boolean;
    /**
     * A properly installed copy of the SAME package exists as well.
     *
     * Both cards are rendered when this is true, and both are correct: the two
     * trees are both on disk and both served. Merging them would leave the user
     * unable to tell which directory a button acts on.
     */
    duplicate: boolean;
}
export interface APP_GITHUB {
    organization: string;
    repo: string;
    full_name: string;
    description: string;
    default_branch: string;
    forks_count: number;
    homepage?: string;
    language: string;
    stargazers_count: number;
    license: GITHUB_LICENSE | null;
}
export interface GITHUB_LICENSE {
    key: string;
    name: string;
    node_id: string;
    spdx_id: string;
    url: string;
}
