import { discoverManagedPackages } from '@/extensions/discovery';
import type { DiscoveredJob } from '@/extensions/discovery';
import { MANAGED_SCAN_SUBJECT } from './archiveWarningState';
import { assertPackageSession, packageSession } from '@/extensions/packageSession';
// issue #1452 — App Store catalog assembly for online AND air-gapped servers.
//
// THE REGRESSION THIS FILE EXISTS TO FIX
// --------------------------------------
// The catalog used to be "the hub list, annotated with installed state". One
// `try { ... } catch { setPkgs({ possibles: [] }) }` meant a failed hub fetch
// emptied the panel — including the cards of packages that are installed and
// running right now. Those cards are the ONLY entry point to start / stop /
// uninstall, so an offline server lost all control over its own packages.
//
// The catalog is now the name-keyed union of three independent sources:
//
//   hub        raw.githubusercontent packages.json       — may be unreachable
//              (packages-all.json in experiment mode, see appStore.ts)
//   local      the archive zips, scanned server-side     — offline install source
//   installed  /public/{name}/ + package.json            — ground truth on disk
//
// The local leg is CACHED behind `fetchLocalCatalog` (it opens every zip
// on the server), so calling `buildCatalog` per keystroke costs one hub fetch and
// one /public listing, not a rescan. See the cache block in onpremCatalog.ts for
// who invalidates it.
//
// All three start together and each settles on its own, so ANY subset can fail
// and the remaining ones still produce a usable catalog. `buildCatalog` never
// rejects. The LOCAL legs land first — see `buildCatalog` for the two passes.
//
// The `installed` leg is a directory listing of a plain web root, so it is the
// one leg that can name things that are not packages. See `PKG_NAME_PREFIX`.
//
// Who owns what after the merge:
//   display metadata (description/icon/docs)            → hub wins, local fills in
//   installed_* flags                                   → /public + manifest ONLY
//   versions[]                                          → hub ∪ local
//
// Both refresh paths (AppStore/index.tsx debounce and usePkgCommand's
// post-command refresh) call this one function. Keeping a second inline copy of
// the merge is how the panel silently reverted to online-only behaviour after
// every install/uninstall.

import { declaresTheme } from '@/design-system/theme';
import { fetchPkgHubList, mapHubEntry, PkgHubError, type APP_GITHUB, type APP_INFO, type PkgHubEntry } from '@/api/repository/appStore';
import {
    emptyGithub,
    fetchLocalCatalog,
    type InstalledDirInfo,
    type LocalArchiveScanError,
} from '@/api/repository/onpremCatalog';
import { comparePkgVersions, type PkgVersionInfo } from '@/utils/version/utils';
import type { CatalogMode, CatalogStatus } from '@/recoil/appStore';
import { readManifest, type PkgManifest } from './pkgLifecycle';
import { listPublicDirs } from './pkgLifecycle/fsProbe';
import { installedMeta, installedVersionOf, manifestReadReason } from './pkgLifecycle/manifest';
import { classifyInstalledDir, isStrayRemovable, isStrayVerdict } from './strayDirs';

/** What the hub said, and which of its two lists said it (`fetchPkgHubList`). */
export interface HubAnswer {
    url?: string;
    pkgs: APP_INFO[];
}

export interface BuildCatalogOptions {
    /**
     * What the hub said last (issue #1587): the first pass starts from it, so what is
     * known does not shrink while the hub is being asked again. Used only if the same
     * list is asked for now — the experiment-mode one holds packages the other must
     * not offer.
     */
    lastHub?: HubAnswer;
    /**
     * Called ONCE, before the hub has answered, with what the server has NOW —
     * installed packages, archives, stray directories — over what the hub said last.
     * Optional: a caller that only wants the finished list leaves it out.
     */
    onLocal?: (local: LocalCatalogResult) => void;
}

/** The first landing of a build: everything known without waiting for the hub. */
export interface LocalCatalogResult {
    all: APP_INFO[];
    /** `lastHub` was left out: the server is shown the other hub list now, and that one has not been heard. */
    otherHubList: boolean;
    scanWarnings: LocalArchiveScanError[];
    /** See `CatalogResult.serverError`. */
    serverError?: string;
    /** The archives were read: a version that is not listed is not there. */
    archivesRead: boolean;
}

