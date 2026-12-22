import { coerce as semverCoerce, compare as semverCompare, satisfies as semverSatisfies, valid as semverValid, validRange as semverValidRange } from 'semver';
import { E_VERSIONED_EXTENSION, NEWEST_VERSION, VERSION_PATTERN, VersionChangeReason, VERSIONED_EXTENSION_TYPE } from './constants';
import { findUnitById, UNITS } from '@/utils/Chart/AxisConstants';

// NOTE: We intentionally import from the 'semver' main namespace (not 'semver/functions/compare')
// because the repo currently resolves a transitive semver@6.3.1 at runtime, which does not expose
// the v7-style sub-path entry points. The main namespace exports work for both v6 and v7, so we
// keep this form for portability. Once the lockfile is regenerated and semver@7 is hoisted to the
// top level, callers may switch to sub-path imports for smaller bundles.

/**
 * Validates if a version string follows semantic versioning format (x.y.z)
 * @param version - Version string to validate
 * @returns true if valid semantic version format, false otherwise
 */
export function isValidVersion(version: string): boolean {
    return VERSION_PATTERN.test(version);
}

/**
 * Compares two version strings
 * @param v1 - First version string
 * @param v2 - Second version string
 * @returns -1 if v1 < v2, 0 if v1 == v2, 1 if v1 > v2
 */
export function compareVersions(v1: string, v2: string): -1 | 0 | 1 {
    // Validate both versions
    if (!isValidVersion(v1) || !isValidVersion(v2)) return 0;

    const parts1 = v1.split('.').map(Number);
    const parts2 = v2.split('.').map(Number);

    for (let i = 0; i < 3; i++) {
        if (parts1[i] > parts2[i]) return 1;
        if (parts1[i] < parts2[i]) return -1;
    }

    return 0;
}

/**
 * Determines the version change reason by comparing two versions
 * @param fromVersion - Original version
 * @param toVersion - Target version
 * @returns VersionChangeReason enum indicating the type of change
 */
export function getVersionChangeReason(fromVersion: string, toVersion: string): VersionChangeReason {
    if (!isValidVersion(fromVersion) || !isValidVersion(toVersion)) {
        return VersionChangeReason.PATCH;
    }

    const [major1, minor1, patch1] = fromVersion.split('.').map(Number);
    const [major2, minor2, patch2] = toVersion.split('.').map(Number);

    if (major2 > major1) return VersionChangeReason.MAJOR;
    if (minor2 > minor1) return VersionChangeReason.MINOR;
    if (patch2 > patch1) return VersionChangeReason.PATCH;
    return VersionChangeReason.PATCH;
}

/**
 * Gets the default version for a file based on its extension
 * @param extension - File extension (e.g., 'sql', 'dsh')
 * @returns Default version string
 */
export function getDefaultVersionForExtension(extension: VERSIONED_EXTENSION_TYPE): string {
    // Currently all extensions use the same default version
    // This can be customized per extension if needed in the future
    return NEWEST_VERSION[extension?.toUpperCase() as VERSIONED_EXTENSION_TYPE];
}

/**
 * Migrate To Newest version
 * @param panel
 * @param fromVersion
 * @returns
 */
export function migrateToNewest(extension: VERSIONED_EXTENSION_TYPE, fromVersion: string, panel: any): any {
    let migratedPanel = JSON.parse(JSON.stringify(panel));

    switch (extension?.toUpperCase()) {
        case E_VERSIONED_EXTENSION.DSH:
            if (compareVersions(fromVersion, NEWEST_VERSION.DSH) < 0) migratedPanel = dshMig(migratedPanel);
            break;
        case E_VERSIONED_EXTENSION.TAZ:
            if (compareVersions(fromVersion, NEWEST_VERSION.TAZ) < 0) migratedPanel = tazMig(migratedPanel);
            break;
        case E_VERSIONED_EXTENSION.WRK:
            if (compareVersions(fromVersion, NEWEST_VERSION.WRK) < 0) migratedPanel = wrkMig(migratedPanel);
            break;
        case E_VERSIONED_EXTENSION.TQL:
            if (compareVersions(fromVersion, NEWEST_VERSION.TQL) < 0) migratedPanel = tqlMig(migratedPanel);
            break;
        case E_VERSIONED_EXTENSION.SQL:
            if (compareVersions(fromVersion, NEWEST_VERSION.SQL) < 0) migratedPanel = sqlMig(migratedPanel);
            break;
    }
    return migratedPanel;
}

