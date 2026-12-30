# Neo Web Extension v1 Design

Neo Web publishes package-provided capabilities to a shared extension registry. Each feature defines the schema of extensions it accepts and reads matching entries through a common lookup layer. [Developer API](API.md)

Baseline targets are Neo Web `dev-next` (`8d7e21eca`) and Neo 8.9.0 `dev-v89x` (`d4ec153fa`). This is a **greenfield extension system for Neo 8.9.0** managed by Neo Web using existing server APIs without server code changes.

### Premises and Supported Scope

- **Trust model**: All packages providing extensions are authored and distributed by Machbase developers and treated as trusted code running in the same origin and privilege boundary as Neo Web.
- **Storage layout**: `/public` uses the default subdirectory under the server work root (`--file`). Mounting a separate host directory at `/public` is outside supported scope due to server constraints.
- **Single identifier**: There is no separate `packageId`. The App Store **install name (`installName`)** is the single package identifier across registration, saved documents, and lookup, eliminating cross-install ID collisions by design.

## Overall Flow

```mermaid
flowchart TB
    appStore["App Store package action"]
    withdraw["Common extension layer unpublishes or deletes"]
    install["Install or update (verify fresh release source)"]
    remove["Package uninstall (4-step tracking)"]
    manifest["Read static neoExtensions in package.json"]
    validate["Pure ExtensionPoint validation & module path collection"]
    publish["Common layer hashes bytes (pure JS SHA-256) & publishes immutable assets"]
    registry[("/public/.neo-extensions/<installName>.json")]
    assets[("/public/.neo-extensions-assets/<installName>/<path>.<hash>.mjs")]
    point["Feature defines its extension point"]
    supported["Neo Web supported registry (extensionPoints)"]
    lookup["Common lookup (single TQL aggregation + completion marker)"]
    feature["Feature consumes entries and published assets"]

    appStore -->|"Install"| install
    appStore -->|"Update / Uninstall"| withdraw
    withdraw -->|"Update (unpublish)"| install
    withdraw -->|"Uninstall (record, script, dir, assets)"| remove
    withdraw -.->|"Update or delete only this install's file"| registry
    install --> manifest
    manifest --> validate
    point -->|"ID, featurePath, pure validation & module paths"| supported
    supported --> validate
    validate -->|"After checks (& update service start exit 0)"| publish
    publish -->|"Single byte read & immutable asset commit"| assets
    publish -->|"Atomic rename of per-install file + keep last 2 asset generations"| registry
    registry -->|"Collect all published files in 1 TQL request"| lookup
    supported -->|"Resolve featurePath by ID"| lookup
    lookup -->|"installName + published asset URLs + entries"| feature
```

## Architecture and Responsibilities

An **extension point** is a hook exposed by a Neo Web feature to packages. Each extension point declares a unique ID, a JSON path under `neoExtensions.features`, and pure validation rules.

