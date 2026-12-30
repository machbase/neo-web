import type { EditorDraftSession } from '../createPanel/editorSession';
import { editorFor } from '../createPanel/editorDefinition';
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/design-system/components/Button';
import { ErrorBoundary, ErrorCard } from '@/design-system/components/ErrorBoundary';
import { isJsonObject, type ExtensionPanelDefinition, type ExtensionSettings } from '@/extensions/types';
import { notify } from '@machbase/neo-web';
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import { BoardSyncContext, type BoardSyncBinding, type SyncResult } from '@/dashboardRuntime/boardContext';
import { uniquePanel } from '@/utils/dashboardGridPosition';
import { generateUUID } from '@/utils/generateUUID';
import {
    commitSyncGroupChanges, isSyncController, leaveSyncGroup, linkSyncPanel, pruneSyncGroups, readSyncGroups, readSyncPeerPanels,
    resolveSyncGroupDraft, setSyncGroupColor, unlinkSyncPanel, unsupportedGroups, type DashboardSyncGroup,
} from '@/utils/dashboardSyncGroups';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';
import { ExtensionSlot } from './ExtensionSlot';
import { isPanelDefinition, panelModuleMessage, panelModuleUrl, usePanelModule } from './usePanelModule';

type EditorSlot = 'Editor' | 'Options';

type SyncDraft = { groups: DashboardSyncGroup[]; pendingColor?: string };

type ControllerRole = { controller?: boolean; error?: string };
function readSyncController(definition?: ExtensionPanelDefinition): ControllerRole {
    try {
        return { controller: definition && definition.syncController === true };
    } catch (error) {
        return { error: `Cannot read extension syncController: ${formatValidationError(error)}` };
    }
}

function withSelf(panels: unknown, selfId: string, controller?: boolean) {
    const source = Array.isArray(panels) ? panels : [];
    if (!selfId || controller === undefined) return source;
    const self = { id: selfId, type: 'Extension', extension: { syncController: controller } };
    return source.some(item => item?.id === selfId)
        ? source.map(item => item?.id === selfId ? self : item)
        : [...source, self];
}

function canEditSelf(panels: unknown, selfId: string, isEdit: boolean) {
    return Array.isArray(panels) && Boolean(selfId?.trim()) &&
        (isEdit ? Boolean(uniquePanel(panels, selfId)) : !panels.some(panel => panel?.id === selfId));
}