/**
 * A free-text unit from before 1.0.1 as the unit object later versions read. A unit of the current
 * list with the same suffix and scale is used as is (the editor can then show it); anything else keeps
 * its text and scale as a plain suffix unit.
 */
function legacyUnit(aSuffix: unknown, aScale = 1): any {
    const sSuffix = typeof aSuffix === 'string' ? aSuffix : '';
    // Nothing to carry: an empty unit stays as it was saved.
    if (!sSuffix && aScale === 1) return aSuffix;
    const sListed = UNITS.flatMap((aGroup) => aGroup.items ?? []).find((aItem) => aItem.suffix === sSuffix && aItem.sourceScale === aScale && (aItem.outFormat === 'percent' || aItem.outFormat === 'temperature'));
    return sListed ?? { suffix: sSuffix, sourceScale: aScale };
}

/** An axis `label` from before 1.0.1 ({ name, unit, squared, … }) as a unit object. */
function legacyAxisUnit(aLabel: any): any {
    if (aLabel?.name === 'byte') return findUnitById(String(aLabel?.key ?? '').includes('IEC') ? 'bytes_IEC' : 'bytes_SI');
    return legacyUnit(aLabel?.unit, Math.pow(10, Number(aLabel?.squared) || 0));
}

/**
 * Panels before 1.0.1 kept units as free text — axis `label.unit` (with a power-of-ten `squared`), the
 * tooltip unit and the Gauge / Liquid fill / Text unit — and Gauge decimals in `gaugeValueLimit`. The
 * editor stamps the current version on every Apply and Save, and from then on those are read from the
 * unit objects instead, so a legacy panel saved without a single change lost its units (#1563). They
 * are carried over here; a unit already chosen in the editor is kept.
 */
function dshMig(panel: any) {
    const sMigrateAxes = (aAxes: any) =>
        Array.isArray(aAxes)
            ? aAxes.map((aAxis: any) => {
                  const sUnit = aAxis && !aAxis.unit && aAxis.label ? legacyAxisUnit(aAxis.label) : undefined;
                  return sUnit && typeof sUnit === 'object' ? { ...aAxis, unit: sUnit } : aAxis;
              })
            : aAxes;
    panel.yAxisOptions = sMigrateAxes(panel.yAxisOptions);
    panel.xAxisOptions = sMigrateAxes(panel.xAxisOptions);
    if (panel.commonOptions && typeof panel.commonOptions.tooltipUnit !== 'object') panel.commonOptions.tooltipUnit = legacyUnit(panel.commonOptions.tooltipUnit);
    if (panel.chartOptions && 'unit' in panel.chartOptions && typeof panel.chartOptions.unit !== 'object') panel.chartOptions.unit = legacyUnit(panel.chartOptions.unit);
    if (panel.type === 'Gauge' && panel.chartOptions && panel.chartOptions.gaugeValueLimit !== undefined) panel.chartOptions.digit = panel.chartOptions.gaugeValueLimit;
    return panel;
}

function tazMig(panel: any) {
    return panel;
}

function wrkMig(panel: any) {
    return panel;
}

function tqlMig(panel: any) {
    return panel;
}

function sqlMig(panel: any) {
    return panel;
}

/** A dashboard panel as the editor writes it: migrated from its own version, stamped with the current one. */
export function upgradeDashboardPanel(panel: any): any {
    const sPanel = migrateToNewest(E_VERSIONED_EXTENSION.DSH, getVersionByKey(panel), panel);
    sPanel.version = getDefaultVersionForExtension(E_VERSIONED_EXTENSION.DSH);
    return sPanel;
}

/**
 * Gets version from object by key, returns default version if key not found
 * @param versionObject - Object containing version keys and values
 * @param defaultVersion - Default version to return if key not found (defaults to DEFAULT)
 * @returns Version value if key exists, otherwise default version
 */
export function getVersionByKey(versionObject: Record<string, string>, defaultVersion: string = NEWEST_VERSION.DEFAULT): string {
    // Return the value if key exists, otherwise return default version
    return versionObject?.['version'] || defaultVersion;
}

