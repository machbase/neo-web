# Neo Web Extension v1 Developer API

Packages declare the capabilities they provide statically under `neoExtensions` in `package.json`. `apiVersion: 1` identifies the common declaration contract, and the App Store **install name (`installName`)** serves as the single package identifier. Each extension point defines its own declaration schema and runtime API in a dedicated document under [`api/`](api/). [Architecture & Design](DESIGN.md)

## Declaring Package Capabilities

Add a `neoExtensions` object to the package root `package.json`. Packages that only provide UI panels or static configuration do not need `scripts.install` or `scripts.start`. [Install & Uninstall Lifecycle](DESIGN.md#package-install-update-and-uninstall-lifecycle)

**`package.json`**

```json
{
  "name": "field-note",
  "version": "1.0.0",
  "neoExtensions": {
    "apiVersion": 1,
    "features": {
      "dashboard": {
        "panels": [
          { "panelType": "note", "label": "Field Note", "module": "./panels/note.mjs" }
        ]
      }
    }
  }
}
```

| Field | Description |
| --- | --- |
| Install name (`installName`) | The App Store install/update/uninstall name (for example, `field-note`). Saved documents use this same name to locate the package. Must match `^[a-z0-9][a-z0-9_-]*$` (ASCII, max 205 chars) and must not be `cgi-bin` or a Windows reserved device name (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`). |
| `neoExtensions.apiVersion` | Integer contract version. Currently only `1` is accepted; remains `1` as new extension points are added under the same envelope. Independent of `package.json`'s `version`. |
| `neoExtensions.features` | Plain JSON object grouping declarations by extension point. Empty `{}` and extension points unknown to the current Neo Web build are accepted, preserved, and ignored. |

### Packaging & Install Validation

- **Local ZIP layout**: Include the built module files in the release and archive the package directory **with one top-level root folder** (for example, `field-note/package.json` and `field-note/panels/note.mjs`). Zipping only the inner files without a root folder fails local discovery with `no <root>/package.json`. Place the `.zip` under the server's `--file/public/` directory and install it from App Store.
- **Hub releases**: Extension packages installed from Hub are checked out via Git (`require("git").cloneRepository` using the resolved release tag, or a branch fallback when no tag is present). See [Trust model](DESIGN.md#premises-and-supported-scope) for distribution scope.
- **Validation & publish timing**: After obtaining the fresh release source and running `scripts.install` (if present), the common extension layer validates `neoExtensions` and module files (exact casing, no case-colliding paths, no symlinks) against that pristine release source. New installs do not invoke `scripts.start`; updates wait for any required service `start` (`pkg` exit `0` + completion record via the `SHELL` JSH wrapper) before copying verified modules to 64-hex content-hashed assets and publishing.

## Host SDK (`@machbase/neo-web`)

Neo Web exposes a single shared Host SDK module (`@machbase/neo-web`) via `<script type="importmap">`, alongside `react` (currently **18.3.1**) and `react/jsx-runtime` (production automatic JSX runtime). Mark all three as external when bundling a package module:

```js
// Bundle externals: ['react', 'react/jsx-runtime', '@machbase/neo-web']
import { notify } from '@machbase/neo-web';
```

`@machbase/neo-web` provides 13 named exports (`Dialog`, `getLanguage`, `notify`, `onLanguageChange`, `openBoard`, `useBoardActive`, `useBoardRefresh`, `useBoardTime`, `useLanguage`, `usePanel`, `usePanelMenu`, `usePanelSync`, `usePanelTime`). There is no default export. Build in production JSX mode because the import map excludes `react/jsx-dev-runtime` and `react-dom`.

- **App-wide shared APIs**: Defined once in Neo Web (`src/extensions/host/`) and imported directly by any extension point. Use `notify(message)` to show a toast and `openBoard(path)` to open a dashboard file in a new tab. Both are available in event handlers and helpers.
- With `apiVersion: 1`, `getLanguage()` reads the active code (default `en`). `onLanguageChange(listener)` reports changes only and returns an unsubscribe function. React components can call `useLanguage()`. These read-only APIs also work outside boards. [Reading the language and observing changes](api/dashboard.md#reading-the-language-and-observing-changes)
- Use `Dialog` to open a Neo Web dialog and `usePanelMenu(items)` to add actions to the current dashboard panel. [Dialogs and panel menus](api/dashboard.md#dialogs-and-panel-menus)
- Use `usePanelSync()` to read links and cursor color. Set `syncController: true` on the panel module to let `Editor`, `Options` and their nested `Dialog` components edit links. The default is `false`. Each group needs at least two valid panels, including at least one controller. See [Linking panels](api/dashboard.md#linking-panels-usepanelsync).
- **Feature-scoped React hooks**: Instance-specific metadata and controls (such as a dashboard panel's board/panel info and time-group connection) are provided by Neo Web via React Context around each mounted extension UI and read through hooks exported by `@machbase/neo-web` (for example, `usePanel()` and `usePanelTime()`). Components therefore keep minimal props without passing a `host` object down the tree. See [Dashboard Hooks & Runtime Binding](api/dashboard.md#host-sdk-and-panel-hooks).
- **Standalone TypeScript projects**: `@machbase/neo-web` is resolved at runtime via the browser import map rather than an npm package. Add a local ambient declaration file (e.g., `src/neo-web.d.ts`) to your extension project to type-check cleanly; see the copy-pasteable declaration in [Dashboard TypeScript Declarations](api/dashboard.md#standalone-typescript-declarations).

## Extension Point APIs

Each Neo Web feature owns a namespace under `neoExtensions.features` and documents its declaration schema, runtime contract, and persistence format separately:

| Extension Point | `neoExtensions.features` Path | Detailed Specification |
| --- | --- | --- |
| Dashboard Panels | `dashboard.panels` | [Dashboard Extension API](api/dashboard.md) — `View({ settings })`, `Editor`/`Options({ settings, onChange, errors })`, panel title, theme and linked board, active-tab visibility, manual Refresh events, board time, time groups and colored cursors, bundling, and `.dsh` persistence. |

### Declaring Other Extension Points

Future Neo Web features will be added under the same `neoExtensions.features` envelope with their own documents in `api/`. The tag-tool declaration below illustrates the hierarchy (not a finalized extension point):

```json
{
  "name": "tag-tools",
  "version": "1.0.0",
  "neoExtensions": {
    "apiVersion": 1,
    "features": {
      "tagAnalyzer": {
        "actions": [{ "actionId": "inspect", "label": "Inspect selected tag" }]
      }
    }
  }
}
```

## Per-Install Registry File

Only Neo Web's common extension core creates and manages `/public/.neo-extensions/<installName>.json` and `/public/.neo-extensions-assets/<installName>/`. Both directories start with `.` and are hidden from File Explorer listings. Because `/public/` is publicly readable, store only public-safe metadata here. [Why Per-Install Files](DESIGN.md#storage-design-why-per-install-files-replace-a-single-shared-json)

The filename is the **`installName`** (the sole unit of registration, lookup, and removal). Inside, `published` marks active visibility, `assets` maps package-relative module paths to 64-hex lowercase SHA-256 hashed asset URLs, and `previousAssets` lists asset URLs from the previous successful publish (for 2-generation retention). Example `/public/.neo-extensions/field-note.json` generated by Neo Web:

```json
{
  "apiVersion": 1,
  "published": true,
  "assets": {
    "./panels/note.mjs": "/public/.neo-extensions-assets/field-note/panels/note.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.mjs"
  },
  "previousAssets": [],
  "features": {
    "dashboard": {
      "panels": [
        { "panelType": "note", "label": "Field Note", "module": "./panels/note.mjs" }
      ]
    }
  }
}
```

- **Uninstall**: After passing running-service pre-checks, `/public/.neo-extensions/field-note.json` is deleted first (aborting further removal if this fails), followed by `scripts.uninstall`, package directory deletion, and `/public/.neo-extensions-assets/field-note/` deletion. Other installs (`time-note.json`, etc.) are untouched. If `scripts.uninstall` returns a confirmed non-zero exit code, Neo Web still deletes the package directory and asset directory and then marks the uninstall job as failed (so a failed job status does not imply package files remain on disk). If the hook result cannot be verified, the request stops in pending verification *before* deleting package or asset directories.
- **Update**: After `stop` succeeds and before files are replaced, `field-note.json` is switched to `published: false`. When the update completes with a new `neoExtensions` declaration, only the newly declared items are republished with new hashed assets and `published: true`, and old assets outside `assets ∪ previousAssets` are pruned. If a validly parsed new `package.json` removes `neoExtensions`, both the registry file and asset directory are deleted.

## Access Rules by View

| View | Lookup & Asset Access |
| --- | --- |
| Logged-in main & standalone | Uses existing web authentication, aggregates `/public/.neo-extensions/` in one `POST /web/api/tql` call, and loads published hashed assets from `/public/.neo-extensions-assets/...`. |
| Public view | Uses existing share availability check, aggregates `/public/.neo-extensions/` in one `POST /db/tql` call, and loads published hashed assets from `/public/.neo-extensions-assets/...`. [Share availability](../../utils/shareAvailability.ts) |

Registry file reads and writes follow [Reading and Writing Registry Files](DESIGN.md#reading-and-writing-registry-files).
