import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Button } from '@/design-system/components/Button';
import { ErrorBoundary, ErrorCard } from '@/design-system/components/ErrorBoundary';
import { isJsonObject, type ExtensionPanelDefinition, type ExtensionSettings } from '@/extensions/types';
import { notify } from '@machbase/neo-web';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';
import { ExtensionSlot } from './ExtensionSlot';
import { isPanelDefinition, panelModuleMessage, usePanelModule } from './usePanelModule';

type EditorSlot = 'Editor' | 'Options';

const emptyErrors = (): Record<string, string | undefined> => Object.create(null);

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

export function useExtensionPanelDraft(panel: any, board: any, saved: any, setPanel: Dispatch<SetStateAction<any>>) {
    const { t } = useTranslation();
    const extension = panel.type === 'Extension' ? panel.extension : undefined;
    const { state, retry } = usePanelModule('main', extension?.installName, extension?.typeId);
    const definition = state.status === 'loaded' && isPanelDefinition(state.definition) ? state.definition : undefined;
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
            setPanel((previous: any) => previous.extension === extension
                ? { ...previous, extension: { ...extension, settings } } : previous);
        }
    }, [definition, extension, sameSavedType, setPanel, settings]);

    function select(installName: string, typeId: string) {
        const original = saved?.extension;
        const useOriginal = saved?.type === 'Extension' && original?.installName === installName && original?.typeId === typeId;
        slotTokenRef.current = {
            definition: slotTokenRef.current.definition,
            definitionToken: slotTokenRef.current.definitionToken + 1,
            Editor: slotTokenRef.current.Editor + 1,
            Options: slotTokenRef.current.Options + 1,
        };
        setErrors(emptyErrors());
        setPanel(({ id, title, theme, childBoard, x, y, w, h }: any) => ({
            id, title, theme, childBoard, x, y, w, h, type: 'Extension',
            extension: useOriginal ? original : { installName, typeId },
        }));
    }

    function validate() {
        if (!definition) { notify(panelModuleMessage(state)); return false; }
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
                if (typeof check !== 'function') {
                    const message = `Invalid validator for "${field}".`;
                    next[field] = message;
                    messages.push(message);
                    continue;
                }
                const copy: ExtensionSettings = JSON.parse(snapshot);
                const value = Object.prototype.hasOwnProperty.call(copy, field) ? copy[field] : undefined;
                const result = check(value, copy);
                if (result === undefined) continue;
                if (typeof result === 'string' && result.trim().length > 0) {
                    next[field] = result;
                    messages.push(result);
                } else {
                    if (result !== null && (typeof result === 'object' || typeof result === 'function')) {
                        const maybeThen = (result as { then?: unknown }).then;
                        if (typeof maybeThen === 'function') {
                            Promise.resolve(result).catch(() => {});
                        }
                    }
                    const message = `Invalid validation result for "${field}".`;
                    next[field] = message;
                    messages.push(message);
                }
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
        const boundToken = slotTokenRef.current[slot];
        const onChange = (value: ExtensionSettings) => {
            if (slotTokenRef.current[slot] !== boundToken) return;
            if (!isJsonObject(value)) { notify('Panel settings must be a JSON object.'); return; }
            try {
                const next = JSON.parse(JSON.stringify(value));
                if (!isJsonObject(next)) throw new Error();
                setPanel((previous: any) => slotTokenRef.current[slot] === boundToken
                    && previous.id === panel.id && previous.type === 'Extension'
                    && previous.extension?.installName === extension.installName && previous.extension?.typeId === extension.typeId
                    ? { ...previous, extension: { ...previous.extension, settings: next } } : previous);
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
            <ExtensionPanelProvider board={board} panel={panel} surface="main">
                <ExtensionSlot
                    key={`${boundToken}:${slotEpoch[slot]}`}
                    Component={Component}
                    settings={slotSettings[slot]}
                    onChange={onChange}
                    errors={errors}
                />
            </ExtensionPanelProvider>
        </ErrorBoundary>;
    }
    const canPreview = useMemo(() => {
        if (!definition) return false;
        try {
            const validators = definition.validateSettings;
            if (validators === undefined) return true;
            if (!isJsonObject(validators)) return false;
            const snapshot = JSON.stringify(settings);
            for (const field of Object.getOwnPropertyNames(validators)) {
                const check = (validators as Record<string, unknown>)[field];
                if (typeof check !== 'function') return false;
                const copy: ExtensionSettings = JSON.parse(snapshot);
                const value = Object.prototype.hasOwnProperty.call(copy, field) ? copy[field] : undefined;
                if (check(value, copy) !== undefined) return false;
            }
            return true;
        } catch {
            return false;
        }
    }, [definition, settings]);

    return { select, validate, render, ready: Boolean(definition), canPreview, panel: { ...panel, extension: { ...extension, settings } } };
}
