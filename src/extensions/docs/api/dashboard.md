# Dashboard Extension API (`dashboard.panels`)

This document specifies the **`dashboard`** extension point for Neo Web Extension v1: declaring custom dashboard panel modules, implementing the React module contract, using `@machbase/neo-web` hooks (`usePanel`, `usePanelTime`, `notify`), and persisting panel settings and time groups in `.dsh` board files.

For the common `package.json` envelope, `installName` rules, shared `@machbase/neo-web` Host SDK, per-install registry format, and view access rules, see [Developer API](../API.md) and [Architecture & Design](../DESIGN.md).

## Declaring Dashboard Panels

Declare dashboard panels under `neoExtensions.features.dashboard.panels` in the package root `package.json`:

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

Each entry in `dashboard.panels` must define three strings:

| Field | Rules & Meaning |
| --- | --- |
| `panelType` | Panel type ID within the package. Must match `^[a-zA-Z0-9][a-zA-Z0-9._/-]*$` and be unique within the package. Dashboards look up panels by `installName` + `panelType`. |
| `label` | Display label shown in UI. Must not be blank or whitespace-only. |
| `module` | Package-relative path starting with `./` (ASCII alphanumeric/`_`/`-`/`.` segments, no `..`, not under `cgi-bin/`, lowercase `.js` or `.mjs` extension). Verified at publish time as a non-empty real file in the fresh release source with no symlink escape. |

## Module Bundling & Browser Loading

Each panel module must be a single-file browser ES module (ESM) whose `export default` is the panel definition object.