export interface CatalogResult {
    /** Every card: installed, archived here, hub-only, strays last. */
    all: APP_INFO[];
    /** What the hub said, for the next build's `lastHub`. Absent when it did not answer. */
    hub?: HubAnswer;
    /**
     * How this build got its hub data — see `CatalogMode`.
     *
     * `online` is decided by the fetch alone, never by `navigator.onLine`, which
     * describes the LAN and not whether raw.githubusercontent is reachable from
     * a closed network.
     */
    mode: CatalogMode;
    /** Failure message from the hub leg. Only ever set in `offline`. */
    hubError?: string;
    hubIssue?: CatalogStatus['hubIssue'];
    /**
     * Set when what is installed could not be read (issue #1587). `all` then calls every
     * package "not installed", which nobody knows: it must not be put on screen.
     */
    serverError?: string;
    /** Epoch ms of the last successful hub sync; survives later failures. */
    lastSyncAt?: number;
    /**
     * Problems with the ARCHIVE FILES the user put on the server for us to install
     * (issue #1452): an archive in a compression the server cannot open, a zip with
     * no root `package.json`, a name+version collision, an unreadable file.
     *
     * NOTHING ABOUT A `/public/` DIRECTORY IS IN HERE, and neither of the two
     * removals should be undone:
     *   * A HAND-UNPACKED PACKAGE is a CARD now, which can say more and can act.
     *     The same finding in two places is how a user ends up deleting a directory
     *     twice, or reading an accusation about one they just removed.
     *   * A `foreign` DIRECTORY (`stage/`) is ignored outright, by user decision.
     *     It is not ours to report on and the prefix rule cannot tell a deliberate
     *     work directory from a mistake — see rule 6 in `strayDirs.ts`.
     * What is left is exactly the set the user CAN act on, which is what keeps the
     * list worth reading.
     *
     * WHY THIS ONE LEG'S DIAGNOSTICS DO CROSS THE BOUNDARY, when the header of
     * `getLastArchiveScanErrors` says they deliberately do not: they are not
     * being folded into the CARDS (the thing that comment protects — a card is
     * still just a card). They ride alongside, on the result object, because a
     * module-scope side channel cannot re-render a React component: reading it
     * from a component gives whatever the last scan left behind and never
     * updates. `rebuildCatalog` puts this into `gCatalogScanWarnings`.
     *
     * ALWAYS AN ARRAY, never undefined — `[]` is "the scan found nothing wrong",
     * which is also what a scan that never ran reports, and both mean "say
     * nothing".
     */
    scanWarnings: LocalArchiveScanError[];
    // NO ARCHIVE PATHS HERE. A `versions[]` row whose origin is `local` is the
    // whole offline contract: it says the version is installable without the
    // network. WHICH zip backs it is re-decided server-side at install time by
    // the same scan that produced the row (pkgLifecycle/archiveScript.ts), so a
    // path never has to survive the round trip through the browser.
}

/**
 * Package directory naming convention under `/public/`.
 *
 * DO NOT DELETE THIS FILTER. `/public/` is a plain web root, not a package
 * registry: machbase-neo keeps its own working directories right next to the
 * installed packages. A real server lists
 *
 *   neo-pkg-llm-chat/  neo-pkg-opcua-client/  neo-pkg-replication/
 *   neo-pkg-vibe-analytics/  stage/
 *
 * where `stage` is a backend work directory and not a package at all. A package
 * directory is named after its repo and every package in the hub catalog is
 * `neo-pkg-*`, so the name prefix is the only signal available about a directory
 * we have never seen in any catalog.
 */
export const PKG_NAME_PREFIX = 'neo-pkg';

/** Whether a `/public/` directory name may be treated as an unknown package. */
export const isPkgDirName = (name: string): boolean => name.startsWith(PKG_NAME_PREFIX);

