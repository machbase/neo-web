# Dashboard Extension API (`dashboard.panels`)

This document specifies the **`dashboard`** extension point for Neo Web Extension v1: declaring custom dashboard panel modules, implementing the React module contract, persisting panel settings in board files, and synchronizing query ranges and playback cursors across panels via time groups.

For the common `package.json` envelope, `installName` rules, per-install registry format, and view access rules, see [Developer API](../API.md) and [Architecture & Design](../DESIGN.md).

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

- Neo Web exposes `react` and `react/jsx-runtime` via `<script type="importmap">`. Mark both as external during bundling and bundle all other code into the single `.mjs`/`.js` module file.
- At publish time Neo Web copies verified bytes to an immutable 64-hex content-hashed asset URL (`/public/.neo-extensions-assets/<installName>/<path>.<64hex>.mjs`), preventing stale cache or old/new code mixing during updates. See [Browser Module Loading](../DESIGN.md#browser-module-loading-and-react-sharing).

## Panel Module Contract

The module's `export default` object implements `ExtensionPanelDefinition` ([types.ts](../../types.ts)):

| Export | Requirement & Meaning |
| --- | --- |
| `View({ settings, context, time, host })` | **Required.** React component rendering the panel body. `settings` is a read-only deep clone per render so panel code cannot mutate saved board state. |
| `defaults` | Optional. Plain JSON object used as initial settings for newly created panels (defaults to `{}`). Never overwrites existing saved panel settings. |
| `Editor({ settings, onChange, settingErrors, context, host })` | Optional. Main edit body component receiving draft `settings`, `onChange(nextSettings)`, and per-field `settingErrors`. |
| `Options({ settings, onChange, settingErrors, context, host })` | Optional. Right-hand options component receiving the same `ExtensionEditorProps` as `Editor`. |
| `validateSettings` | Optional. Map of field validators `{ [field]: (value, settings) => string \| undefined }` returning `undefined` on success or an error message string. |

### Prop Interfaces

```ts
export type ExtensionSurface = 'main' | 'standalone' | 'public' | 'preview';

export interface ExtensionPanelContext {
  surface: ExtensionSurface;
  board: { id?: string; name?: string; path?: string };
  panel: { id: string; title?: string };
}

export type ExtensionSettings = Readonly<Record<string, unknown>>;

export interface ExtensionPanelProps {
  settings: ExtensionSettings;
  context: ExtensionPanelContext;
  host: { notify(message: string): void };
  time: ExtensionPanelTime | null;
}

export interface ExtensionEditorProps extends Omit<ExtensionPanelProps, 'time'> {
  onChange(settings: ExtensionSettings): void;
  settingErrors: Readonly<Record<string, string>>;
}
```

- `context` provides current board, panel, and surface (`main` / `standalone` / `public` / `preview`) metadata.
- `host` provides auxiliary Neo Web UI helpers (`host.notify(message)`). Additional host helpers can be expanded as needed without breaking `apiVersion: 1`.
- **Runtime isolation**: Neo Web wraps `View` in a React `ErrorBoundary` scoped to the panel. If a package is not installed, unpublished, fails to load, or throws during rendering, Neo Web displays an isolated unavailable/error card (with a retry action when recoverable) without affecting sibling panels or discarding saved panel settings.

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

## Time Groups (`time` Prop)

Creating, editing, and deleting time groups and assigning panels are managed by the dashboard editor (at most one group per panel; `range` and `seek` positions are in-memory runtime state and are not persisted in board files).

The host manages React subscription and teardown directly and passes a **`time`** object connected to the panel's group into `View`. If the panel is not in a group or is rendered in edit preview (`surface === 'preview'`), `time` is `null`.

```ts
export interface ExtensionPanelTime {
  range: { start: number; end: number } | null;
  setRange(range: { start: number; end: number }): void;
  seek(ms: number): void;
  onSeek(listener: (ms: number) => void): () => void;
}
```

| Property / Method | Type and Behavior |
| --- | --- |
| `time.range` | Current query time range: `null` before set, or frozen `{ start, end }` in Unix milliseconds. |
| `time.setRange({ start, end })` | Updates the group's query range (finite numbers with `start < end`). Invalid inputs or calls after detach are rejected by the host with a toast notice. |
| `time.seek(ms)` | Moves playback cursor within the current range (`range.start <= ms <= range.end`). Delivered to other panels in the same group (excluding the sender) without triggering chart data re-queries. |
| `time.onSeek(listener)` | Subscribes to `seek(ms)` commands from other panels and returns a cleanup function (`() => void`). Repeated seeks to the same timestamp are delivered each time. |

### Complete Panel Example

Build the following source to `panels/note.mjs` (marking `react` and `react/jsx-runtime` as external). Because the host owns group lookup, subscription, and disposal, the panel only renders UI and invokes actions:

```jsx
import React, { useEffect } from 'react';

function View({ time }) {
    useEffect(() => {
        if (!time) return;
        return time.onSeek(ms => {
            // Handle seek commands from sibling panels in the same time group
            console.debug('seek:', ms);
        });
    }, [time]);

    if (!time) return <p>Attach this panel to a time group to use time controls.</p>;

    const { range, setRange, seek } = time;
    const selectRecentMinute = () => {
        const end = Date.now();
        setRange({ start: end - 60_000, end });
    };

    return <div>
        <button onClick={selectRecentMinute}>Last 1 min</button>
        <button disabled={!range} onClick={() => range && seek(range.start)}>Seek to start</button>
    </div>;
}

export default { View, defaults: {} };
```

## Persistence Scope by Surface

| Surface | Persistence Scope for Settings & Time Controls |
| --- | --- |
| Logged-in main dashboard (`main`) | Panel settings and time-group configuration can be edited and saved to board files. |
| Logged-in standalone (`standalone`) & public view (`public`) | Runtime `time.setRange`, `time.seek`, and transient setting changes apply **in memory for the open view only** and are not written to board files. |
| Edit preview (`preview`) | Renders `View` with draft settings and `time = null`. |
