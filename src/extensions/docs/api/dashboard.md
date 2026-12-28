# Dashboard Extension API (`dashboard.panels`)

This document specifies the **`dashboard`** extension point for Neo Web Extension v1: declaring custom dashboard panel modules, implementing the React module contract, using the `@machbase/neo-web` Host SDK with its 13 named exports (`Dialog`, `getLanguage`, `notify`, `onLanguageChange`, `openBoard`, `useBoardActive`, `useBoardRefresh`, `useBoardTime`, `useLanguage`, `usePanel`, `usePanelMenu`, `usePanelSync`, `usePanelTime`), and persisting panel settings and time groups in `.dsh` board files.

For the common `package.json` envelope, `installName` rules, local ZIP layout, shared `@machbase/neo-web` Host SDK, per-install registry format, and view access rules, see [Developer API](../API.md) and [Architecture & Design](../DESIGN.md).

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
          { "panelType": "note", "label": "Field Note", "module": "./panels/note.mjs" }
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
| `module` | Package-relative path starting with `./` and ending in lowercase `.js` or `.mjs`. Segments may contain ASCII alphanumeric, `_`, `-`, `.` (max 255 chars per segment; filename stem without extension max **186 chars** to fit the 64-hex hash suffix). No leading or trailing `.` on any segment, no `..`, no Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`), and not under lowercase `cgi-bin/`. Verified at publish time as a non-empty real file in the fresh release source with exact casing, no case-colliding sibling paths, and no symlinks anywhere along the path. |

## Module Bundling and Browser Loading

Each panel module must be a single-file browser ES module (ESM) whose **`export default`** is the panel definition object (for example, `export default { View, Options, defaults }`; `export function View` or `export default function View` is rejected by the host).

- Neo Web exposes `react` (currently **18.3.1**), `react/jsx-runtime` (production automatic JSX), and `@machbase/neo-web` via `<script type="importmap">`. Mark all three as external during bundling and bundle all other code into the single `.mjs`/`.js` file.
- **Production JSX only**: `react/jsx-dev-runtime` and `react-dom` are **not** in the import map, and React 19-only named exports (such as `use`) are unavailable in React 18.3.1. Do not emit CommonJS (`module.exports`) or development JSX (`jsxDEV`).
- Example `esbuild` production bundle command:

```js
import { buildSync } from 'esbuild';

buildSync({
  entryPoints: ['src/note.tsx'],
  outfile: 'field-note/panels/note.mjs',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', '@machbase/neo-web'],
});
```

- At publish time Neo Web copies verified bytes to an immutable 64-hex content-hashed asset URL (`/public/.neo-extensions-assets/<installName>/<path>.<64hex>.mjs`), preventing stale cache or old/new code mixing during updates. See [Browser Module Loading](../DESIGN.md#browser-module-loading-and-react-sharing).

## Panel Module Contract

The module's `export default` object implements `ExtensionPanelDefinition` ([types.ts](../../types.ts)):

> **Migrating earlier prop-based v1 panels**: Packages built for the earlier prop-based host need a new release. Read panel metadata with `usePanel()`, time with `usePanelTime()`, call the imported `notify` function instead of `host.notify`, and rename the editor's `settingErrors` prop to `errors`. The manifest still uses `apiVersion: 1`, and saved panel settings in `.dsh` files keep their existing shape.

| Export | Requirement & Meaning |
| --- | --- |
| `View({ settings })` | **Required.** React component rendering the panel body. Neo Web JSON-copies saved settings when `View` or the saved settings reference changes (not frozen); treat `settings` as read-only. `View` has no persistence callback. |
| `syncController?: boolean` | Optional. Defaults to `false`. Set to `true` to manage group links and cursor color from this panel. |
| `defaults` | Optional. Plain JSON object used as initial settings for newly created panels (defaults to `{}`). Copied once on creation and **never** shallow- or deep-merged into existing saved panels—handle fallback values for newly added keys in your components. |
| `Editor({ settings, onChange, errors })` | Optional. Main edit body slot (bottom pane in Neo Web's panel editor, running with `surface: 'main'` and `usePanelTime() === null`) receiving an isolated JSON copy of draft `settings`, `onChange(nextSettings)`, and shared per-field `errors`. |
| `Options({ settings, onChange, errors })` | Optional. Right-hand options sidebar slot in Neo Web's panel editor (`surface: 'main'`, `usePanelTime() === null`), receiving an isolated JSON copy of the same draft `settings` and `ExtensionEditorProps` as `Editor`. |
| `validateSettings` | Optional. Plain JavaScript object of synchronous field validators (`Record<string, (value, settings) => string \| undefined>`, not a JS `Map`) run on **Apply** and **Save**; all own string-keyed validators are checked and each validator receives an isolated JSON copy of draft settings. Return `undefined` on success or a **non-empty (non-whitespace) string** on error. Blank/non-string returns or thrown exceptions are normalized by the host into field-named error strings and replace any previous `errors` cleanly (errors also clear on successful Apply/Save or module reload). |

> Both `Editor` and `Options` are optional. They map 1:1 to Neo Web's two editor panes (bottom main area vs right-hand options sidebar) and edit the same draft via separate isolated JSON copies managed by `useExtensionPanelDraft`; simple panels can export only `View` (or `View` + `Options`).

### Component Prop Interfaces

```ts
export type ExtensionSettings = Readonly<Record<string, unknown>>;