// Last time the hub actually answered. Module-scoped so an offline build can
// still report "synced 20 minutes ago" instead of nothing at all.
let lastManaged: { session: string; sequence: number; packages: Map<string, DiscoveredJob | null> } | undefined;
let discoverySequence = 0;
let lastHubSyncAt: number | undefined;

/** Test seam: forget the remembered sync time. */
export const resetCatalogSyncTime = () => {
    lastHubSyncAt = undefined;
};

const hubFailure = (reason: unknown): Pick<CatalogStatus, 'hubError' | 'hubIssue'> => {
    if (reason instanceof PkgHubError) return { hubError: reason.message, hubIssue: reason.issue };
    const message = reason instanceof Error && reason.message ? reason.message : String(reason ?? '');
    return message ? { hubError: message } : { hubError: 'pkg hub unreachable', hubIssue: { kind: 'unreachable' } };
};

/**
 * Build a card for an installed package out of its `/public/{name}/package.json`.
 *
 * package.json IS THE ONLY METADATA AN INSTALLED COPY HAS. The `onprem.json` this
 * used to read first does not exist in any archive and therefore never existed
 * under `/public/` either; `readManifest` is now the single reader.
 *
 * Routed through `mapHubEntry` like every other source so `description` ends up
 * at `github.description` — the search filter dereferences that unguarded, and a
 * hand-rolled mapper that leaves it undefined throws on the first keystroke.
 * `description` is optional in package.json (opcua-client / replication ship
 * without one) and there is no github block at all, so both are defaulted here.
 */
const cardFromEntry = (name: string, manifest: PkgManifest | null): APP_INFO =>
    mapHubEntry({
        name, // the /public/ directory name outranks whatever the file claims
        version: typeof manifest?.version === 'string' ? manifest.version : undefined,
        description: typeof manifest?.description === 'string' ? manifest.description : '',
        github: emptyGithub(),
    } as PkgHubEntry);

/**
 * A card for a `/public/` directory that holds an identifiable package NOBODY
 * installed through the App Store (issue #1452).
 *
 * NAMED AFTER THE PACKAGE, NOT THE DIRECTORY — the opposite of `cardFromEntry`,
 * and for the opposite reason. `cardFromEntry` describes a directory that IS the
 * install, so the directory name is the package's identity. Here the two disagree,
 * and the useful thing to show is what the tree actually contains
 * (`neo-pkg-opcua-client`, sitting in `neo-pkg-opcua-client-main/`). The directory
 * travels in `stray.dir`, which is what every filesystem-touching path uses.
 *
 * NO `versions[]`, ON PURPOSE. A version row is an offer to install, and this card
 * offers nothing: `mapHubEntry` would synthesize one from `version`, so it is
 * cleared afterwards. `latest_version` is kept for display only.
 *
 * NO `installed_frontend` EITHER — see the field's comment in appStore.ts.
 * `installed_icon` IS set, because the directory really does exist and really may
 * ship an icon; `item.tsx` reads it with `stray.dir` as the path segment.
 */
const strayCard = (dir: string, info: InstalledDirInfo, removable: boolean, duplicate: boolean, installedIcons?: Record<string, string>): APP_INFO => {
    const card = mapHubEntry({
        name: info.name,
        version: info.version,
        description: typeof info.description === 'string' ? info.description : '',
        github: emptyGithub(),
    } as PkgHubEntry);
    card.versions = [];
    card.installed_icon = installedIconOf(dir, installedIcons);
    card.stray = { dir, removable, duplicate };
    return card;
};

/**
 * hub ∪ local version rows, newest first — ONE ROW PER VERSION.
 *
 * A version both have is the archive's row: offline it is the only copy that can
 * be installed. Rows arrive with their id (`pkgVersionId`) and their origin already
 * on them, so a release tagged `v1.0.0` and an archive that says `1.0.0` meet here
 * — and nothing after this has to work out which of two rows was meant (issue #1587).
 */