/**
 * Normalizes a package version string to a canonical SemVer form.
 * Trims whitespace, strips a leading `v`, and validates with semver.valid().
 *
 * Used by AppStore PKG update-badge logic. Do NOT use this for dashboard panel
 * migration version comparisons (those rely on the strict 3-segment x.y.z pattern
 * from `VERSION_PATTERN` — see `isValidVersion` / `compareVersions`).
 *
 * @param v - Raw version string (may include leading `v`, prerelease, build metadata)
 * @returns Canonical SemVer string, or null if input is empty, undefined, or non-SemVer
 */
export function normalizePkgVersion(v: string): string | null {
    if (v === undefined || v === null) return null;
    const trimmed = String(v).trim();
    if (trimmed.length === 0) return null;
    const stripped = trimmed.startsWith('v') || trimmed.startsWith('V') ? trimmed.slice(1) : trimmed;
    return semverValid(stripped);
}

/**
 * Compares two package versions using full SemVer precedence (including prerelease
 * ordering and build-metadata ignoring per SemVer §11).
 *
 * AppStore PKG version comparison only. For dashboard panel migration, use
 * `compareVersions` from this same file (which enforces strict x.y.z and returns
 * 0 for invalid inputs rather than null).
 *
 * @param installed - Currently installed package version
 * @param latest - Latest available package version
 * @returns -1 if installed < latest, 0 if equal, 1 if installed > latest, or null
 *          if either argument is not a valid SemVer string
 */
export function comparePkgVersions(installed: string, latest: string): -1 | 0 | 1 | null {
    const normInstalled = normalizePkgVersion(installed);
    const normLatest = normalizePkgVersion(latest);
    if (normInstalled === null || normLatest === null) return null;
    return semverCompare(normInstalled, normLatest) as -1 | 0 | 1;
}

// Module-scoped dedup guard so the same (pkg, installed, latest) tuple does not
// flood the console when multiple AppStore components inspect the same package.
const __warnedPkgVersionKeys = new Set<string>();

/**
 * Emits a single console.warn per unique (pkgName, installed, latest) tuple when
 * AppStore decides to hide the update badge because the version strings are not
 * SemVer-comparable. Importing this helper from a single shared module ensures
 * `item.tsx` and `info.tsx` (and any future caller) share one dedup set instead
 * of warning twice for the same package.
 *
 * @param pkgName - Package name for the log line
 * @param installed - Raw installed version string (as observed from package metadata)
 * @param latest - Raw latest version string (as observed from release feed)
 */
export function warnOncePkgVersion(pkgName: string, installed: string, latest: string): void {
    const key = `${pkgName}|${installed}|${latest}`;
    if (__warnedPkgVersionKeys.has(key)) return;
    __warnedPkgVersionKeys.add(key);
    // eslint-disable-next-line no-console
}

/**
 * Strips a single leading `v` (or `V`) from a version string for display purposes.
 * The AppStore UI prepends its own `v` prefix, so we must avoid double-prefixing
 * when the package metadata itself already carries one (e.g. `"v1.0.4-rc.1"`).
 *
 * This is a *display* helper only — it does not validate SemVer and works with any
 * input (returns empty string for null/undefined). For comparison or normalization,
 * use `normalizePkgVersion` / `comparePkgVersions` instead.
 *
 * @param v - Raw version string from package metadata
 * @returns Version string with leading `v`/`V` removed; empty string if v is falsy
 */
export function stripVPrefix(v: string | undefined | null): string {
    if (!v) return '';
    return String(v).replace(/^v/i, '');
}

/**
 * WHICH VERSION IS THIS (issue #1587). `v1.0.0` (a release tag) and `1.0.0` (the
 * package.json behind it) are one version, so they are one id: the text without
 * surrounding space and without the `v` in front of a number.
 *
 * A row is given its id where it is read (`mapHubEntry`, `buildLocalCatalog`), and from
 * there on a version is looked up by id and by nothing else. Order is another question
 * (`comparePkgVersions`): `1.0.0+a` and `1.0.0+b` rank equal and are two versions.
 *
 * The server-side scripts have the same function in their own language
 * (`versionId` in pkgLifecycle/archiveScript.ts); a test runs both on one table.
 */
export function pkgVersionId(raw: string): string {
    return raw.trim().replace(/^v(\d)/i, '$1');
}