export interface ExtensionPanelProps {
  settings: ExtensionSettings;
}

export interface ExtensionEditorProps {
  settings: ExtensionSettings;
  onChange(settings: ExtensionSettings): void;
  errors: Readonly<Record<string, string | undefined>>;
}
```

- **`settings`**: Panel-owned JSON configuration persisted verbatim in the `.dsh` board file.
- **`errors` is a null-prototype map (`Object.create(null)`)**: Inherited keys such as `toString` or `__proto__` are absent so they are never mistaken for field errors. Read field errors directly (`errors.note`) or check ownership with `Object.hasOwn(errors, 'note')` rather than `errors.hasOwnProperty(...)`.
- **`onChange(nextSettings)` replaces the entire settings object**: Passing a partial object such as `onChange({ note: 'new' })` drops all other fields. Always pass the full JSON-serializable object (e.g., `onChange({ ...settings, note: e.target.value })`). Non-object values (`null`, primitives, arrays) are rejected with a toast notification; JSON serialization rules apply (`undefined` properties are omitted, `NaN`/`Infinity` become `null`).
- **Runtime isolation & retry**: Neo Web wraps `View`, `Editor`, and `Options` in panel-scoped React `ErrorBoundary` instances. If a package is not installed, unpublished, fails to load, or throws during rendering, Neo Web displays an isolated unavailable/error card without affecting sibling panels or discarding saved panel settings. A **Retry** action is shown for recoverable registry or module import failures (up to 5 manual retry URLs per asset URL), and omitted for unpublished packages or invalid default exports.

### Standalone TypeScript Declarations

External TypeScript packages do not inherit Neo Web's internal `tsconfig.json` path aliases. Copy the following ambient declaration file (e.g., `src/neo-web.d.ts`) into your package project to type-check `@machbase/neo-web` imports and panel definitions:

```ts
declare module '@machbase/neo-web' {
  import type { ComponentType, ReactElement, ReactNode } from 'react';

  export type ExtensionSurface = 'main' | 'standalone' | 'public' | 'preview';
  export type ExtensionSettings = Readonly<Record<string, unknown>>;

  export interface ExtensionPanelContext {
    readonly surface: ExtensionSurface;
    readonly board: { readonly id?: string; readonly name?: string; readonly path?: string };
    readonly panel: { readonly id: string; readonly title?: string; readonly theme?: string; readonly childBoard?: string };
  }

  export interface ExtensionTimeRange {
    readonly start: number;
    readonly end: number;
  }