export const mergeVersions = (hubVersions?: PkgVersionInfo[], localVersions?: PkgVersionInfo[]): PkgVersionInfo[] => {
    const byVersion = new Map<string, PkgVersionInfo>();
    for (const v of hubVersions ?? []) {
        // a repo with both a `v1.0.0` and a `1.0.0` tag: the one the hub lists first
        if (!byVersion.has(v.version)) byVersion.set(v.version, v);
    }
    for (const v of localVersions ?? []) {
        const hubRow = byVersion.get(v.version);
        const row: PkgVersionInfo = { ...v };
        // The local index is a packaging-time snapshot and frequently carries no
        // minServer. An empty one reads as "no constraint" downstream
        // (`isEligible`), so a blank local value must not erase the hub's real
        // constraint for the same version.
        if (!row.minServer && hubRow?.minServer) row.minServer = hubRow.minServer;
        if (!row.released_at && hubRow?.released_at) row.released_at = hubRow.released_at;
        // issue #1587 — same rule for the ceiling and the dependencies: an archive
        // scanned by an older server script carries neither, and its blank must not
        // erase what the hub knows about the same version. They are one reading of one
        // package.json, with `invalid` the verdict on it, so they are taken together: an
        // archive that states any of them speaks for itself.
        if (hubRow && !v.maxServer && !v.neoDependencies && !v.invalid) {
            if (hubRow.maxServer) row.maxServer = hubRow.maxServer;
            if (hubRow.neoDependencies) row.neoDependencies = hubRow.neoDependencies;
            if (hubRow.invalid) row.invalid = hubRow.invalid;
        }
        byVersion.set(v.version, row);
    }
    return [...byVersion.values()].sort((a, b) => {
        const c = comparePkgVersions(a.version, b.version);
        return c === null ? 0 : -c;
    });
};

/**
 * Fold one package's hub card and local card into the card that gets rendered.
 *
 * Display metadata comes from the hub when the hub knows the package, because
 * the hub is live and the archive's package.json is frozen at packaging time.
 *
 * `latest_version` is recomputed over the union — a local-only card's value is
 * merely "the newest version that happens to sit in the archive directory".
 */
export const mergeCards = (hub?: APP_INFO, local?: APP_INFO): APP_INFO => {
    const base = (hub ?? local) as APP_INFO;
    const github = { ...(local?.github ?? {}), ...(hub?.github ?? {}) } as APP_GITHUB;
    // A hub entry with a blank description should still show the local one
    // rather than an empty line, and the field must never be undefined: the
    // search filter calls `.toLowerCase()` on it directly.
    if (!github.description) github.description = local?.github?.description ?? hub?.github?.description ?? '';
    const versions = mergeVersions(hub?.versions, local?.versions);
    return {
        ...base,
        name: base.name,
        icon: hub?.icon ?? local?.icon,
        docs: hub?.docs ?? local?.docs,
        // issue #1587 — the hub's, like the rest of the display metadata; a package the
        // hub has no types for keeps what its archive says
        neoTypes: hub?.neoTypes ?? local?.neoTypes,
        published_at: hub?.published_at || local?.published_at || '',
        github,
        versions,
        latest_version: versions[0]?.version ?? hub?.latest_version ?? local?.latest_version ?? '',
    };
};

/** An installed package's package.json, or why it cannot be used. */
interface InstalledRead {
    manifest: PkgManifest | null;
    problem?: PkgVersionInfo['invalid'];
}

const readInstalled = (name: string): Promise<InstalledRead> =>
    readManifest(name).then(
        (manifest) => (manifest ? { manifest } : { manifest, problem: { field: 'manifest' as const } }),
        (e) => ({ manifest: null, problem: { field: 'manifest' as const, reason: manifestReadReason(e) } })
    );

/**
 * Installed-state fields, derived from `/public/{name}/package.json` alone —
 * plus the icon file name, which comes from the directory listing instead.
 *
 * `installedIcons` IS THE WHOLE MAP, NOT THIS PACKAGE'S ENTRY, on purpose: the
 * three-valued answer this field has to produce cannot be expressed by a lookup
 * done at the call site.
 *
 *   map given, key present  → 'icon.svg'   fetch exactly that
 *   map given, key ABSENT   → ''           the scan looked; there is no icon
 *   map `undefined`         → undefined    nothing is known; guess `icon.png`
 *
 * Passing `installedIcons?.[name]` in from outside would fold rows 2 and 3 into
 * one `undefined` and either resurrect the 404 or blank every icon. See
 * `getInstalledIcons` (onpremCatalog.ts) and `pkgIconSources`.
 */