// ---------------------------------------------------------------------------
// minServer eligibility (issue #1369) — neo-pkg-hub `versions[]` consumer side.
// A package version V is *eligible* when `V.minServer <= current server version`.
// All comparisons go through normalizePkgVersion/semver (prerelease-aware), NOT
// the strict VERSION_PATTERN used for dashboard panels.
// ---------------------------------------------------------------------------

/** Where a version's bytes come from: the hub's GitHub release, or an archive on this server. */
export type PkgSource = 'hub' | 'local';

export interface PkgOrigin {
    from: PkgSource;
    /**
     * What THAT source calls this version, as it spells it: the release tag GitHub is
     * asked for, or the version the archive's package.json states.
     */
    ref: string;
}

export type ManifestReadReason = string | { kind: 'no-answer'; seconds?: number };

/** Keep local validation data separate from plain diagnostics supplied by a catalog. */
export type VersionMetaIssue =
    | { field: 'maxServerVersion'; value?: string }
    | { field: 'neoDependencies' }
    | { field: 'manifest'; reason?: ManifestReadReason }
    | { field: 'dependencyName'; name: string }
    | { field: 'dependencyRange'; name: string; range: string };

export type VersionMetaError = VersionMetaIssue | string;

/** One version a package can be installed at — one per version, whatever its sources call it. */
export interface PkgVersionInfo {
    /** `pkgVersionId` of the source's spelling. */
    version: string;
    /** issue #1452 — carried on the row, so an install never looks its source up again. */
    origin: PkgOrigin;
    minServer: string;
    released_at?: string;
    /**
     * issue #1587 — server ceiling, `maxServerVersion` in package.json. Inclusive, and
     * an x-range covers every patch: `8.9.x` (or `8.9`) admits 8.9.0 … 8.9.n. Absent
     * means no ceiling.
     */
    maxServer?: string;
    /** issue #1587 — the other neo packages this version needs: name → semver range. */
    neoDependencies?: Record<string, string>;
    /**
     * issue #1587 — set when `maxServerVersion` or `neoDependencies` cannot be read.
     * Such a version is never offered for install; this is the reason shown instead.
     */
    invalid?: VersionMetaError;
}

export type PkgVersionState = 'default' | 'current' | 'belowCurrent' | 'eligible' | 'ineligible';

/** A `versions[]` row annotated with its eligibility/selection state for the picker UI. */
export interface PkgVersionRow extends PkgVersionInfo {
    eligible: boolean;
    state: PkgVersionState;
    /** True when the user may click this row to install/update to it. */
    selectable: boolean;
}

export interface PkgEligibility {
    /** All versions, sorted newest-first, annotated with state. */
    rows: PkgVersionRow[];
    /** Latest eligible version — default install target. */
    defaultInstall?: string;
    /** Latest eligible version newer than the installed one — default update target. */
    defaultUpdate?: string;
    /** True when the installed version's minServer exceeds the current server
     * version (e.g. after a server downgrade). */
    isIncompatible: boolean;
    /** minServer of the installed version, if it appears in versions[]. */
    installedMinServer?: string;
}

/** A floor written short, the way a ceiling may be (`maxServerRange`): `9`, `9.1` and `9.1.x` start at 9.0.0, 9.1.0 and 9.1.0. */
const shortFloor = (minServer: string): string | null => {
    const m = /^v?(\d+)(?:\.(\d+|[xX*]))?(?:\.[xX*])?$/.exec(String(minServer ?? '').trim());
    return m && semverValid(`${m[1]}.${/^\d/.test(m[2] ?? '') ? m[2] : 0}.0`);
};

/**
 * Whether a package version requiring `minServer` may run on `serverVersion`.
 * Returns true (gate open) when minServer is empty/non-SemVer (transition-window
 * old single-version shape carries no constraint) or when serverVersion is
 * unknown/non-SemVer (don't block installs on an unparseable server string).
 */
export function isEligible(minServer: string, serverVersion: string): boolean {
    const normMin = normalizePkgVersion(minServer) ?? shortFloor(minServer);
    if (normMin === null) return true; // no/old-shape constraint → eligible
    // The server version may carry a -snapshot/-dev/-rc prerelease (e.g. "8.5.4-snapshot").
    // A pre-release build of X should still satisfy a package requiring server X, so compare
    // against the server's release base — `coerce` drops the prerelease/build and the leading
    // `v` — rather than strict semver where "8.5.4-snapshot" < "8.5.4". The minServer keeps
    // its exact precedence.
    const coercedServer = semverCoerce(String(serverVersion ?? '').trim());
    if (coercedServer === null) return true; // unknown / non-semver server → don't block
    return semverCompare(normMin, coercedServer.version) <= 0; // minServer <= server(release base)
}