  export interface ExtensionSeekOptions { readonly color?: string; }

  export interface ExtensionPanelTime {
    readonly range: ExtensionTimeRange | null;
    setRange(range: ExtensionTimeRange): void;
    seek(ms: number | null, options?: ExtensionSeekOptions): void;
    onSeek(listener: (ms: number | null, options?: ExtensionSeekOptions) => void): () => void;
  }

  export interface ExtensionSyncPanel {
    readonly id: string;
    readonly title: string;
    readonly type: string;
    readonly linked: boolean;
  }

  export interface ExtensionPanelSync {
    readonly panels: readonly ExtensionSyncPanel[];
    readonly linkedPanelIds: readonly string[];
    readonly color: string | undefined;
    readonly canEdit: boolean;
    link(panelId: string): void;
    unlink(panelId: string): void;
    leave(): void;
    setColor(color?: string): void;
  }

  export interface ExtensionPanelProps {
    settings: ExtensionSettings;
  }

  export interface ExtensionEditorProps {
    settings: ExtensionSettings;
    onChange(settings: ExtensionSettings): void;
    errors: Readonly<Record<string, string | undefined>>;
  }

  export type ExtensionSettingValidator = (
    value: unknown,
    settings: ExtensionSettings,
  ) => string | undefined;

  export interface ExtensionPanelDefinition {
    View: ComponentType<ExtensionPanelProps>;
    syncController?: boolean;
    defaults?: ExtensionSettings;
    Editor?: ComponentType<ExtensionEditorProps>;
    Options?: ComponentType<ExtensionEditorProps>;
    validateSettings?: Readonly<Record<string, ExtensionSettingValidator>>;
  }

  export type ExtensionPanelMenuSurface = Exclude<ExtensionSurface, 'preview'>;
  export type ExtensionPanelMenuAnchor = 'setting' | 'child-board' | 'duplicate' | 'delete';
  export type ExtensionPanelMenuPlacement = 'top' | 'bottom' | { readonly before: ExtensionPanelMenuAnchor } | { readonly after: ExtensionPanelMenuAnchor };

  export interface ExtensionPanelMenuItem {
    readonly id: string;
    readonly label: string;
    readonly onSelect: () => void;
    readonly icon?: ReactNode;
    readonly placement?: ExtensionPanelMenuPlacement;
    readonly surfaces?: readonly ExtensionPanelMenuSurface[];
    readonly disabled?: boolean;
    readonly checked?: boolean;
  }

  export interface ExtensionDialogProps {
    open: boolean;
    onClose: () => void;
    title?: ReactNode;
    subtitle?: ReactNode;
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'fit';
    closeOnOverlayClick?: boolean;
    closeOnEsc?: boolean;
    showCloseButton?: boolean;
    footer?: ReactNode;
    confirmLabel?: string;
    onConfirm?: () => void;
    confirmDisabled?: boolean;
    confirmLoading?: boolean;
    cancelLabel?: string;
    children?: ReactNode;
  }

  export function Dialog(props: ExtensionDialogProps): ReactElement | null;
  export function usePanelMenu(items: readonly ExtensionPanelMenuItem[]): void;

  export type ExtensionLanguageListener = (language: string) => void;
  export function getLanguage(): string;
  export function onLanguageChange(listener: ExtensionLanguageListener): () => void;
  export function useLanguage(): string;