const installedFields = ({ manifest, problem }: InstalledRead, name: string, installedIcons?: Record<string, string>): Partial<APP_INFO> => ({
    installed_frontend: true,
    // Empty string matches the historical `getInstalledVersion` fallback for a
    // missing/invalid manifest; `installed_packageService` stays undefined for
    // legacy manifests with no packageService block (read as managed=true).
    installed_version: installedVersionOf(manifest),
    installed_packageService: manifest?.packageService,
    installed_theme: declaresTheme(name, manifest),
    installed_icon: installedIconOf(name, installedIcons),
    // issue #1587: the installed copy's server range and dependencies.
    ...installedMeta(manifest),
    ...(problem ? { installed_invalid: problem, installed_needsUnread: true } : {}),
});

/**
 * `APP_INFO.installed_icon` for one installed package — the three-valued rule in
 * one place (issue #1452).
 *
 *   map given, key present → the file name  ('icon.svg')
 *   map given, key absent  → `''`           the scan looked; there is no icon
 *   no map                 → `undefined`    unknown; the icon chain guesses
 *
 * Exported because `usePkgCommand` has to apply the SAME rule when it refreshes
 * the open detail tab after an install: two spellings of it would let the list row
 * and the detail pane disagree about the very package that just changed.
 */
export const installedIconOf = (name: string, installedIcons?: Record<string, string>): string | undefined =>
    installedIcons ? (Object.prototype.hasOwnProperty.call(installedIcons, name) ? installedIcons[name] : '') : undefined;

/**
 * What one pass of {@link buildCatalog} merges. The hub list is the whole difference
 * between the two: its last answer on the first pass, this build's on the second.
 */
interface CatalogLegs {
    hubPkgs: APP_INFO[];
    localPkgs: APP_INFO[];
    installedNames: Set<string>;
    managed: Map<string, DiscoveredJob | null>;
    installedDirs: Record<string, InstalledDirInfo>;
    installedIcons: Record<string, string> | undefined;
    /** Memoised per build, so the two passes read each file once. */
    manifestOf: (name: string) => Promise<InstalledRead>;
}

/**
 * Backed by something on THIS server — an installed tree or an archive.
 *
 * These cards are listed FIRST, and that is what makes two passes safe: the hub's
 * cards can then only land below them, so the second pass never moves a card the
 * user is already reading (or about to click). The one thing it does push down is
 * the stray block, which is kept last on purpose (see `assembleCatalog`).
 */
const isLocalCard = (card: APP_INFO): boolean => !!card.installed_frontend || !!card.versions?.some((v) => v.origin.from === 'local');