- Neo Web exposes `react`, `react/jsx-runtime`, and `@machbase/neo-web` via `<script type="importmap">`. Mark all three as external during bundling and bundle all other code into the single `.mjs`/`.js` module file.
- At publish time Neo Web copies verified bytes to an immutable 64-hex content-hashed asset URL (`/public/.neo-extensions-assets/<installName>/<path>.<64hex>.mjs`), preventing stale cache or old/new code mixing during updates. See [Browser Module Loading](../DESIGN.md#browser-module-loading-and-react-sharing).

## Panel Module Contract

The module's `export default` object implements `ExtensionPanelDefinition` ([types.ts](../../types.ts)):

Packages built for the earlier prop-based host need a new release. Read panel metadata with `usePanel()`, time with `usePanelTime()`, and call the imported `notify` function. Rename the editor's `settingErrors` prop to `errors`. The manifest still uses `apiVersion: 1`, and saved panel settings keep their existing shape.

| Export | Requirement & Meaning |
| --- | --- |
| `View({ settings })` | **Required.** React component rendering the panel body. Neo Web copies saved settings when their source changes. Treat the copy as read-only. |
| `defaults` | Optional. Plain JSON object used as initial settings for newly created panels (defaults to `{}`). Never overwrites existing saved panel settings. |
| `Editor({ settings, onChange, errors })` | Optional. Main edit body slot (bottom pane in Neo Web's panel editor) receiving draft `settings`, `onChange(nextSettings)`, and per-field `errors`. |
| `Options({ settings, onChange, errors })` | Optional. Right-hand options sidebar slot in Neo Web's panel editor, receiving the exact same `ExtensionEditorProps` as `Editor`. |
| `validateSettings` | Optional. Map of field validators `{ [field]: (value, settings) => string \| undefined }` returning `undefined` on success or an error message string. |

> Both `Editor` and `Options` are optional. They map 1:1 to Neo Web's two editor panes (main series/source area vs right-hand options sidebar) and edit the same draft `settings` object together via `useExtensionPanelDraft`; simple panels can export only `View` (or `View` + `Options`).

### Component Prop Interfaces

```ts
export type ExtensionSettings = Readonly<Record<string, unknown>>;

export interface ExtensionPanelProps {
  settings: ExtensionSettings;
}

export interface ExtensionEditorProps {
  settings: ExtensionSettings;
  onChange(settings: ExtensionSettings): void;
  errors: Readonly<Record<string, string>>;
}
```

- `settings`: Panel-owned configuration persisted verbatim in the `.dsh` board file.
- **Runtime isolation**: Neo Web wraps `View`, `Editor`, and `Options` in panel-scoped React `ErrorBoundary` instances. If a package is not installed, unpublished, fails to load, or throws during rendering, Neo Web displays an isolated unavailable/error card (with a retry action when recoverable) without affecting sibling panels or discarding saved panel settings.

## Host SDK and Panel Hooks

Instead of passing Neo Web APIs and metadata through props on every component, panels import shared APIs and panel-scoped React hooks directly from `@machbase/neo-web`:

```ts
import { notify, usePanel, usePanelTime } from '@machbase/neo-web';
```

| Export | Scope & Behavior |
| --- | --- |
| `notify(message: string): void` | App-wide shared function. Displays a Neo Web toast notification from anywhere (`View`, `Editor`, `Options`, or helper functions). |
| `usePanel(): ExtensionPanelContext` | Panel-scoped React hook. Returns `{ surface, board, panel }` for the enclosing panel (`View`, `Editor`, `Options`, and any nested child component). |
| `usePanelTime(): ExtensionPanelTime \| null` | Panel-scoped React hook. Connects to the panel's dashboard time group and subscribes to `range` updates. Returns `null` when the panel is not in a time group, in `preview`, or inside `Editor`/`Options`. Panels that do not call `usePanelTime()` do not re-render on time-group changes. |

### Hook Return Types

```ts
export type ExtensionSurface = 'main' | 'standalone' | 'public' | 'preview';

export interface ExtensionPanelContext {
  readonly surface: ExtensionSurface;
  readonly board: { readonly id?: string; readonly name?: string; readonly path?: string };
  readonly panel: { readonly id: string; readonly title?: string };
}

export interface ExtensionPanelTime {
  readonly range: { readonly start: number; readonly end: number } | null;
  setRange(range: { start: number; end: number }): void;
  seek(ms: number): void;
  onSeek(listener: (ms: number) => void): () => void;
}
```

### How Panel Context Is Bound at Runtime

- **Global APIs (`notify`)** are single module exports shared across the entire Neo Web application—never recreated per panel.
- Calling `usePanel()` outside an extension panel throws an error. Inside an editor or a preview, metadata is available and `usePanelTime()` returns `null`.
- **Per-panel values (`usePanel`, `usePanelTime`)** are supplied by a React Context provider that Neo Web wraps around each mounted panel (`ExtensionPanel` for `View`, `useExtensionPanelDraft` for `Editor`/`Options`):
  - When Panel A and Panel B are rendered on the same dashboard, Panel A's subtree reads `{ panel: { id: 'panel-A', ... } }` and Panel A's time-group endpoint from `usePanel()` / `usePanelTime()`, while Panel B's subtree reads Panel B's values—including inside deeply nested child components without prop drilling.
  - Each call to `usePanelTime()` owns its subscriptions. Unmounting one child removes its subscriptions while other children continue to receive commands. A seek from one child skips every listener with the sender's panel ID, including listeners in other children of that panel. Commands from another panel reach each subscribed child. A stale handle shows a toast when used after detach.

## Time Groups (`usePanelTime`)

Creating, editing, and deleting time groups and assigning panels are managed by the dashboard editor (at most one group per panel; `range` and `seek` positions are in-memory runtime state and are not persisted in board files).

| Property / Method | Type and Behavior |
| --- | --- |
| `time.range` | Current query time range: `null` before set, or frozen `{ start, end }` in Unix milliseconds. Updates trigger a React re-render only in components calling `usePanelTime()`. |
| `time.setRange({ start, end })` | Stable method reference while attached to the same group. Updates the group's query range (finite numbers with `start < end`). Invalid inputs or calls after detach are rejected with a toast notice. |
| `time.seek(ms)` | Stable method reference while attached to the same group. Moves playback cursor within the current range (`range.start <= ms <= range.end`). Delivered to other panels in the same group (excluding the sender) without triggering chart data re-queries. |
| `time.onSeek(listener)` | Stable method reference while attached to the same group. Subscribes to `seek(ms)` commands from other panels and returns a cleanup function (`() => void`). Repeated seeks to the same timestamp are delivered each time. |

### Complete Panel Example

Build the following source to `panels/note.mjs` (marking `react`, `react/jsx-runtime`, and `@machbase/neo-web` as external):

```jsx
import React, { useEffect } from 'react';
import { notify, usePanel, usePanelTime } from '@machbase/neo-web';

function View({ settings }) {
    const { panel, surface } = usePanel();
    const time = usePanelTime();
    const onSeek = time?.onSeek;

    useEffect(() => {
        if (!onSeek) return;
        return onSeek(ms => {
            // Handle seek commands from sibling panels in the same time group
            console.debug('seek:', ms);
        });
    }, [onSeek]);

    if (!time) {
        return <p>{panel.title ?? 'Note'}: attach this panel to a time group ({surface}).</p>;
    }

    const { range, setRange, seek } = time;
    const selectRecentMinute = () => {
        const end = Date.now();
        setRange({ start: end - 60_000, end });
        notify('Updated range to last 1 min');
    };

    return <div>
        <p>{settings.note ?? ''}</p>
        <button onClick={selectRecentMinute}>Last 1 min</button>
        <button disabled={!range} onClick={() => range && seek(range.start)}>Seek to start</button>
    </div>;
}

function Options({ settings, onChange, errors }) {
    return (
        <label>
            Note
            <input value={settings.note ?? ''} onChange={e => onChange({ ...settings, note: e.target.value })} />
            {errors.note && <span>{errors.note}</span>}
        </label>
    );
}

export default { View, Options, defaults: { note: '' } };
```

## Board Persistence Schema

Dashboards persist extension panels and time groups under `dashboard` in `.dsh` files:

```json
{
  "dashboard": {
    "syncGroups": [
      { "id": "group-1", "name": "Line A", "panelIds": ["panel-101"] }
    ],
    "panels": [
      {
        "id": "panel-101",
        "type": "Extension",
        "extension": { "installName": "field-note", "typeId": "note", "settings": {} }
      }
    ]
  }
}
```

- Dashboards resolve modules by `extension.installName` and `extension.typeId` (matching the package's `panelType`).
- **Editing a panel preserves its existing `id`** (for both extension panels and built-in panels in a time group).
- `extension.settings` is preserved verbatim as opaque JSON without unit-snapshot or legacy chart compatibility normalization.

## Persistence Scope by Surface

| Surface (`usePanel().surface`) | Persistence Scope for Settings & Time Controls |
| --- | --- |
| Logged-in main dashboard (`main`) | Panel settings and time-group configuration can be edited and saved to board files. |
| Logged-in standalone (`standalone`) & public view (`public`) | Runtime `time.setRange`, `time.seek`, and transient setting changes apply **in memory for the open view only** and are not written to board files. |
| Edit preview (`preview`) | Renders `View` with draft settings and `usePanelTime() === null`. |