  export function notify(message: string): void;
  export function openBoard(path: string): void;
  export function useBoardActive(): boolean;
  export function useBoardRefresh(listener: () => void): void;
  export function usePanel(): ExtensionPanelContext;
  export function useBoardTime(): ExtensionTimeRange | null;
  export function usePanelSync(): ExtensionPanelSync | null;
  export function usePanelTime(): ExtensionPanelTime | null;
}
```

## Host SDK and Panel Hooks

Instead of passing Neo Web APIs and metadata through props on every component, panels import shared APIs and panel-scoped React hooks directly from `@machbase/neo-web`:

```ts
import { Dialog, getLanguage, notify, onLanguageChange, openBoard, useBoardActive, useBoardRefresh, useBoardTime, useLanguage, usePanel, usePanelMenu, usePanelSync, usePanelTime } from '@machbase/neo-web';
```

| Export | Scope & Behavior |
| --- | --- |
| `getLanguage(): string` | Reads the active code, such as `en` (default), `ko`, `ja` or `zh`. This is a plain function. |
| `onLanguageChange(listener): () => void` | Calls `listener(language)` only when the code changes. Call the returned function to unsubscribe. |
| `useLanguage(): string` | React hook for the active code. Language changes update only hook consumers. Unmounting cleans up the subscription. |
| `notify(message: string): void` | App-wide shared function (not a hook—safe inside event handlers and helpers). Displays a Neo Web toast notification from anywhere (`View`, `Editor`, `Options`, or helper functions). |
| `openBoard(path: string): void` | Opens a board file in a new tab. A public board opens the public route, and other pages open the signed-in standalone route. Leading and trailing spaces are trimmed; internal spaces, `#` and `?` are encoded as filename characters. Case of a `.dsh` suffix with a non-empty stem is preserved; otherwise `.dsh` is appended (including for a bare `.DSH` filename). URLs, traversal, controls and empty paths show a toast. |
| `useBoardActive(): boolean` | On main, true while the panel's tab is selected, the editor is closed, and the browser tab is visible (`document.visibilityState !== 'hidden'`). Editor slots and preview follow tab selection and browser visibility. Standalone, public and out-of-board calls return true while the browser tab is visible. Components reading this value subscribe to its changes; unsubscribed panels do not re-render. |
| `useBoardRefresh(listener): void` | Every manual Refresh click in main, standalone or public calls the latest listener once, even with equal timestamps. Auto-refresh, time shifts, picker changes, preview, editor slots and out-of-board calls produce no event. The hook cleans up automatically and dispatch alone causes no render. |
| `usePanel(): ExtensionPanelContext` | Panel-scoped React hook. Returns `{ surface, board, panel }` for the enclosing panel (`View`, `Editor`, `Options`, and any nested child component). |
| `useBoardTime(): ExtensionTimeRange \| null` | Reads the top time picker on the enclosing board, independently of time-group membership. Available in main, standalone, public, edit preview, Editor and Options. Returns a frozen pair of finite Unix millisecond values with `start < end`, or `null` outside a board or while bounds are unavailable. Equal bounds keep the same reference, including after Refresh. |
| `usePanelSync(): ExtensionPanelSync \| null` | Reads peers, links and cursor color. Returns `null` outside an extension panel. Check `canEdit` before editing. |
| `usePanelTime(): ExtensionPanelTime \| null` | Panel-scoped React hook. Connects to the panel's dashboard time group and subscribes to `range` updates. Returns `null` when the panel is not in a time group, in `preview`, or inside `Editor`/`Options`. Panels (and sibling subtrees) that do not call `usePanelTime()` do not re-render on group range changes. |
| `Dialog(props)` | Opens a themed host dialog. Its body and footer can use panel hooks. |
| `usePanelMenu(items): void` | Registers actions in the current panel menu and removes them on unmount. |

### Reading the language and observing changes

All three APIs are app-wide and read-only. They work in main, standalone, public, preview, `View`, `Editor`, `Options`, inside `Dialog` and outside boards. The SDK has no language setter. Use `getLanguage()` in helpers or `validateSettings` and call `useLanguage()` at the top level of a React component.

`onLanguageChange` does not call the listener on registration. The `watchLanguage` example reads the initial value once and then observes changes, including those applied from another tab. Call the function returned by `watchLanguage` when finished. Delivery skips listeners removed during the notification. A non-function argument shows a toast and returns a harmless cleanup function. A thrown error or rejected promise from one listener shows a toast and leaves other listeners running.