/** One merge of whatever legs have answered so far. Never rejects. */
const assembleCatalog = async ({ hubPkgs, localPkgs, installedNames, managed, installedDirs, installedIcons, manifestOf }: CatalogLegs): Promise<APP_INFO[]> => {
    const hubByName = new Map<string, APP_INFO>();
    for (const pkg of hubPkgs) if (pkg?.name) hubByName.set(pkg.name, pkg);
    const localByName = new Map<string, APP_INFO>();
    for (const pkg of localPkgs) if (pkg?.name) localByName.set(pkg.name, pkg);

    const cards = new Map<string, APP_INFO>();
    for (const [name, hub] of hubByName) cards.set(name, mergeCards(hub, localByName.get(name)));
    for (const [name, local] of localByName) if (!cards.has(name)) cards.set(name, mergeCards(undefined, local));

    // Installed state is decided here and nowhere else: neither the hub nor the
    // archive index knows what is actually unpacked under /public/.
    const orphans: APP_INFO[] = [];
    // Cards for directories that were NEVER installed through the App Store, kept
    // apart from `cards` because that map is keyed by package name and a stray
    // shares its package's name — see `strayCard`.
    const strays: APP_INFO[] = [];
    await Promise.all(
        [...new Set([...installedNames, ...managed.keys()])].map(async (name) => {
            const known = cards.get(name);
            // WHAT IS THIS DIRECTORY? (issue #1452) One rule, in `strayDirs.ts`.
            // `!!known` is its first and strongest clause: a name the hub or the
            // local archive publishes is that package's install, whatever its
            // package.json says, so nothing below can reclassify it.
            let info: InstalledDirInfo | undefined = Object.prototype.hasOwnProperty.call(installedDirs, name) ? installedDirs[name] : undefined;
            // The scan did not say what this is, and no catalog lists it: its own
            // package.json does. Without it a clone counted as an install when the scan
            // failed, and Uninstall deleted it (issue #1587).
            if (!info && !known && !managed.has(name) && isPkgDirName(name)) {
                const { manifest } = await manifestOf(name);
                if (typeof manifest?.name === 'string') info = { name: manifest.name, version: installedVersionOf(manifest) };
            }
            const verdict = classifyInstalledDir(name, info, !!known || managed.has(name));
            if (verdict === 'foreign') {
                // `stage/` — a backend work directory that happens to contain a
                // package copy. IGNORED ENTIRELY: no card, and no warning either.
                //
                // It used to file a warning line. It does not any more, by user
                // decision, and the reasoning is worth keeping because the line
                // looks harmless: the directory is not the App Store's (we can
                // neither act on it nor say what deleting it would break), and the
                // only evidence against it is that its NAME does not start with the
                // package name inside it — which is exactly as true of a deliberate
                // work directory as of a mistake. An unactionable guess re-reported
                // on every catalog build is what teaches users to stop reading the
                // list that also carries the real archive problems.
                return;
            }
            if (isStrayVerdict(verdict)) {
                // An archive unpacked by hand, or a developer's clone. It gets a card
                // — `/public/` is served, so this tree's cgi-bin answers requests —
                // but NOT an installed one: `scripts.install` never ran, so there is
                // no service to start and nothing an uninstall script could undo.
                // `duplicate` is read off the SAME `/public/` listing: when the
                // package's proper directory is here too, both cards are rendered,
                // because both trees exist and both are served.
                const stray = info as InstalledDirInfo;
                strays.push(strayCard(name, stray, isStrayRemovable(verdict), installedNames.has(stray.name), installedIcons));
                return;
            }
            // THE ONLY PLACE THE NAMING CONVENTION IS CONSULTED. A directory that
            // no catalog has ever heard of only becomes a card when it is named
            // like a package — otherwise a server work directory such as `stage`
            // renders as an App Store card offering uninstall/stop controls for
            // something that is not a package.
            //
            // Scope is synthesis ONLY, never installed-state detection: `known`
            // is short-circuited above, so a package the hub or the local archive
            // knows about is annotated exactly as before even if it is one day
            // published under a name that does not start with `neo-pkg`.
            if (!known && !managed.has(name) && !isPkgDirName(name)) return;
            const installed = installedNames.has(name);
            const read = installed ? await manifestOf(name) : { manifest: null };
            const pendingJob = managed.get(name);
            const fields = {
                ...(installed ? installedFields(read, name, installedIcons) : { installed_frontend: false }),
                ...(pendingJob && { pendingJob }),
            };
            if (known) {
                Object.assign(known, fields);
                return;
            }
            // THE CORE OF THIS ISSUE: installed, but neither the hub (offline)
            // nor the archive directory (never had the zip, or it was cleaned up) can
            // describe it. Synthesize a card from `/public/{name}/package.json`
            // alone — an absent card means no uninstall and no stop control for a
            // package that is installed and possibly running.
            //
            // NO SECOND GATE ON the manifest. Requiring a readable package.json
            // here looks like cheap defence in depth and is not:
            //   * one failed request would drop the card of a running package, which is
            //     exactly the #1452 regression this file exists to prevent (the card
            //     says that its package.json could not be read instead).
            //   * uninstall does not need one: `scripts.uninstall` is best-effort
            //     and `rm -rf /work/public/{name}` always runs (uninstallFlow.ts).
            // So a `neo-pkg-*` directory with no manifest — a `pkg copy` that was
            // interrupted — is precisely the case that most needs a card to clean
            // itself up with. The prefix above already removes the real offender.
            const card = cardFromEntry(name, read.manifest);
            // A version row is an offer to install, and nobody offers this package:
            // no catalog lists it (as `strayCard`).
            card.versions = [];
            Object.assign(card, fields);
            orphans.push(card);
        })
    );
    // Promise.all resolves out of order — sort so the tail of the catalog is stable.
    for (const card of orphans.sort((a, b) => a.name.localeCompare(b.name))) cards.set(card.name, card);
    // Strays go LAST and stay out of `cards`: two of them can share a package name
    // with each other and with a real install (`neo-pkg-foo`, `neo-pkg-foo-main`,
    // `neo-pkg-foo-1.0.5`), so a name-keyed map would silently drop all but one.
    // Sorted by DIRECTORY, which is what distinguishes them on screen.
    const strayCards = strays.sort((a, b) => (a.stray?.dir ?? '').localeCompare(b.stray?.dir ?? ''));

    // THE ORDER, top to bottom (by user decision):
    //   1. installed        by name — what this server is running
    //   2. archived here    by name — installable from a file on this server
    //   3. hub-only         in the hub's own order
    //   4. strays           by directory — the cards with a problem go below
    //                       everything that works
    // 1 and 2 are both local, so neither moves when the hub's answer lands (see
    // `isLocalCard`); only the strays get pushed down by it.
    const all = [...cards.values()];
    const byName = (a: APP_INFO, b: APP_INFO) => a.name.localeCompare(b.name);
    const installed = all.filter((card) => !!card.installed_frontend).sort(byName);
    const archived = all.filter((card) => !card.installed_frontend && isLocalCard(card)).sort(byName);
    return [...installed, ...archived, ...all.filter((card) => !isLocalCard(card)), ...strayCards];
};

