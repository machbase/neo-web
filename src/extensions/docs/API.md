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
          { "panelType": "note", "label": "Field Note", "module": "./panels/note.mjs" },
          { "panelType": "checklist", "label": "Checklist", "module": "./panels/checklist.mjs" }
        ]
      }
    }
  }
}
```

| Field | Description |
| --- | --- |
| Install name (`installName`) | The App Store install/update/uninstall name (for example, `field-note`). Saved documents use this same name to locate the package. Must match `^[a-z0-9][a-z0-9_-]*$` and must not be the server-reserved `cgi-bin`. |
| `neoExtensions.apiVersion` | Integer contract version. Currently only `1` is accepted; remains `1` as new extension points are added under the same envelope. Independent of `package.json`'s `version`. |
| `neoExtensions.features` | Plain JSON object grouping declarations by extension point. Empty `{}` and extension points unknown to the current Neo Web build are accepted, preserved, and ignored. |

During install and update, after obtaining the fresh release source and running `scripts.install` (if present), the common extension layer validates `neoExtensions` and module files (including exact casing and no case collisions) against that pristine release source. Once any required service `start` also succeeds (`pkg` exit `0` + completion record via the `SHELL` JSH wrapper), verified modules are copied to 64-hex content-hashed assets and published.

## Host SDK (`@machbase/neo-web`)

Neo Web exposes a single shared Host SDK module (`@machbase/neo-web`) via `<script type="importmap">`, alongside `react` and `react/jsx-runtime`. Mark all three as external when bundling a package module:

```js
// Bundle externals: ['react', 'react/jsx-runtime', '@machbase/neo-web']
import { notify } from '@machbase/neo-web';
```

- **App-wide shared APIs**: Defined once in Neo Web (`src/extensions/host/`) and imported directly by any extension point. Currently provides `notify(message: string): void` (Neo Web toast notification); future cross-feature capabilities (dialogs, theme hooks, shared helpers) will be added to `@machbase/neo-web` under `apiVersion: 1`.
- **Feature-scoped React hooks**: Instance-specific metadata and controls (such as a dashboard panel's board/panel info and time-group connection) are provided by Neo Web via React Context around each mounted extension UI and read through hooks exported by `@machbase/neo-web` (for example, `usePanel()` and `usePanelTime()`). Components therefore keep minimal props without passing a `host` object down the tree. See [Dashboard Hooks & Runtime Binding](api/dashboard.md#host-sdk-and-panel-hooks).

## Extension Point APIs

Each Neo Web feature owns a namespace under `neoExtensions.features` and documents its declaration schema, runtime contract, and persistence format separately:

| Extension Point | `neoExtensions.features` Path | Detailed Specification |
| --- | --- | --- |
| Dashboard Panels | `dashboard.panels` | [Dashboard Extension API](api/dashboard.md) — `View({ settings })`, `Editor`/`Options({ settings, onChange, errors })`, `usePanel()` / `usePanelTime()` hooks, and `.dsh` persistence. |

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

Only Neo Web's common extension core manages `/public/.neo-extensions/<installName>.json` and `/public/.neo-extensions-assets/<installName>/`. Both directories start with `.` and are hidden from File Explorer listings. Because `/public/` is publicly readable, store only public-safe metadata here. [Why Per-Install Files](DESIGN.md#storage-design-why-per-install-files-replace-a-single-shared-json)

The filename is the **`installName`** (the sole unit of registration, lookup, and removal). Inside, `published` marks active visibility, `assets` maps package-relative module paths to 64-hex hashed asset URLs, and `previousAssets` lists asset URLs from the previous successful publish (for 2-generation retention). Example `/public/.neo-extensions/field-note.json`:

```json
{
  "apiVersion": 1,
  "published": true,
  "assets": {
    "./panels/note.mjs": "/public/.neo-extensions-assets/field-note/panels/note.a1b2c3d4...64hex.mjs",
    "./panels/checklist.mjs": "/public/.neo-extensions-assets/field-note/panels/checklist.e5f6a7b8...64hex.mjs"
  },
  "previousAssets": [],
  "features": {
    "dashboard": {
      "panels": [
        { "panelType": "note", "label": "Field Note", "module": "./panels/note.mjs" },
        { "panelType": "checklist", "label": "Checklist", "module": "./panels/checklist.mjs" }
      ]
    }
  }
}
```

- **Uninstall**: After passing running-service pre-checks, `/public/.neo-extensions/field-note.json` is deleted first (aborting further removal if this fails), followed by `scripts.uninstall`, package directory deletion, and `/public/.neo-extensions-assets/field-note/` deletion. Other installs (`time-note.json`, etc.) are untouched.
- **Update**: After `stop` succeeds and before files are replaced, `field-note.json` is switched to `published: false`. When the update completes with a new `neoExtensions` declaration, only the newly declared items are republished with new hashed assets and `published: true`, and old assets outside `assets ∪ previousAssets` are pruned. If the new `package.json` removes `neoExtensions`, both the registry file and asset directory are deleted.

## Access Rules by View

| View | Lookup & Asset Access |
| --- | --- |
| Logged-in main & standalone | Uses existing web authentication, aggregates `/public/.neo-extensions/` in one `POST /web/api/tql` call, and loads published hashed assets from `/public/.neo-extensions-assets/...`. |
| Public view | Uses existing share availability check, aggregates `/public/.neo-extensions/` in one `POST /db/tql` call, and loads published hashed assets from `/public/.neo-extensions-assets/...`. [Share availability](../../utils/shareAvailability.ts) |

Registry file reads and writes follow [Reading and Writing Registry Files](DESIGN.md#reading-and-writing-registry-files).