```tsx
import { getLanguage, onLanguageChange, useLanguage } from '@machbase/neo-web';

export function LanguageLabel() {
  const language = useLanguage();
  return <span>{language === 'ko' ? '언어' : 'Language'}</span>;
}

export function watchLanguage(update: (code: string) => void) {
  update(getLanguage());
  return onLanguageChange(update);
}
```

### Dialogs and panel menus

Render `Dialog` with `open` and set it to false in `onClose`. In a live View, preview, Editor or Options, hooks in the body and footer read the enclosing panel's context. Set `title`, `subtitle` and `size` to customize the dialog. The default size is `fit`. The close button, Escape and clicks on the backdrop are enabled by default. Use `showCloseButton`, `closeOnEsc` and `closeOnOverlayClick` to switch them off individually.

The default footer shows Cancel and adds Confirm when you supply `onConfirm`. Set `open` to false in your confirmation handler to dismiss. Use `cancelLabel` and `confirmLabel` to name the buttons. Both `confirmDisabled` and `confirmLoading` prevent confirmation. Supply `footer` to replace the entire footer or `null` to hide it. Callback failures show a toast. A failed close dismisses the dialog and a failed confirmation allows retry. To reopen after a close failure, change `open` to false and then to true.

Call `usePanelMenu(items)` in the View or its descendants. An inline array always supplies the latest committed `onSelect` callback. Unchanged visible fields keep the menu stable. When a menu action opens a dialog, pressing Escape returns focus to the panel menu button.

- The default surface is `['main']`. The default placement is `{ before: 'delete' }`. Include `standalone` or `public` in `surfaces` to show the item there.
- Positions run from `top` through `setting`, `child-board`, `duplicate`, `delete` to `bottom`. Use `before` or `after` at any of the four anchors. An absent host button keeps its position in this sequence. Items sharing a position follow hook registration order and then array order.
- Standalone and public menus contain matching actions and the optional linked board. With zero matching actions the existing linked-board button appears alone, or the toolbar is empty. Preview, Editor, Options and calls outside a panel skip registration.
- Blank IDs or labels and invalid callbacks are skipped. The first matching item with a given ID wins. Pass an optional React element or node in `icon` to align with host menu icons. `disabled` blocks selection and `checked` exposes a toggle state. Unmounting a hook or panel removes its items.

### Hook Return Types

```ts
export type ExtensionSurface = 'main' | 'standalone' | 'public' | 'preview';

export interface ExtensionPanelContext {
  readonly surface: ExtensionSurface;
  readonly board: { readonly id?: string; readonly name?: string; readonly path?: string };
  readonly panel: { readonly id: string; readonly title?: string; readonly theme?: string; readonly childBoard?: string };
}

export interface ExtensionTimeRange {
  readonly start: number;
  readonly end: number;
}

export interface ExtensionSeekOptions { readonly color?: string; }

export interface ExtensionPanelTime {
  readonly range: ExtensionTimeRange | null;
  setRange(range: ExtensionTimeRange): void;
  seek(ms: number | null, options?: ExtensionSeekOptions): void;
  onSeek(listener: (ms: number | null, options?: ExtensionSeekOptions) => void): () => void;
}

export interface ExtensionSyncPanel {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly linked: boolean;
}

export interface ExtensionPanelSync {
  readonly panels: readonly ExtensionSyncPanel[];
  readonly linkedPanelIds: readonly string[];
  readonly color: string | undefined;
  readonly canEdit: boolean;
  link(panelId: string): void;
  unlink(panelId: string): void;
  leave(): void;
  setColor(color?: string): void;
}
```

### How Panel Context Is Bound at Runtime