// ---------------------------------------------------------------------------
// Server range and package dependencies (issue #1587). A version declares a floor
// (`minServerVersion`, read by `isEligible` exactly as before) and now a ceiling
// (`maxServerVersion`) and the neo packages it needs (`neoDependencies`).
// ---------------------------------------------------------------------------

/** Where the server stands against one version's server range. */
export type ServerFit = 'ok' | 'below' | 'above' | 'invalid';

/**
 * `maxServerVersion` as a semver range: `'<=8.9.x'`, `''` when there is no ceiling,
 * `null` when the value is not a version or an x-range (`8.9.3`, `8.9.x`, `8.9`, `8.x`).
 * Operators are refused on purpose: `<9` would silently become `<=<9`.
 */
export function maxServerRange(maxServer?: string): string | null {
    const raw = String(maxServer ?? '')
        .trim()
        .replace(/^v/i, '');
    if (!raw) return '';
    if (!/^\d+(\.(\d+|[xX*]))?(\.(\d+|[xX*]))?$/.test(raw)) return null;
    return semverValidRange(`<=${raw}`) ? `<=${raw}` : null;
}

/**
 * Whether one package version runs on `serverVersion`.
 *
 * The floor keeps the `isEligible` rules (an unreadable floor is no constraint). The
 * server is compared on its release base, so `8.7.3-snapshot` counts as 8.7.3 for the
 * ceiling as well, and an unreadable server version blocks nothing.
 */
export function serverFit(minServer: string | undefined, maxServer: string | undefined, serverVersion: string): ServerFit {
    const max = maxServerRange(maxServer);
    if (max === null) return 'invalid';
    if (!isEligible(minServer ?? '', serverVersion)) return 'below';
    if (!max) return 'ok';
    const server = semverCoerce(String(serverVersion ?? '').trim());
    if (server === null) return 'ok';
    return semverSatisfies(server.version, max) ? 'ok' : 'above';
}

/**
 * Whether a name can be a package's. Packages are looked up by name in plain objects, where
 * `constructor` and the like are always "there" (issue #1587).
 */
export const isPkgName = (name: unknown): name is string => typeof name === 'string' && name !== '' && !(name in {});

/** `neoDependencies` checked: the map, or why it cannot be used. Absent is an empty map. */
export function readNeoDependencies(value: unknown): { deps: Record<string, string> } | { error: VersionMetaIssue } {
    if (value === undefined || value === null) return { deps: {} };
    if (typeof value !== 'object' || Array.isArray(value)) return { error: { field: 'neoDependencies' } };
    const deps: Record<string, string> = {};
    for (const [name, range] of Object.entries(value as Record<string, unknown>)) {
        if (!isPkgName(name)) return { error: { field: 'dependencyName', name } };
        if (typeof range !== 'string' || semverValidRange(range.trim()) === null) {
            return { error: { field: 'dependencyRange', name, range: String(range) } };
        }
        deps[name] = range.trim();
    }
    return { deps };
}

/**
 * The issue #1587 fields of one version, read from whatever the source carries
 * (hub `versions[]` row, archive scan record, installed package.json). Unreadable
 * values are reported in `invalid`, never dropped silently.
 */
export function readVersionMeta(maxServer: unknown, neoDependencies: unknown): Pick<PkgVersionInfo, 'maxServer' | 'neoDependencies' | 'invalid'> {
    const meta: Pick<PkgVersionInfo, 'maxServer' | 'neoDependencies' | 'invalid'> = {};
    if (typeof maxServer === 'string' && maxServer.trim()) {
        meta.maxServer = maxServer.trim();
        if (maxServerRange(meta.maxServer) === null) meta.invalid = { field: 'maxServerVersion', value: meta.maxServer };
    } else if (maxServer !== undefined && maxServer !== null && maxServer !== '') {
        meta.invalid = { field: 'maxServerVersion' };
    }
    const deps = readNeoDependencies(neoDependencies);
    if ('error' in deps) meta.invalid = meta.invalid ?? deps.error;
    else if (Object.keys(deps.deps).length > 0) meta.neoDependencies = deps.deps;
    return meta;
}