function useSyncDraft(selfId: string, dashboard: any, session: EditorDraftSession, isEdit: boolean, registryReady: boolean, definition?: ExtensionPanelDefinition) {
    const controller = registryReady ? readSyncController(definition).controller : undefined;
    const panels = useMemo(() => readSyncPeerPanels(dashboard?.panels, selfId), [dashboard?.panels, selfId]);
    const draftPanels = useMemo(() => withSelf(dashboard?.panels, selfId, controller), [dashboard?.panels, selfId, controller]);
    const unsupportedFormat = unsupportedGroups(dashboard?.syncGroups);
    const canEdit = controller === true && !unsupportedFormat && canEditSelf(dashboard?.panels, selfId, isEdit);
    // A restored permission issues new commands. Old callbacks must stay revoked.
    const permissionRef = useRef({ definition, canEdit });
    if (permissionRef.current.canEdit !== canEdit || permissionRef.current.definition !== definition) {
        permissionRef.current = { definition, canEdit };
    }
    const lastController = useRef<ExtensionPanelDefinition>();
    function currentRole(): ControllerRole {
        const permission = permissionRef.current;
        const unavailable = 'Refresh the extension catalog before saving panel links.';
        if (permission.definition !== definition) return { error: unavailable };
        const role = readSyncController(definition);
        // A temporary loss on the same definition must not save a passive replacement.
        const lost = role.controller === false && (controller || lastController.current === definition);
        if (!role.error && !lost) return role;
        if (permission.canEdit) permissionRef.current = { definition, canEdit: false };
        return { error: role.error ?? unavailable };
    }
    const [original] = useState<SyncDraft>(() => ({ groups: readSyncGroups(dashboard?.syncGroups) }));
    const [draft, publish] = useState(original);
    // Both slots can issue several commands before React renders the next snapshot.
    const current = useRef(draft);
    const visible = canEdit ? draft : original;
    const previewSync = useMemo(() => ({
        ...visible, groups: resolveSyncGroupDraft(original.groups, visible.groups, draftPanels).visible, panels, canEdit: false as const, unsupportedFormat,
    }), [original, visible, draftPanels, panels, unsupportedFormat]);

    // Suspend a draft while its own definition cannot act. A replacement passive module discards it.
    useEffect(() => {
        if (controller) lastController.current = definition;
        else if (controller === false && lastController.current !== definition) {
            current.current = original;
            publish(original);
        }
    }, [controller, definition, original]);

    function editable(currentBoard: EditorDraftSession['currentBoard']): BoardSyncBinding {
        if (!canEdit) return previewSync;
        const permission = permissionRef.current;
        const authorized = () => permissionRef.current === permission && permission.canEdit && currentRole().controller === true;
        function change(update: (state: SyncDraft) => SyncDraft, peerId?: string): SyncResult {
            if (!authorized()) return 'readOnly';
            const live = currentBoard()?.dashboard;
            if (!live) return 'readOnly';
            if (unsupportedGroups(live.syncGroups)) return 'unsupportedFormat';
            if (!canEditSelf(live.panels, selfId, isEdit)) return 'readOnly';
            const latestPanels = withSelf(live.panels, selfId, controller);
            if (peerId !== undefined && !readSyncPeerPanels(latestPanels, selfId).some(peer => peer.id === peerId)) return 'invalidPeer';
            const previous = current.current;
            const groups = resolveSyncGroupDraft(original.groups, previous.groups, latestPanels).visible;
            const next = update({ ...previous, groups });
            if (next.groups === groups) {
                if (next.pendingColor === previous.pendingColor) return;
                next.groups = previous.groups;
            } else {
                // Only visible records are editable. Hidden claims are resolved from the final draft.
                const active = new Map(groups.map(group => [group.id, group]));
                const edited = new Map(pruneSyncGroups(next.groups, latestPanels).map(group => [group.id, group]));
                next.groups = previous.groups.flatMap(group => {
                    const before = active.get(group.id);
                    if (!before) return group;
                    const after = edited.get(group.id);
                    edited.delete(group.id);
                    if (before === after) return group;
                    if (!after) return [];
                    if (before.panelIds === after.panelIds) return { ...after, panelIds: group.panelIds };
                    return after;
                }).concat([...edited.values()]);
            }
            session.markDirty();
            current.current = next;
            publish(next);
        }
        function membership(edit: (state: SyncDraft) => DashboardSyncGroup[], peerId?: string) {
            return change(previous => {
                const groups = edit(previous);
                return groups === previous.groups ? previous : { groups };
            }, peerId);
        }
        return {
            ...previewSync,
            // The SDK rechecks this binding before each command and owns the read-only toast.
            get canEdit() { return authorized(); },
            link: id => membership(({ groups, pendingColor }) => linkSyncPanel(groups, selfId, id, generateUUID, pendingColor), id),
            unlink: id => membership(({ groups }) => unlinkSyncPanel(groups, selfId, id), id),
            leave: () => membership(({ groups }) => leaveSyncGroup(groups, selfId)),
            setColor: color => change(({ groups }) => groups.some(group => group.panelIds.includes(selfId))
                ? { groups: setSyncGroupColor(groups, selfId, color) } : { groups, pendingColor: color }),
        };
    }

    function commitSyncGroups(liveGroups: unknown, livePanels: unknown) {
        const role = currentRole();
        const saved = Array.isArray(livePanels) && uniquePanel(livePanels, selfId);
        if (role.error || role.controller !== isSyncController(saved)) return 'conflict' as const;
        if (!role.controller || !registryReady) return;
        return commitSyncGroupChanges(original.groups, current.current.groups, liveGroups, livePanels);
    }
    return { editable, previewSync, currentRole, commitSyncGroups };
}

const noSubscription = () => () => {};
const emptyErrors = (): Record<string, string | undefined> => Object.create(null);