- **Global APIs (`getLanguage`, `notify`, `onLanguageChange`, `openBoard`, `useLanguage`)** are single module exports shared across the entire Neo Web application—never recreated per panel.
- Calling `usePanel()` outside an extension panel throws an error. Calling `useBoardTime()` outside a dashboard returns `null` without throwing. Inside `Editor` or `Options` (`surface: 'main'`) and edit `preview` (`surface: 'preview'`), `usePanel()` metadata and read-only `useBoardTime()` are available while `usePanelTime()` returns `null`. Panels (and sibling subtrees) that do not call `useBoardTime()` do not re-render from `useBoardTime()` context updates.
- **ID lifetimes**: `panel.id` is a stable UUID assigned as soon as a panel draft is created (shared across `Editor`, `Options`, `preview`, and the saved `.dsh` panel, and preserved across edits). `board.id` identifies the currently open main dashboard tab (it can differ if the same `.dsh` file is opened in another tab; standalone and public views pass the `.dsh` file's saved `id`, or `undefined` if omitted).
- **Per-panel values (`usePanel`, `usePanelSync`, `usePanelTime`)** are supplied by a React Context provider that Neo Web wraps around each mounted panel (`ExtensionPanelRenderer` for `View`, `useExtensionPanelDraft` for `Editor`/`Options`):
  - When Panel A and Panel B are rendered on the same dashboard, Panel A's subtree reads `{ panel: { id: 'panel-A', ... } }` and Panel A's time-group endpoint from `usePanel()` / `usePanelTime()`, while Panel B's subtree reads Panel B's values—including inside deeply nested child components without prop drilling.
  - Each call to `usePanelTime()` owns its subscriptions. Unmounting one child removes its subscriptions while other children continue to receive commands. A seek from one child skips every listener with the sender's panel ID, including listeners in other children of that panel. Commands from another panel reach each subscribed child. A stale handle shows a toast when used after detach.

## Linking panels (`usePanelSync`)

`sync.panels` lists eligible peers in board order. Each entry has `id`, `title`, `type` and `linked`. A blank title falls back to the ID. The list excludes this panel and panels with missing or duplicate IDs. `sync.linkedPanelIds` contains just the linked peer IDs. The returned object, arrays and entries are frozen.

- `sync.canEdit` requires `syncController: true` on the currently loaded definition and a supported group format. Only `Editor`, `Options` and their nested `Dialog` components can edit. Loading or unavailable modules cannot edit. `View` reads live links in `main`, `standalone` and `public`. Preview reads the draft immediately. Read-only edits show a toast and leave the data unchanged.
- `sync.link(id)` links a listed peer to this panel. If Video A already follows Chart 1, linking Video B to Chart 1 connects all three. If Video B already follows Chart 2, all four panels now share one group. Linking an existing peer again has no effect.
- All controllers in a group have equal rights. `sync.unlink(id)` removes a peer, including another controller. `sync.leave()` removes this panel. A group survives only with at least two valid panels and at least one controller. Losing the last controller dissolves the group even when several charts remain.
- `sync.color` reads the cursor color. Pass a CSS color to `sync.setColor('blue')` or clear it with `sync.setColor()` or `sync.setColor('')`. A color selected before linking stays in the draft. When linking, the host uses this group's color, then the target group's color, then the pending color. Invalid colors or link targets show a toast and have no effect.

Save commits settings and changed groups together. If another edit changed the same group or claimed a new peer, Save keeps the draft open without writing. Saving as a built-in panel discards the link draft. Returning to the same extension before saving restores it. Discarding the edit drops the link draft. If the same module temporarily loses controller rights, the editor hides the draft and blocks Save. When those rights return, the editor restores settings and links and issues new commands. Earlier commands remain invalid. Replacing the module with one that has no controller role discards the link draft. Saving a role change rechecks the affected group. Range and seek updates leave this hook's snapshot alone.

## Time Groups (`usePanelTime`)

Each panel belongs to at most one time group. The range and seek position live in memory for the current board session.

| Property / Method | Type and Behavior |
| --- | --- |
| `time.range` | Current query time range: `null` before set, or frozen `{ start, end }` in Unix milliseconds. Updates trigger a React re-render in components calling `usePanelTime()` (and their descendants per standard React rendering; in large panels, place `usePanelTime()` inside a small child component to keep heavy siblings static). |
| `time.setRange({ start, end })` | Stable method reference while attached to the same group. Updates the group's query range (finite numbers with `start < end`). Invalid inputs or calls after detach are rejected with a toast notice. |
| `time.seek(ms, options?)` | Stable method reference while attached to the same group. Moves playback cursor within the current range (`range.start <= ms <= range.end`). Pass `null` to clear the cursor, even before the group has a range. Both commands reach sibling panels without triggering chart data queries. Invalid timestamps and detached handles show a toast. |
| `time.onSeek(listener)` | Stable method reference while attached to the same group. Subscribes to `seek(ms)` commands from other panels and returns a cleanup function (`() => void`). Repeated timestamps and repeated clears are each delivered. The callback receives `ms` and optional `{ color }`. Update older numeric listeners to handle `null` before doing arithmetic. |

Omitting options or passing `color: undefined` preserves a one-argument call. Supply a literal CSS color such as `#8ac`, `red`, `rgb(12, 34, 56)` or `hsl(120, 50%, 50%)`. Invalid options or colors show a toast and skip delivery. Charts use the per-seek color, group color or `#f59e0b` in that order. Changing the group color updates a visible cursor that has no per-seek override.

### Complete Panel Example

Save the following TypeScript source as `src/note.tsx` (alongside the ambient `src/neo-web.d.ts` declaration above) and bundle it to `field-note/panels/note.mjs` with the `esbuild` script above (marking `react`, `react/jsx-runtime`, and `@machbase/neo-web` as external). Keeping time controls in a dedicated child component isolates range-update re-renders, and rendering the note unconditionally ensures edit `preview` always displays the applied settings (while host `title`, `theme`, and `childBoard` update preview live):

```tsx
import { useEffect, useState } from 'react';
import {
    Dialog,
    usePanelMenu,
    notify,
    openBoard,
    useBoardActive,
    useBoardRefresh,
    usePanel,
    usePanelSync,
    usePanelTime,
    useBoardTime,
    type ExtensionEditorProps,
    type ExtensionPanelDefinition,
    type ExtensionPanelProps,
} from '@machbase/neo-web';

function TimeControls() {
    const { surface } = usePanel();
    const time = usePanelTime();
    const boardTime = useBoardTime();
    const active = useBoardActive();
    useBoardRefresh(() => notify("Board refreshed"));

    const activeRange = time?.range ?? boardTime;
    const onSeek = time?.onSeek;

    useEffect(() => {
        if (!onSeek) return;
        return onSeek(ms => {
            // Handle seek commands from sibling panels in the same time group
            console.debug(ms === null ? 'Cursor cleared' : `Cursor at ${ms} ms`);
        });
    }, [onSeek]);

    if (!active) return null;
    if (!time) {
        return <small>{surface} · {activeRange ? `${activeRange.start} – ${activeRange.end} ms` : 'Waiting for board time'}</small>;
    }

    const { range, setRange, seek } = time;
    const selectRecentMinute = () => {
        const end = Date.now();
        setRange({ start: end - 60_000, end });
        notify('Updated range to last 1 min');
    };

    return (
        <div>
            <output>{activeRange && `${activeRange.start} – ${activeRange.end} ms`}</output>
            <button onClick={selectRecentMinute}>Last 1 min</button>
            <button disabled={!range} onClick={() => range && seek(range.start, { color: '#38bdf8' })}>Seek to start</button>
            <button onClick={() => seek(null)}>Clear cursor</button>
        </div>
    );
}

function View({ settings }: ExtensionPanelProps) {
    const { panel } = usePanel();
    const link = panel.childBoard;
    const [open, setOpen] = useState(false);
    usePanelMenu([{ id: 'show-note', label: 'Show note', surfaces: ['main', 'standalone', 'public'], onSelect: () => setOpen(true) }]);
    return (
        <div>
            <h4>{panel.title ?? 'Field Note'}</h4>
            <p>{String(settings.note ?? '')}</p>
            {link && <button onClick={() => openBoard(link)}>Open linked board</button>}
            <Dialog open={open} onClose={() => setOpen(false)} title={panel.title}>
                {String(settings.note ?? '')}
            </Dialog>
            <TimeControls />
        </div>
    );
}

function PanelLinks() {
    const sync = usePanelSync();
    if (!sync?.canEdit) return null;
    return <fieldset>
        <legend>Linked panels</legend>
        {sync.panels.map(peer => (
            <label key={peer.id}>
                <input type="checkbox" checked={peer.linked}
                    onChange={event => event.target.checked ? sync.link(peer.id) : sync.unlink(peer.id)} />
                {peer.title}
            </label>
        ))}
        <button type="button" onClick={() => sync.leave()}>Leave group</button>
    </fieldset>;
}

function Options({ settings, onChange, errors }: ExtensionEditorProps) {
    return (
        <>
            <label>
                Note
                <input
                    value={String(settings.note ?? '')}
                    onChange={e => onChange({ ...settings, note: e.target.value })}
                />
                {errors.note && <span>{errors.note}</span>}
            </label>
            <PanelLinks />
        </>
    );
}

const validateSettings = {
    note: (value: unknown) => (typeof value === 'string' && value.trim().length > 0 ? undefined : 'Note is required.'),
};

export default { View, Options, syncController: true, defaults: { note: '' }, validateSettings } satisfies ExtensionPanelDefinition;
```

## Board Persistence Schema

Dashboards persist extension panels and time groups under `dashboard` in `.dsh` files:

```json
{
  "dashboard": {
    "syncGroups": [
      { "id": "group-1", "name": "", "panelIds": ["panel-101", "panel-102"], "color": "#38bdf8" }
    ],
    "panels": [
      {
        "id": "panel-101",
        "type": "Extension",
        "title": "Field Note",
        "theme": "dark",
        "childBoard": "work/Details.DSH",
        "extension": { "installName": "field-note", "typeId": "note", "syncController": true, "settings": {} }
      },
      {
        "id": "panel-102",
        "type": "Extension",
        "title": "Second Note",
        "extension": { "installName": "field-note", "typeId": "note", "syncController": true, "settings": {} }
      }
    ]
  }
}
```

- Dashboards resolve modules by `extension.installName` and `extension.typeId` (matching the package's `panelType`).
- **Editing a panel preserves its existing `id`** (for both extension panels and built-in panels in a time group).
- The host **Panel option** section edits the title, theme and linked board file. Choosing another extension type preserves these fields and panel ID. An omitted `theme` follows the host surface, and an empty `childBoard` hides the linked-board menu item. Missing or invalid group colors preserve group membership when loading `.dsh` files.
- Save records `panel.extension.syncController: true` only for controllers. The board and panel deletion use this stored role even when the module is offline. All built-in panels are passive members.
- **Time-group normalization**: Duplicate `syncGroups[].id` entries are skipped, and if a `panelId` appears in multiple groups, the first group in file order owns it.
- `extension.settings` is preserved verbatim as opaque JSON without unit-snapshot or legacy chart compatibility normalization.

## Persistence Scope by Surface

| Surface (`usePanel().surface`) | Persistence Scope for Settings & Time Controls |
| --- | --- |
| Logged-in main dashboard (`main`) | `View` reads live links. `Editor` and `Options` can edit the link draft and receive `null` from `usePanelTime()`. |
| Logged-in standalone (`standalone`) & public view (`public`) | Runtime `time.setRange`, `time.seek`, and transient setting changes apply **in memory for the open view only** and are not written to board files. |
| Edit preview (`preview`) | Renders `View` with read-only draft links, applied settings and `usePanelTime() === null`. `preview`, `Editor`, and `Options` all have read-only access to the board range via `useBoardTime()`. |