/**
 * Whether `version` satisfies a `neoDependencies` range. A prerelease counts wherever
 * its version falls (npm's `includePrerelease`): a `3.3.3-dev` build satisfies `^3.3.0`
 * instead of being refused for carrying a tag.
 */
export function satisfiesPkgRange(version: string, range: string): boolean {
    const v = normalizePkgVersion(version);
    if (v === null) return false;
    return semverSatisfies(v, range, { includePrerelease: true });
}

/**
 * Classifies a package's `versions[]` against the current server version and the
 * installed version, producing per-row state + the default install/update targets.
 *
 * Mode is inferred from `installedVersion`: present ⇒ update classification
 * (current / below-current / upgrade), absent ⇒ install classification.
 */
export function computeEligibility(versions: PkgVersionInfo[], serverVersion: string, installedVersion?: string): PkgEligibility {
    const list = Array.isArray(versions) ? versions : [];
    // Sort newest-first (non-comparable pairs keep stable order via 0).
    const sorted = [...list].sort((a, b) => {
        const c = comparePkgVersions(a.version, b.version);
        return c === null ? 0 : (-c as -1 | 0 | 1);
    });

    // Which row is installed is a question of identity; what is newer or older, of rank.
    const installedId = installedVersion ? pkgVersionId(installedVersion) : undefined;

    // issue #1587: the ceiling and unreadable metadata exclude a version just like the floor.
    const fits = (v: PkgVersionInfo) => !v.invalid && serverFit(v.minServer, v.maxServer, serverVersion) === 'ok';

    let defaultInstall: string | undefined;
    let defaultUpdate: string | undefined;
    for (const v of sorted) {
        if (!fits(v)) continue;
        if (defaultInstall === undefined) defaultInstall = v.version;
        if (installedVersion && defaultUpdate === undefined && comparePkgVersions(installedVersion, v.version) === -1) {
            defaultUpdate = v.version;
        }
    }

    const rows: PkgVersionRow[] = sorted.map((v) => {
        const eligible = fits(v);
        const cmp = installedVersion ? comparePkgVersions(installedVersion, v.version) : null;
        let state: PkgVersionState;
        let selectable: boolean;
        if (v.version === installedId) {
            state = 'current'; // installed version itself — shown even if now ineligible
            selectable = false;
        } else if (!eligible) {
            state = 'ineligible';
            selectable = false;
        } else if (installedVersion) {
            if (cmp === 1) {
                state = 'belowCurrent'; // downgrade — unsupported
                selectable = false;
            } else {
                state = v.version === defaultUpdate ? 'default' : 'eligible';
                selectable = true;
            }
        } else {
            state = v.version === defaultInstall ? 'default' : 'eligible';
            selectable = true;
        }
        return { ...v, eligible, state, selectable };
    });

    let isIncompatible = false;
    let installedMinServer: string | undefined;
    if (installedVersion) {
        const installedRow = list.find((v) => v.version === installedId);
        if (installedRow) {
            installedMinServer = installedRow.minServer;
            isIncompatible = serverFit(installedRow.minServer, installedRow.maxServer, serverVersion) !== 'ok';
        }
    }

    return { rows, defaultInstall, defaultUpdate, isIncompatible, installedMinServer };
}

// ---------------------------------------------------------------------------
// Offline (air-gapped) gating (issue #1452) — POST-PROCESSING over the result of
// `computeEligibility`, deliberately NOT baked into it.
//
// `computeEligibility` answers one question only: "may this version run on this
// server?" (the minServer contract of #1369). Reachability of the download
// source is an orthogonal axis and belongs to whoever knows the catalog status,
// so it is layered on top instead of adding a second meaning to `selectable`
// inside the same function. Keeping them apart is also what lets the #1369 tests
// stay untouched.
// ---------------------------------------------------------------------------

/**
 * Mask hub-sourced rows as non-selectable while the hub is unreachable.
 *
 * Offline, a hub version has no bytes anywhere on this machine — the install would go
 * out to GitHub and fail. A local row is backed by a zip in the local archive
 * directory and stays installable.
 *
 * ONLY `selectable` is touched: `eligible`/`state` describe the *server
 * compatibility* verdict and must keep saying what they said, so the picker can
 * still tell "requires a newer server" apart from "not downloadable right now".
 *
 * @param rows - Rows from `computeEligibility`, newest-first.
 * @param online - `false` once the hub is known to be unreachable (`gCatalogStatus.mode`).
 * @returns The same array reference when nothing changes, otherwise a new array.
 */