// Validators are synchronous. Consume a rejected promise even when the caller
// only checks whether the initial preview is safe to render.
function checkField(check: unknown, field: string, snapshot: string): string | undefined {
    if (typeof check !== 'function') return `Invalid validator for "${field}".`;
    const copy: ExtensionSettings = JSON.parse(snapshot);
    const value = Object.prototype.hasOwnProperty.call(copy, field) ? copy[field] : undefined;
    const result = check(value, copy);
    if (result === undefined || (typeof result === 'string' && result.trim())) return result;
    if (result !== null && (typeof result === 'object' || typeof result === 'function')) {
        void Promise.resolve(result).catch(() => {});
    }
    return `Invalid validation result for "${field}".`;
}

function formatValidationError(error: unknown): string {
    try {
        if (error instanceof Error && typeof error.message === 'string' && error.message.trim()) {
            return error.message.trim();
        }
        const text = String(error).trim();
        return text || 'Validation failed.';
    } catch {
        return 'Validation failed.';
    }
}

export function useExtensionPanelDraft(panel: any, board: any, saved: any, session: EditorDraftSession, isEdit?: boolean) {
    const initialEdit = useRef(saved !== undefined);
    const setPanel = session.edit;
    const { t } = useTranslation();
    const extension = editorFor(panel.type).editor === 'module' ? panel.extension : undefined;
    const { state: loaded, retry } = usePanelModule('main', extension?.installName, extension?.typeId);
    const store = getRegistryStore('main');
    const isSuspended = useCallback(() => store.isSuspended(extension?.installName), [store, extension?.installName]);
    const currentPublication = () => extension && store.getSnapshot().snapshot.installs.get(extension.installName);
    // A successful read may publish different requirements under the same module URL.
    // The record also fences callbacks between a withdrawal and React's next commit.
    const registry = useSyncExternalStore(extension ? store.subscribe : noSubscription, store.getSnapshot);
    const publication = extension && registry.snapshot.installs.get(extension.installName);
    const url = useMemo(() => publication && panelModuleUrl(registry.snapshot, extension.installName, extension.typeId),
        [publication, registry.snapshot, extension?.installName, extension?.typeId]);
    // The registry can render before the module subscription has published its loading state.
    const state = loaded.status === 'loaded' && loaded.url !== url ? { status: 'loading' as const } : loaded;
    const definition = publication && state.status === 'loaded' && isPanelDefinition(state.definition) ? state.definition : undefined;
    // A failed refresh retains the last catalog for display, but cannot authorize link edits.
    const sync = useSyncDraft(panel.id, board?.dashboard, session, isEdit ?? initialEdit.current, registry.status === 'ready', definition);
    const syncSuspended = useCallback(() => isSuspended() || store.getSnapshot().status !== 'ready', [isSuspended, store]);
    // Per-slot monotonic tokens invalidate stale callbacks across republish, v1 -> v2 -> v1
    // rollback, select(), unmount, and ErrorBoundary catch/Retry. definitionToken tracks only
    // definition/select changes so ErrorBoundary onError does not trigger an immediate auto-reset.
    const slotTokenRef = useRef<{ definition: ExtensionPanelDefinition | undefined; definitionToken: number; Editor: number; Options: number }>({
        definition: undefined,
        definitionToken: 0,
        Editor: 0,
        Options: 0,
    });
    if (slotTokenRef.current.definition !== definition) {
        slotTokenRef.current = {
            definition,
            definitionToken: slotTokenRef.current.definitionToken + 1,
            Editor: slotTokenRef.current.Editor + 1,
            Options: slotTokenRef.current.Options + 1,
        };
    }
    const lastPublication = useRef(publication);
    if (lastPublication.current !== publication) {
        lastPublication.current = publication;
        session.advance();
    }
    const definitionToken = slotTokenRef.current.definitionToken;
    const [slotEpoch, setSlotEpoch] = useState<{ Editor: number; Options: number }>({ Editor: 0, Options: 0 });
    useEffect(() => () => {
        slotTokenRef.current = {
            definition: undefined,
            definitionToken: slotTokenRef.current.definitionToken + 1,
            Editor: slotTokenRef.current.Editor + 1,
            Options: slotTokenRef.current.Options + 1,
        };
    }, []);
    const [errors, setErrors] = useState<Record<string, string | undefined>>(emptyErrors);
    const sameSavedType = saved?.type === 'Extension' && extension?.installName === saved.extension?.installName && extension?.typeId === saved.extension?.typeId;
    const settings = useMemo<ExtensionSettings>(() => {
        try {
            const initial = extension?.settings ?? (sameSavedType ? {} : definition?.defaults);
            if (!isJsonObject(initial)) return {};
            const copy = JSON.parse(JSON.stringify(initial));
            return isJsonObject(copy) ? copy : {};
        } catch { return {}; }
    }, [extension?.settings, definition, sameSavedType]);

    // Clear stale field errors if the loaded panel module definition changes.
    useEffect(() => { setErrors(emptyErrors()); }, [definition]);

    // Materialize defaults once. A later publish while this editor is open keeps its draft.
    useEffect(() => {
        if (definition && extension && extension.settings === undefined && !sameSavedType) {
            session.sync((previous: any) => previous.extension === extension
                ? { ...previous, extension: { ...extension, settings } } : previous);
        }
    }, [definition, extension, sameSavedType, session, settings]);

    const drafts = useRef(new Map<string, typeof extension>());
    const draftId = useRef<string>();
    const draftKey = (name: string, type: string) => JSON.stringify([name, type]);
    useEffect(() => {
        if (!extension) return;
        drafts.current.set(draftKey(extension.installName, extension.typeId), extension);
    }, [extension, panel.title, panel.theme, panel.childBoard]);

    function select(installName: string, typeId: string) {
        // Built-in controls create temporary render IDs. Extensions share the saved panel ID.
        draftId.current ??= saved?.id ?? panel.id ?? generateUUID();
        const id = draftId.current;
        const active = drafts.current.get(draftKey(installName, typeId)) ?? { installName, typeId };
        slotTokenRef.current = {
            definition: slotTokenRef.current.definition,
            definitionToken: slotTokenRef.current.definitionToken + 1,
            Editor: slotTokenRef.current.Editor + 1,
            Options: slotTokenRef.current.Options + 1,
        };
        setErrors(emptyErrors());
        const host = Object.fromEntries(['title', 'theme', 'childBoard'].filter(key => Object.prototype.hasOwnProperty.call(panel, key)).map(key => [key, panel[key]]));
        setPanel(({ x, y, w, h }: any) => ({
            id, ...host, x, y, w, h, type: 'Extension',
            extension: active,
        }));
    }

    function validate() {
        if (store.isSuspended(extension?.installName) || publication !== currentPublication() || slotTokenRef.current.definitionToken !== definitionToken) return false;
        if (!definition) { notify(panelModuleMessage(state)); return false; }
        const { controller, error: controllerError } = sync.currentRole();
        if (controllerError) { notify(controllerError); return false; }
        if ((controller || isSyncController(panel)) && syncSuspended()) {
            notify('Refresh the extension catalog before saving panel links.');
            return false;
        }
        let validators: unknown;
        let fields: string[];
        let snapshot: string;
        try {
            validators = definition.validateSettings;
            if (validators !== undefined && !isJsonObject(validators)) {
                setErrors(emptyErrors());
                notify('Invalid validateSettings export: expected a plain object of field validators.');
                return false;
            }
            fields = validators ? Object.getOwnPropertyNames(validators) : [];
            snapshot = JSON.stringify(settings);
        } catch (error) {
            setErrors(emptyErrors());
            notify(formatValidationError(error));
            return false;
        }
        const next: Record<string, string | undefined> = emptyErrors();
        const messages: string[] = [];
        for (const field of fields) {
            try {
                const check = (validators as Record<string, unknown>)[field];
                const message = checkField(check, field, snapshot);
                if (message === undefined) continue;
                next[field] = message;
                messages.push(message);
            } catch (error) {
                const message = `${field}: ${formatValidationError(error)}`;
                next[field] = message;
                messages.push(message);
            }
        }
        setErrors(previous => (messages.length ? next : Object.keys(previous).length ? next : previous));
        if (messages.length) { notify(messages.join('\n')); return false; }
        return true;
    }

    const slotSettings = useMemo(() => ({
        Editor: JSON.parse(JSON.stringify(settings)),
        Options: JSON.parse(JSON.stringify(settings)),
    }), [settings]);
    function render(slot: EditorSlot) {
        if (!definition) return slot === 'Editor' ? <>
            <p role="status">{panelModuleMessage(state)}</p>
            {retry && <Button onClick={retry}>{t('extension-ui.retry.label')}</Button>}
        </> : null;
        let Component: ExtensionPanelDefinition['Editor'] | ExtensionPanelDefinition['Options'];
        try {
            Component = definition[slot];
        } catch (error) {
            return <ErrorCard name={`extension-${slot}:${panel.id}`} variant="unit" title="Extension panel unavailable" message={formatValidationError(error)} />;
        }
        if (!Component) return null;
        const epoch = session.epoch;
        const boundToken = slotTokenRef.current[slot];
        const currentBoard = () => !isSuspended() && publication === currentPublication() && slotTokenRef.current[slot] === boundToken
            ? session.currentBoard(epoch) : undefined;
        const onChange = (value: ExtensionSettings) => {
            if (!currentBoard()) return;
            if (!isJsonObject(value)) { notify('Panel settings must be a JSON object.'); return; }
            try {
                const next = JSON.parse(JSON.stringify(value));
                if (!isJsonObject(next)) throw new Error();
                // An editor can echo its initial display object on mount. It
                // carries no information about the original non-object setting.
                setPanel((previous: any) => {
                    if (publication !== currentPublication() || slotTokenRef.current[slot] !== boundToken
                        || previous.id !== panel.id || previous.type !== 'Extension'
                        || previous.extension?.installName !== extension.installName || previous.extension?.typeId !== extension.typeId) return previous;
                    if (sameSavedType && !isJsonObject(previous.extension.settings) && !Object.keys(next).length) return previous;
                    return { ...previous, extension: { ...previous.extension, settings: next } };
                });
            } catch { notify('Panel settings must be a JSON object.'); }
        };
        const invalidateSlot = () => {
            slotTokenRef.current[slot] += 1;
        };
        const resetSlot = () => {
            slotTokenRef.current[slot] += 1;
            setSlotEpoch(previous => ({ ...previous, [slot]: previous[slot] + 1 }));
        };
        return <ErrorBoundary
            name={`extension-${slot}:${panel.id}`}
            variant="unit"
            resetKeys={[definitionToken, extension]}
            onError={invalidateSlot}
            onReset={resetSlot}
        >
            <BoardSyncContext.Provider value={sync.editable(currentBoard)}>
                <ExtensionPanelProvider board={board} panel={panel} surface="main" isSuspended={syncSuspended}>
                    <ExtensionSlot
                        key={`${boundToken}:${slotEpoch[slot]}`}
                        Component={Component}
                        settings={slotSettings[slot]}
                        onChange={onChange}
                        errors={errors}
                    />
                </ExtensionPanelProvider>
            </BoardSyncContext.Provider>
        </ErrorBoundary>;
    }
    const canPreview = useMemo(() => {
        if (!definition || !publication) return false;
        try {
            const validators = definition.validateSettings;
            if (validators === undefined) return true;
            if (!isJsonObject(validators)) return false;
            const snapshot = JSON.stringify(settings);
            for (const field of Object.getOwnPropertyNames(validators)) {
                const check = (validators as Record<string, unknown>)[field];
                if (checkField(check, field, snapshot) !== undefined) return false;
            }
            return true;
        } catch {
            return false;
        }
    }, [definition, settings, publication]);

    return {
        select, validate, render, ready: Boolean(definition), canPreview,
        get panel() {
            const savedExtension = { ...extension };
            delete savedExtension.syncController;
            if (sync.currentRole().controller) savedExtension.syncController = true;
            if (!sameSavedType || isJsonObject(extension?.settings)) savedExtension.settings = settings;
            return { ...panel, extension: savedExtension };
        },
        previewSync: sync.previewSync, commitSyncGroups: sync.commitSyncGroups,
    };
}