/**
 * Assemble the App Store catalog from every source that answers.
 *
 * NEVER REJECTS. Each leg degrades on its own: no hub → `mode: 'offline'` with the
 * local archive and the installed packages still listed; no archives on disk →
 * the plain hub catalog; no `/public/` listing → the directories the archive scan
 * read, and `serverError` when it did not answer either.
 *
 * TWO PASSES, LOCAL FIRST. All three legs start at once. As soon as the two LOCAL
 * ones (the archive scan and the `/public/` listing) have answered, the catalog
 * they produce goes to `onLocal`, with the hub's last answer under it (issue #1587 —
 * on the first build there is none); the hub's new answer is merged in after that and
 * returned. On a closed network the hub leg can hang until its abort
 * deadline, and the panel used to stay blank for that long — installed packages
 * included, although their controls never needed the hub.
 *
 * That wait is also the only thing the old `localOnly` policy file bought (it
 * skipped the hub leg outright). With local cards on screen first the wait is
 * invisible, so the hub is always asked and `mode` says whether it answered.
 */
export const buildCatalog = async ({ lastHub, onLocal }: BuildCatalogOptions = {}): Promise<CatalogResult> => {
    // All three legs start NOW. The hub promise is settled into a value up front so
    // nothing below can turn its failure into a rejection.
    const session = packageSession(), sequence = ++discoverySequence;
    const installedPromise = listPublicDirs();
    if (lastManaged?.session !== session) lastManaged = undefined;
    let discoveryWarning: LocalArchiveScanError | undefined;
    const managedPromise = discoverManagedPackages().then(packages => {
        if (packageSession() !== session) return new Map<string, DiscoveredJob | null>();
        if (!lastManaged || sequence > lastManaged.sequence) lastManaged = { session, sequence, packages };
        return lastManaged.packages;
    }).catch(error => {
        discoveryWarning = { archive: MANAGED_SCAN_SUBJECT, error: String(error?.message || error) };
        return packageSession() === session && lastManaged?.session === session ? lastManaged.packages : new Map<string, DiscoveredJob | null>();
    });
    let hubUrl: string | undefined;
    let sourceKnown: () => void = () => {};
    const source = new Promise<void>((resolve) => (sourceKnown = resolve));
    const hubPromise = fetchPkgHubList((url) => {
        hubUrl = url;
        sourceKnown();
    })
        .then(
            (pkgs) => ({ pkgs, hubError: undefined, hubIssue: undefined }),
            (reason) => ({ pkgs: undefined, ...hubFailure(reason) })
        )
        .finally(() => sourceKnown());

    // The local archive scan. A scan that throws (documented never-throw, but this
    // function promises never to reject) leaves all four at their defaults.
    let localPkgs: APP_INFO[] = [];
    // Icon file names of the installed copies, read by the same scan (issue #1452).
    // `undefined` all the way through when the scan did not answer — the icon chain
    // reads that as "unknown" and keeps its historical guess.
    let installedIcons: Record<string, string> | undefined;
    // What each `/public/` directory's own package.json says, plus whether it is a
    // git clone (issue #1452) — the input to `classifyInstalledDir`. Empty whenever
    // the scan did not say, and an empty map classifies every directory as
    // `unclaimed`, i.e. exactly the behaviour that predates stray cards.
    let installedDirs: Record<string, InstalledDirInfo> = {};
    // Per-file problems the SAME scan filed (issue #1452), carried out on the result
    // so a component can hold them in state — see `CatalogResult.scanWarnings`.
    let scanWarnings: LocalArchiveScanError[] = [];
    try {
        ({ pkgs: localPkgs, installedIcons, installedDirs, errors: scanWarnings } = await fetchLocalCatalog());
    } catch {
        /* no local archives — the other legs still answer */
    }
    // The listing, or — when that one request failed — the directories the scan found a
    // package.json in. (`installedIcons` is what a scan that answered always has.)
    const installedRead = (await installedPromise.catch(() => undefined)) ?? (installedIcons ? new Set(Object.keys(installedDirs)) : undefined);
    const serverError = installedRead ? undefined : 'what is installed on this server could not be read';
    const installedNames = installedRead ?? new Set<string>();

    const manifests = new Map<string, Promise<InstalledRead>>();
    const manifestOf = (name: string): Promise<InstalledRead> => {
        let pending = manifests.get(name);
        if (!pending) {
            pending = readInstalled(name);
            manifests.set(name, pending);
        }
        return pending;
    };
    const legs = { localPkgs, managed: await managedPromise, installedNames, installedDirs, installedIcons, manifestOf };
    assertPackageSession(session);
    if (discoveryWarning) scanWarnings = [...scanWarnings, discoveryWarning];

    // PASS 1 — what this server has now, over what the hub said last.
    if (onLocal) {
        // (which list applies is the server's own answer, so this does not wait for the hub)
        if (lastHub) await source;
        const otherHubList = !!lastHub && lastHub.url !== hubUrl;
        const all = await assembleCatalog({ ...legs, hubPkgs: lastHub && !otherHubList ? lastHub.pkgs : [] });
        assertPackageSession(session);
        try {
            onLocal({ all, otherHubList, scanWarnings, serverError, archivesRead: !!installedIcons });
        } catch {
            /* a throwing callback must not cost the caller the finished catalog */
        }
    }

    // PASS 2 — with whatever the hub said.
    const hub = await hubPromise;
    assertPackageSession(session);
    const mode: CatalogMode = hub.pkgs ? 'online' : 'offline';

    const all = await assembleCatalog({ ...legs, hubPkgs: hub.pkgs ?? [] });

    // `scanWarnings` is the ARCHIVE SCAN'S list and nothing else — passed straight
    // through, in the scan's own order. No `/public/` directory contributes to it:
    // a stray one has a card instead, and a `foreign` one is ignored (see the
    // verdict branch in `assembleCatalog`).
    assertPackageSession(session);
    if (hub.pkgs) lastHubSyncAt = Date.now();
    return { all, hub: hub.pkgs && { url: hubUrl, pkgs: hub.pkgs }, mode, hubError: hub.hubError, ...(hub.hubIssue && { hubIssue: hub.hubIssue }), lastSyncAt: lastHubSyncAt, scanWarnings, serverError };
};