export function applyOfflineSelectable(rows: PkgVersionRow[], online: boolean): PkgVersionRow[] {
    if (online !== false) return rows;
    let changed = false;
    const masked = rows.map((row) => {
        if (row.origin.from !== 'hub' || !row.selectable) return row;
        changed = true;
        return { ...row, selectable: false };
    });
    return changed ? masked : rows;
}

/**
 * Latest selectable row = the default install target.
 * Rows are already newest-first, so this is the first selectable one.
 */
export function pickDefaultInstall(rows: PkgVersionRow[]): string | undefined {
    return rows.find((r) => r.selectable)?.version;
}

/**
 * Latest selectable row strictly newer than `installedVersion` = default update
 * target. The `comparePkgVersions` re-check is belt-and-braces: `selectable`
 * already excludes `current`/`belowCurrent`, but only when `computeEligibility`
 * was given the installed version in the first place.
 */
export function pickDefaultUpdate(rows: PkgVersionRow[], installedVersion?: string): string | undefined {
    if (!installedVersion) return undefined;
    return rows.find((r) => r.selectable && comparePkgVersions(installedVersion, r.version) === -1)?.version;
}

/**
 * Full offline pass over an eligibility result: mask unreachable hub rows AND
 * recompute the default install/update targets from what is left.
 *
 * THE RECOMPUTE IS THE POINT. Masking alone leaves `defaultInstall`/`defaultUpdate`
 * pointing at the hub version they were computed from, which is exactly the bug
 * this guards against: offline, the card would still show `Update ↑v1.3.0`, and
 * pressing it would run a GitHub fetch that cannot succeed. After the recompute
 * the button either targets a locally archived version or disappears.
 *
 * The `default` badge is moved along with the target so the picker does not label
 * a row the user can no longer choose as the default one.
 *
 * @param eligibility - Result of `computeEligibility`.
 * @param online - Hub reachability; `true` returns `eligibility` untouched.
 * @param installedVersion - Same value passed to `computeEligibility` (update mode).
 */
/**
 * Where the version the card's primary button would actually apply comes from.
 *
 * The card shows one button at a time, so "which version is about to be
 * installed" is decided in the same order the button itself is: an available
 * update wins, otherwise the install target, otherwise (installed and fully up
 * to date) the installed version — which still answers the useful question
 * "is this exact version sitting in the local archive?".
 *
 * The lookup runs over `eligibility.rows`, so it must be handed the eligibility
 * AFTER `applyOfflineEligibility`: offline, the hub target has already been
 * masked away and the surviving target is the locally archived one.
 *
 * @param eligibility - Result of `computeEligibility` (+ `applyOfflineEligibility`).
 * @param installedVersion - Installed version, or undefined when not installed.
 * @returns Where the target row comes from, or undefined when there is no target or no
 *          matching row (e.g. an experiment-mode custom version).
 */
export function resolveActionSource(eligibility: PkgEligibility, installedVersion?: string): PkgSource | undefined {
    const target = eligibility?.defaultUpdate ?? eligibility?.defaultInstall ?? installedVersion;
    if (!target) return undefined;
    // The installed version is its package.json's own spelling; the others are ids already.
    const id = pkgVersionId(target);
    return eligibility.rows.find((r) => r.version === id)?.origin.from;
}

export function applyOfflineEligibility(eligibility: PkgEligibility, online: boolean, installedVersion?: string): PkgEligibility {
    const masked = applyOfflineSelectable(eligibility.rows, online);
    if (masked === eligibility.rows) return eligibility;

    const defaultInstall = pickDefaultInstall(masked);
    const defaultUpdate = pickDefaultUpdate(masked, installedVersion);
    const target = installedVersion ? defaultUpdate : defaultInstall;
    const rows = masked.map((row) => {
        if (row.state === 'default' && row.version !== target) return { ...row, state: 'eligible' as PkgVersionState };
        if (row.selectable && row.version === target && row.state !== 'default') return { ...row, state: 'default' as PkgVersionState };
        return row;
    });

    return { ...eligibility, rows, defaultInstall, defaultUpdate };
}