| Owner | Responsibility |
| --- | --- |
| Feature module | Defines its extension point (`readEntries`, optional `getModulePaths`, optional read-only `validateForInstall`) without writing to disk. Owns runtime consumption and cleanup of loaded entries. |
| Common extension core | Collects extension point definitions in one registry. Validates `neoExtensions` from the release source, publishes verified modules as content-hashed assets, manages atomic writes to `/public/.neo-extensions/<installName>.json`, performs single-request TQL aggregation reads, and emits change notifications. |
| Package lifecycle | Passes `installName` and execution results (including `pkg` exit codes captured via the `SHELL` JSH wrapper) to the common extension core. Unpublishes/deletes before file mutations on update/uninstall and requests publish after install/update succeeds. |
| Package | Declares capabilities statically under `neoExtensions` in `package.json`. Only packages that need daemon/DB setup provide `scripts.install`/`start`/`stop`/`uninstall`. [Declaration example](API.md#declaring-package-capabilities) |

## Extension Point Definition and Common Lookup

The common layer requires only a pure interface. `readEntries` runs at both publish time and lookup time, validating JSON structure and returning copied entries without mutating the source snapshot.

- **Separation of validation and publishing**: Extension points never write to disk. Points that load browser ESM modules return required package-relative paths via `getModulePaths`; read-only checks use `validateForInstall` with `hasPackageFile`.
- Actual hashing and immutable asset copying run **once inside the common layer after all extension point checks (and, on update, any required service `start`) succeed**, so validation or hook failures prior to publishing never commit published assets. Temporary staging files are cleaned in JS `finally` blocks and job cleanup (sudden `SIGKILL`/power loss may still leave temporary files for recovery).

Reference [src/extensions/types.ts](../types.ts):

```ts
export interface InstallValidationContext {
    installName: string;
    hasPackageFile(relativePath: string): Promise<boolean>;
}

export interface ExtensionPoint<Entry> {
    id: string;
    featurePath: readonly string[];
    readEntries(value: unknown): readonly Entry[];
    getModulePaths?(entries: readonly Entry[]): readonly string[];
    validateForInstall?(entries: readonly Entry[], ctx: InstallValidationContext): Promise<void> | void;
}
```

Each feature defines its extension point in its own directory and registers it in `extensionPoints`. Each point owns a unique path under `neoExtensions.features` (for example, `dashboard.panels` reads `['dashboard', 'panels']`). Module path checks delegate to the shared [`isSafeModulePath`](../assets.ts) helper (enforcing ASCII segments ≤ 255 chars, stem ≤ 186 chars, no leading/trailing `.`, no `..`, no Windows reserved device names, no lowercase `cgi-bin/`, and lowercase `.js`/`.mjs`). [Dashboard panel example](api/dashboard.md#declaring-dashboard-panels) · [Other extension point example](API.md#declaring-other-extension-points)

Reference [src/extensions/points/dashboardPanels.ts](../points/dashboardPanels.ts):

```ts
import { isJsonObject, type ExtensionPoint } from '@/extensions/types';
import { isSafeModulePath } from '@/extensions/assets';

export { isSafeModulePath };

export interface DashboardPanelEntry {
    panelType: string;
    label: string;
    module: string;
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;

export const dashboardPanels = {
    id: 'dashboard.panels',
    featurePath: ['dashboard', 'panels'],
    readEntries(value: unknown): readonly DashboardPanelEntry[] {
        if (!Array.isArray(value)) throw new Error('Expected a list of dashboard panels.');
        const seen = new Set<string>();
        return value.map((entry) => {
            if (!isJsonObject(entry)) throw new Error('Invalid dashboard panel declaration.');
            const { panelType, label, module } = entry;
            if (typeof panelType !== 'string' || !ID_PATTERN.test(panelType) || typeof label !== 'string' || !label.trim() || typeof module !== 'string' || !isSafeModulePath(module)) {
                throw new Error('Invalid dashboard panel declaration.');
            }
            if (seen.has(panelType)) throw new Error(`Duplicate panelType: ${panelType}`);
            seen.add(panelType);
            return { panelType, label, module };
        });
    },
    getModulePaths(entries: readonly DashboardPanelEntry[]) {
        return entries.map((entry) => entry.module);
    },
} as const satisfies ExtensionPoint<DashboardPanelEntry>;
```

Reference [src/extensions/extensionPoints.ts](../extensionPoints.ts):

```ts
import { dashboardPanels } from './points/dashboardPanels';

export const extensionPoints = {
    [dashboardPanels.id]: dashboardPanels,
} as const;
```

Both publishing and `getExtensions(pointId, registry)` use the same definitions:

- **Publishing** validates the top-level `neoExtensions` envelope first (`apiVersion === 1` integer and `features` plain JSON object, `{}` allowed). For each known extension point path present, it runs `readEntries` and `validateForInstall`, and collects module paths via `getModulePaths`. **Extension points unknown to the current build are preserved as-is and ignored rather than rejected.** Invalid entries or missing source files fail publishing. Once all checks (and on update, any required service `start`) pass, the common layer hashes and commits module assets, then atomically writes `/public/.neo-extensions/<installName>.json` with `published: true`.
- **Lookup and change notification** reads all `published: true` per-install files via a single TQL aggregation call and returns `{ installName, assets, entry }` per entry. A corrupt or unreadable file affects only that install. The lookup layer tracks request generations to drop stale out-of-order responses, notifies the current tab and sibling same-origin tabs immediately on unpublish/publish/delete, and refreshes standalone/public views on initial subscription, same-origin change events, window focus/visibility return, and browser bfcache restore (`pageshow` persisted). There is no periodic polling timer.
- **Consumption** belongs to each feature. Data-only points read values directly; browser ESM points import the **published hashed asset URL (`assets[entry.module]`)**. If a newer Neo Web build gains support for a point previously preserved as unknown, lookup verifies `assets` completeness and activates it only after verified assets are published. [Panel API example](api/dashboard.md#panel-module-contract)

Adding new extension points keeps `apiVersion: 1` as long as the common envelope is unchanged. [Per-install registry file example](API.md#per-install-registry-file)

## Browser Module Loading and React Sharing

At `apiVersion: 1`, `@machbase/neo-web` exposes 13 named exports (`Dialog`, `getLanguage`, `notify`, `onLanguageChange`, `openBoard`, `useBoardActive`, `useBoardRefresh`, `useBoardTime`, `useLanguage`, `usePanel`, `usePanelMenu`, `usePanelSync`, `usePanelTime`).

The app calls the internal `syncHostLanguage` after `i18n.init` and on each `languageChanged` event, including a switch from another tab. `host/language.ts` keeps the current code (initially `en`) and subscriptions. The app binds the translated `Modal` before rendering so the SDK can load independently of `i18next` and `en.json`.

`getLanguage` and `useLanguage` read the same snapshot. `useSyncExternalStore` updates only hook consumers. `onLanguageChange` skips duplicate codes and subscriptions removed during delivery. `runExtensionAction` isolates errors so remaining subscribers still receive the change. The SDK exposes no language setter and leaves panel settings and board files untouched.

Browser-executed extension modules (such as dashboard panels) follow two rules:

1. **Sharing React and the Host SDK via `import map` (Vite build requirements)**:
   - Extension panel modules leave `react` (currently 18.3.1), `react/jsx-runtime`, and `@machbase/neo-web` as external imports and bundle all other JS into a single `.mjs` file (production JSX only; `react/jsx-dev-runtime` and `react-dom` are not mapped).
   - Neo Web's Vite config builds `ext-react`, `ext-jsx-runtime`, and `ext-neo-web` host entries using **explicit named/default re-exports and Rollup `preserveEntrySignatures: 'strict'`** (plain `export *` drops `default`, `useState`, `jsx`, and `jsxs` in Vite 7.3.6 production builds).
   - Host entry artifacts must use the **`.js`** extension because the embedded UI handler serves `.mjs` as fallback HTML (static `/public/...mjs` files are served properly as `text/javascript`).
   - Both dev and production inject `<script type="importmap">` with `/web/ui/...` absolute URLs at the top of `<head>` in `index.html` before the first module script. Main (`/web/ui/`), standalone (`/web/ui/view/...`), and public (`/web/ui/board/...`) all share this `index.html`.
   - Vite reloads the development page when a loaded host module (`src/extensions/host/`) changes. Published native modules keep their original imports across React Fast Refresh. Replacing just the host's context would strand mounted extensions on the old context object.
   - With `script-src 'self'`, login and the workbench remain available. Charts and maps run in the authenticated main UI (`/web/ui/`) and standalone view (`/web/ui/view/...`). Since the baseline (`8d7e21eca`), the public dashboard (`/web/ui/board/...`) has rewritten `/web/api/tql` to `/db/tql` and executed the result as inline JavaScript. This policy blocks public charts and maps.
   - HTML requires `<script type="importmap">` to be inline. For React extension panels to resolve `react`, `react/jsx-runtime`, and `@machbase/neo-web` in all three views, allow the import map's SHA-256 hash in the CSP or apply a nonce to the tag and allow the matching nonce.
2. **Host-copied 64-hex content-hashed immutable assets**:
   - Query-string cache busting (`?revision=`) still overwrites the same path on disk, allowing an old URL to receive new bytes mid-update.
   - Because baseline Neo 8.9.0 JSH has no built-in SHA-256 (`crypto.createHash`, `node:crypto`, and Web Crypto are unavailable), the TQL `SCRIPT` bundles a verified **pure-JS SHA-256** implementation.
   - At publish time, the host verifies the module exists in the **fresh release source**, checks every ancestor directory with `lstatSync` (blocking symlinks), reads raw bytes **once** via `fs.readFileSync(source, "buffer")`, computes the full **64-hex lowercase SHA-256**, and atomically writes those exact bytes (`temp -> fsync -> renameSync`) under `/public/.neo-extensions-assets/<installName>/<relativePathWithoutExt>.<64hex>.mjs` (preserving relative subpaths so `./a/note.mjs` and `./b/note.mjs` never collide).
   - **Last-2-generations retention and failed-import recovery**:
     - Each per-install JSON stores current `assets` alongside `previousAssets` (the URL list from the immediately preceding successful publish). Unpublish transitions and failures before the registry JSON swap do not advance generations (a pruning failure after the swap leaves the new `assets` and `previousAssets` recorded).
     - After committing new assets and swapping `<installName>.json`, the host deletes only old asset files absent from `assets ∪ previousAssets`. This shields open tabs across an update without unbounded disk growth, while preserving shared or rolled-back URLs.
     - On any browser `import()` failure (without relying on 404 error text), the loader re-fetches the registry once via TQL, retries once if the URL changed, and displays a non-destructive notice preserving saved panel settings if withdrawn.
     - On uninstall or an update that removes `neoExtensions`, both `<installName>.json` and `/public/.neo-extensions-assets/<installName>/` are deleted.

## Package Install, Update, and Uninstall Lifecycle

Extension declarations are read directly from `neoExtensions` in `package.json`. No install-script registration API or runtime `LIBRARY_PATH` injection is used.

| Action | Sequence |
| --- | --- |
| Install | Obtain fresh release source (job-ID-scoped temp folder) → read `package.json` (`ok \| missing \| error`) → (if `scripts.install`) run via `SHELL` JSH wrapper and verify **`pkg` exit `0` + completion record** → (if `neoExtensions`) validate against fresh release source → commit hashed assets → write `/public/.neo-extensions/<installName>.json` with `published: true` → notify open views. (New install does **not** invoke `scripts.start`.) |
| Update | Read previous `package.json` → (if `stop`) run via `SHELL` JSH wrapper and verify **`pkg` exit `0` + completion record** → (if previously registered) **set `published: false` in `<installName>.json` before replacing files** and notify open views → obtain fresh release source and merge into install directory preserving user files → read new `package.json` → (if `install`) run via `SHELL` JSH wrapper and verify **`pkg` exit `0` + completion record** → (if `neoExtensions`) **validate against fresh release source** → restart service if required (`(hadStop \|\| hasInstallNow) && hasStartNow` for packages that are or were extensions; legacy non-extension packages follow existing `start` rules) via `SHELL` JSH wrapper verifying **`pkg` exit `0` + completion record** → (if new version has `neoExtensions`) **commit hashed assets → swap `<installName>.json` with `assets`, `previousAssets`, `published: true` → prune assets outside the last 2 generations**; (if validly parsed new `package.json` removed `neoExtensions`) **delete `<installName>.json` and the install's asset directory** → notify open views. |
| Uninstall | Pass running-service pre-check → record 4-step uninstall job → ① delete `<installName>.json` and notify open views (abort if deletion fails) → ② (if `scripts.uninstall`) run via `SHELL` JSH wrapper and record outcome (if the hook outcome cannot be verified, pause in pending verification *before* steps ③–④) → ③ delete package directory → ④ delete `/public/.neo-extensions-assets/<installName>/` → confirm all three paths (`<installName>.json`, package dir, asset dir) are `missing`. If `scripts.uninstall` returned a confirmed non-zero exit code, steps ③–④ still remove the files and the job completes with outcome `failed`. |

### Core Integrity Rules

1. **Fresh release source verification (prevent stale-module and dependency leakage)**: Both local archive updates and Hub `pkg copy -f` merge into existing install directories to preserve `conf/` and `logs/`, and even a clean `pkg copy` mixes in installed `node_modules` and can materialize symlinks as regular files. Therefore, local archive updates extract and validate from a job-scoped staging directory (preserving user files on merge), while Hub extension packages resolve the release tag (falling back to a branch if no tag exists), clone once into a job-scoped source directory via TQL `SCRIPT`'s `require("git").cloneRepository` (recording `headHash`), and **validate `neoExtensions` and module bytes from that pristine source** (rejecting case-colliding paths, verifying exact directory entry casing, and rejecting symlinks via `lstatSync`). For Hub packages, `pkg install -C` runs only when root or `cgi-bin` actually declares dependencies.
2. **Script exit-value verification (prevent false success)**: Baseline TQL `SHELL` runs commands via a batch runner that does not propagate intermediate command failures, and `process.exec` cannot run inside TQL `SCRIPT`. All `stop`/`install`/`start`/`uninstall` hooks run through a **host-managed JSH wrapper invoked via TQL `SHELL`** that calls `process.exec("/sbin/pkg.js", "run", "-C", dir, hook)` and atomically writes the return value and job completion record (`temp -> renameSync`). Baseline `pkg` returns `0` on success and `1` on any failure, exception, or missing script; only **wrapper-observed `pkg` exit `0` plus matching job completion record** counts as success.
3. **Separating read errors from extension removal or uninstall completion**: Both [`readManifestResult`](../../components/side/AppStore/pkgLifecycle/manifest.ts) and [`probePath`](../../components/side/AppStore/pkgLifecycle/fsProbe.ts) return three distinct states: **`ok(exists) | missing | error`** (unlike `readManifest`, which collapses missing and error to `null`). Network failures, expired auth (401), and malformed JSON are never treated as "no `neoExtensions`" or "directory deleted". Extension removal is recognized only when a validly parsed new `package.json` omits `neoExtensions`.
4. **Offline install discovery**: Per-install registry files (`/public/.neo-extensions/<installName>.json`) and job records serve as install discovery sources alongside Hub/local catalogs so offline packages without a `neo-pkg` prefix remain manageable.

### Identifier Map

| Concept | Location | Role |
| --- | --- | --- |
| Install name (`installName`) | Filename `/public/.neo-extensions/<installName>.json` | App Store install/update/uninstall name and the **sole package identifier stored in documents (such as dashboards)**. Restricted to `^[a-z0-9][a-z0-9_-]*$` (ASCII, max 205 chars) excluding `cgi-bin` and Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`) to prevent case-insensitive filesystem collisions and server CGI route interception. |
| `assets` / `previousAssets` | Inside per-install JSON | Current `relativeModulePath -> 64-hex asset URL` map and previous successful publish URL list (for 2-generation retention). |
| `published` | Inside per-install JSON | `true` when active in UI lookup; `false` while updating after withdrawal or after a post-withdrawal failure before publish (`stop` failures keep the prior version published, and post-commit prune failures leave the new version published). |
| Entry ID | Defined per extension point | Paired with `installName` in saved documents (for example, `installName` + `panelType`). |

- Packages without `neoExtensions` follow existing install/update/uninstall flows (UI-only extension packages without `scripts.start` skip `start` on update, kept distinct from legacy service package tests). [Install flow](../../components/side/AppStore/pkgLifecycle/installFlow.ts) · [Update flow](../../components/side/AppStore/pkgLifecycle/updateFlow.ts) · [Uninstall flow](../../components/side/AppStore/pkgLifecycle/uninstallFlow.ts)
- Per-install UI busy maps (`gPkgBusy`, etc.) use `Map` or `Object.prototype.hasOwnProperty.call` to avoid prototype key collisions such as `constructor`.

## Concurrency, Persistence, and Interruption Recovery

### Storage Design: Why Per-Install Files Replace a Single Shared JSON

An earlier single-file design (`/public/.extensions.json`) had three structural flaws:

1. **Cross-package write contention**: Concurrent installs/updates of unrelated packages A and B had to mutate the same file, requiring a global file lock.
2. **Reboot/container permanent deadlock risk**: Recovering a stale global lock via OS boot time and PID could permanently lock out all package mutations after a host reboot or container restart.
3. **Blast radius**: Corrupting one shared JSON disabled every unrelated extension simultaneously.

v1 eliminates these issues by storing **one file per install (`/public/.neo-extensions/<installName>.json`)** keyed by **`installName`**:

- Each install creates, swaps, or deletes only its own file. With no shared registry file and no cross-install ID contention, **global cross-package file locks and cross-package rollback logic are eliminated** (same-package concurrency is isolated to a per-install `.guard` directory described below).
- Both `/public/.neo-extensions/` and `/public/.neo-extensions-assets/` begin with `.`, hiding them from File Explorer's `/public/` listing. Because `/public/` is publicly readable, only public-safe metadata and static JS bundles are stored there. [Per-install file example](API.md#per-install-registry-file) · [Server directory listing](https://github.com/machbase/neo-server/blob/d4ec153fafdc6e9ab6ca64e2b588336022f676d9/mods/server/filesystem.go#L201-L221)
- A missing or corrupt file affects only that install; all other installs continue loading normally.

### Reading and Writing Registry Files

- **Reads (single TQL aggregation + explicit completion marker)**:
  - A single TQL `SCRIPT` aggregates all `.json` files under `/public/.neo-extensions/` on the server and returns them in one HTTP round-trip (`POST /web/api/tql` when logged in, `POST /db/tql` in public views after existing share availability passes).
  - Because an exception mid-`SCRIPT` still returns HTTP 200 with `success: true` and truncated/empty rows, the client requires `success: true` with `data.rows` containing a **single JSON string emitted at the very end with `marker: "neo.extensions.registry.v1"` (`{ marker: "neo.extensions.registry.v1", ok: true, entries, diagnostics }`)**. Without it, the read fails and the previous valid registry snapshot is retained.
  - Directory entry checks verify `lstatSync().isFile()` (rejecting directories and symlinks), ignoring dot-prefixed temp files and non-`.json` files. Missing directory (`ENOENT`, completed empty list), directory read error (lookup failure), and individual JSON parse errors (per-install diagnostic) are kept distinct.
- **Writes (atomic per-install replacement)**:
  - Uses existing TQL JavaScript `SCRIPT` and accepts success only when an explicit completion marker matching `jobId` and install generation is returned. [TQL script runner](../../components/side/AppStore/pkgLifecycle/script.ts) · [Server JSH rename](https://github.com/machbase/neo-server/blob/d4ec153fafdc6e9ab6ca64e2b588336022f676d9/jsh/engine/fs.go#L1010-L1055) · [TQL finalize](https://github.com/machbase/neo-server/blob/d4ec153fafdc6e9ab6ca64e2b588336022f676d9/mods/tql/fm_script.go#L220-L249)
    1. Commit verified module bytes to `/public/.neo-extensions-assets/<installName>/` (temp file → `fsync` → `renameSync`).
    2. Write and sync dot-prefixed temp file `.<installName>.<jobId>.tmp` in `/public/.neo-extensions/`.
    3. Atomically replace `/public/.neo-extensions/<installName>.json` via JSH `renameSync` (**publish commit point**).
    4. Remove old hashed assets outside `assets ∪ previousAssets` and clean up leftover temp files in JS `finally` and job cleanup. If pruning fails after step 3, the new version is already published and the job may remain pending verification until cleanup completes.

### Same-Package Concurrency and Interruption Recovery

To prevent overlapping install/update/uninstall operations for the **same `installName`** across tabs or sessions, a private job record (`jobId`, install generation, action, stage, outcome) is stored outside `/public/` in the server work directory. [App Store command hook](../../components/side/AppStore/pkgLifecycle/usePkgCommand.ts) · [Install guard](../installGuard.ts)

- **Exclusive admission and job-scoped staging**:
  - Each operation acquires a per-install **guard directory** `.<installName>.guard` by preparing a private directory with an exclusive ownership marker (`openSync(..., 'wx', 0o600)`) and atomically claiming the slot via `renameSync`, then atomically writing/replacing the job JSON. Concurrent requests for the same install return "busy" without affecting other packages. Reclaiming a dead guard runs conditionally on macOS using matching `hostId`/`hostname`/`bootTime` and PID exit verification; on other platforms where exit cannot be independently proven, stale guards require manual inspection with Neo stopped.
  - Temporary extraction/source directories include `jobId` (e.g., `.pkg-staging-<installName>-<jobId>`) so another request cannot wipe an active job's staging files.
- **No automatic re-execution on passive views (protect live jobs)**:
  - A slow in-flight operation (such as extracting a 100 MiB archive) and a tab-closed crash can look identical on disk. Opening App Store or hitting a timeout **only reads and displays current state**—it never auto-retries, overwrites, or deletes another executor's job record.
  - Only the owning executor clears its job record on completion. Jobs with unverifiable completion enter a per-install **pending verification** state.
- **Four manual recovery actions for pending verification** ([recovery.ts](../recovery.ts)):
  - Every manual recovery action that mutates state or inspects an active/corrupt job acquires the per-install guard and verifies matching `jobId` and generation before acting (reading an already-completed job result does not acquire the next job's guard; corrupt job files verify the file's content fingerprint instead). Package files and user data remain preserved while the administrator chooses:
    1. **Re-check status**: Triggered directly by the administrator without an extra confirmation dialog. Re-reads the job record, completion markers, and disk paths (`<installName>.json`, package dir, asset dir). If publication was already committed (`publishing`/`registry-committed`), it verifies hashes and completes pending old-asset pruning; if an extension-removal update was interrupted (`pending-asset-cleanup`/`registration-removed`), it verifies the withdrawn hash and finishes deleting the registry file and asset directory. For other stages, it finalizes only when completion or failure is recorded (never inferring success from process disappearance alone).
    2. **Reset job/registration state (preserve user files)**: Requires administrator confirmation that the prior executor and any child install process have stopped; clears the pending (or corrupt) job record so the administrator can retry while preserving user `conf/` and `logs/`.
       For a regular package with an unverified `install` hook, reset records the installation name and version in the private job directory under `.retry/`. The same rule applies before the hook starts if the job recorded a completed release copy from the Hub or a local archive and the installed manifest still matches the package name, version and build and declares `install`. The administrator must explicitly retry the same version and build. Successful installation, update or confirmed removal clears this record.
    3. **Complete uninstall / resume remaining uninstall steps**: Requires administrator confirmation that child processes and services have stopped, completing all 4 uninstall steps (`<installName>.json` → `uninstall` → package dir → asset dir). When interrupted around step ② (`scripts.uninstall`) with unknown outcome, `uninstall` is not automatically re-run; after the administrator verifies or cleans up side effects, recovery proceeds directly to step ③ (package dir) and step ④ (asset dir).
    4. **Continue update (`continue-update`)**. Confirm that the previous executor and its children have stopped. An unfinished update can resume at `merge-copied`, or after `completed-dependencies` or `completed-cgi-dependencies` with previous release data and an integer exit code. Recovery rechecks the copied release and ownership, skips completed dependency targets and activates the release without repeating stop or copy.

## Extension Consumption and Dashboard Data Preservation

- Features receive only entries for their own extension point and react to common change notifications by cleaning up subscriptions/renders on unpublish or reloading updated asset URLs.
- Missing or failed extensions surface localized status notices while preserving saved user configuration and data.
- **Dashboard preservation and sync rules**:
  - On the main board, `useBoardActive()` becomes false when another tab is selected, the panel editor covers the board, or the browser document is hidden (`document.visibilityState === 'hidden'`). The editor and preview follow tab selection and browser document visibility. Standalone, public and out-of-board contexts default to true while the browser document is visible.
  - Each mounted board owns a subscription list for its manual Refresh button. Every click invokes the latest `useBoardRefresh` callbacks once. Auto-refresh, time shifts and picker changes bypass this list. Editor slots and preview have no subscription. Exceptions show a toast and delivery continues. Dispatch does not update React state.
  - `Dialog` uses the design-system `Modal` bound at startup. The portal places its DOM under the page body while its children and footer retain the panel's React providers. The shared modal owns the error boundary, focus handling and scroll lock.
  - Each mounted panel owns a menu store. Each `usePanelMenu` call registers one slot and keeps its latest committed callbacks. The open menu subscribes to the list. A standalone or public trigger subscribes only to whether there are matching items. Menu registration never writes to the board file.
  - The host editor stores `title`, `theme` and `childBoard` separately from extension settings. The header action and SDK `openBoard` share the same file path validation and URL builder.
  - Charts choose the seek color, saved group color or default amber (`#f59e0b`) in that order. Editing the group color updates an existing cursor while preserving the chart query range.
  - **Board time**: Each mounted dashboard exposes its resolved top time picker through `useBoardTime()`. React compares a frozen snapshot by reference. Only changed numeric bounds publish a new value. The group context and its subscriptions stay independent. Preview, Editor and Options can read board time while group commands stay disabled. The SDK and host share the context from `dashboardRuntime/boardContext.ts`.
  - **Cursor clearing**: An attached endpoint sends `seek(null)` even before a group range exists. Each call reaches every sibling subscription, skipping all children of the sending panel. The chart hides its marker immediately and keeps its query range.
  - **Panel links** use `usePanelSync()`. `BoardSyncContext` carries eligible peers, membership and cursor color. Peer title changes leave time subscribers alone. Range changes and seeks leave sync subscribers alone.
  - Only a loaded module with `syncController: true` enables link editing in `Editor`, `Options` and their nested `Dialog` components. The default is `false`. `View` reads the live board and preview reads the draft. Save records `panel.extension.syncController: true` only for controllers.
  - Board rendering and deletion use the stored role. Built-in panels are passive members. Linking merges groups. Controllers have equal rights to remove peers, including other controllers, or leave. Both links and time channels require at least two valid members, including at least one controller.
  - Save applies changes by group ID together with the panel on the latest board. Concurrent changes to an edited group's name, color or members, or a new peer claimed elsewhere, block Save and keep the draft open. Saving as a built-in panel discards the link draft. Returning to the same extension before saving restores it. Discarding the edit drops the link draft. If the same module temporarily loses controller rights, the editor hides the draft and blocks Save. When those rights return, the editor restores settings and links and issues new commands. Earlier commands remain invalid. Replacing the module with one that has no controller role discards the link draft. Save rechecks the previous group when the panel loses its controller role.
  - **Time-group schema**: Stored at `dashboard.syncGroups: [{ id, name, panelIds, color? }]` (at most one group per panel; runtime `range` and `seek` commands are never written, and any legacy `range`/`seek` fields already stored in a group record are stripped when that group is edited and saved). Main and public dashboards share a common `ExtensionPanelRenderer` and per-board time-group runtime adapter.
  - **Stable panel IDs**: Editing and saving a panel ([CreatePanel.tsx](../../components/dashboard/createPanel/CreatePanel.tsx)) **preserves the existing `id` for both extension panels and built-in panels belonging to a time group** (new IDs only on create/duplicate; deleting a panel removes it from `syncGroups`).
  - **Opaque settings preservation**: Recursive unit-snapshot normalization ([CheckDataCompatibility.ts](../../utils/CheckDataCompatibility.ts)) skips `extension.settings` so arbitrary user keys (`id`, `outFormat`, etc.) round-trip untouched.
  - **Per-surface mutation scope**: Only the logged-in main dashboard saves panel/group edits to board files; `time.setRange`, `time.seek` (via `usePanelTime()`), and transient settings changes in standalone and public views apply in memory only.
- Existing non-extension boards, packages (`main.html`/`side.html`), login, and sharing continue working unchanged. [Share availability](../../utils/shareAvailability.ts) · [Package HTML views](../../components/side/AppStore/pkgHtml.ts)

## Pre-Implementation Baseline Probes (Historical Record)

The probes below were executed prior to implementation on macOS against an isolated Neo `dev-v89x@d4ec153fa` binary (`v8.7.4-snapshot`, `dev-8.9-rc4`), Vite 7.3.6, and Chrome to validate server and bundler assumptions. Remaining cross-platform, browser, and power-loss checks are tracked separately outside tracked docs.

| Probe | Verified Result |
| --- | --- |
| Single-request TQL aggregation & completion marker | Aggregated 40 published per-install JSONs (+ 1 unpublished, 1 corrupt, dot temp file, `.json` dir) in 1 HTTP call vs 43 via `POST /web/api/tql` and anonymous `POST /db/tql` (token off), with anonymous 401 when token auth is on; verified mid-script exceptions return HTTP 200/`success: true` with partial/empty rows, confirming the mandatory completion marker. |
| Pure-JS SHA-256 & 2-generation assets | Confirmed JSH lacks built-in SHA-256; verified pure-JS SHA-256 over `{ encoding: null }` raw bytes, anonymous 200 (`text/javascript`) serving of `/public/.neo-extensions-assets/...mjs`, 2-generation pruning (40 MiB → 4 MiB across 20 × 2 MiB updates), and TQL re-fetch recovery on stale URL 404. |
| Vite `import map` & React sharing | Confirmed Vite 7.3.6 strips React/JSX exports under plain `export *`, while explicit re-exports + `preserveEntrySignatures: 'strict'` + `.js` entries preserve `default`, `useState`, `jsx`, and `jsxs` bound to the host React instance. |
| 100 MiB concurrency, `pkg` exit values, Hub source, `wx` | Reproduced second-request staging deletion during 100 MiB extraction (motivating no-auto-retry + job-ID staging); verified `SHELL` JSH wrapper `pkg` exit `0` vs `1`, `git.cloneRepository` matching 154 Hub package files byte-for-byte, and 24/24 exclusive single winners for concurrent `openSync(..., 'wx')`. |

## Reference Baseline Code

- App Store package lifecycle and TQL execution: [installFlow.ts](../../components/side/AppStore/pkgLifecycle/installFlow.ts) · [updateFlow.ts](../../components/side/AppStore/pkgLifecycle/updateFlow.ts) · [uninstallFlow.ts](../../components/side/AppStore/pkgLifecycle/uninstallFlow.ts) · [script.ts](../../components/side/AppStore/pkgLifecycle/script.ts) · [pkgHtml.ts](../../components/side/AppStore/pkgHtml.ts)
- Server HTTP routes and web share check: [Neo server http.go](https://github.com/machbase/neo-server/blob/d4ec153fafdc6e9ab6ca64e2b588336022f676d9/mods/server/http.go) · [shareAvailability.ts](../../utils/shareAvailability.ts)
