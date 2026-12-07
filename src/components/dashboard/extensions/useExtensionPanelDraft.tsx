import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { Button } from '@/design-system/components/Button';
import { ErrorBoundary } from '@/design-system/components/ErrorBoundary';
import { isJsonObject, type ExtensionSettings } from '@/extensions/types';
import { notify } from '@machbase/neo-web';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';
import { isPanelDefinition, panelModuleMessage, usePanelModule } from './usePanelModule';

export function useExtensionPanelDraft(panel: any, board: any, saved: any, setPanel: Dispatch<SetStateAction<any>>) {
    const { t } = useTranslation();
    const extension = panel.type === 'Extension' ? panel.extension : undefined;
    const { state, retry } = usePanelModule('main', extension?.installName, extension?.typeId);
    const definition = state.status === 'loaded' && isPanelDefinition(state.definition) ? state.definition : undefined;
    const [errors, setErrors] = useState<Record<string, string>>({});
    const sameSavedType = saved?.type === 'Extension' && extension?.installName === saved.extension?.installName && extension?.typeId === saved.extension?.typeId;
    const settings = useMemo<ExtensionSettings>(() => {
        const initial = extension?.settings ?? (sameSavedType ? {} : definition?.defaults);
        if (!isJsonObject(initial)) return {};
        try {
            const copy = JSON.parse(JSON.stringify(initial));
            return isJsonObject(copy) ? copy : {};
        } catch { return {}; }
    }, [extension?.settings, definition, sameSavedType]);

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
        setErrors({});
        setPanel(({ id, title, x, y, w, h }: any) => ({
            id, title, x, y, w, h, type: 'Extension',
            extension: useOriginal ? original : { installName, typeId },
        }));
    }

    function validate() {
        if (!definition) { notify(panelModuleMessage(state)); return false; }
        const next: Record<string, string> = Object.create(null);
        try {
            const copy = JSON.parse(JSON.stringify(settings));
            for (const [field, validate] of Object.entries(definition.validateSettings ?? {})) {
                const value = Object.prototype.hasOwnProperty.call(copy, field) ? copy[field] : undefined;
                const message = validate(value, copy);
                if (message !== undefined) next[field] = message;
            }
        } catch (error) {
            notify(String(error));
            return false;
        }
        setErrors(next);
        if (Object.keys(next).length) { notify(Object.values(next).join('\n')); return false; }
        return true;
    }

    const editSettings = useMemo(() => JSON.parse(JSON.stringify(settings)), [settings]);
    function render(slot: 'Editor' | 'Options') {
        if (!definition) return slot === 'Editor' ? <>
            <p role="status">{panelModuleMessage(state)}</p>
            {retry && <Button onClick={retry}>{t('extension-ui.retry.label')}</Button>}
        </> : null;
        const Component = definition[slot];
        if (!Component) return null;
        const onChange = (value: ExtensionSettings) => {
            if (!isJsonObject(value)) { notify('Panel settings must be a JSON object.'); return; }
            try {
                const next = JSON.parse(JSON.stringify(value));
                if (!isJsonObject(next)) throw new Error();
                setPanel((previous: any) => previous.id === panel.id && previous.type === 'Extension'
                    && previous.extension?.installName === extension.installName && previous.extension?.typeId === extension.typeId
                    ? { ...previous, extension: { ...previous.extension, settings: next } } : previous);
            } catch { notify('Panel settings must be a JSON object.'); }
        };
        return <ErrorBoundary name={`extension-${slot}:${panel.id}`} variant="unit" resetKeys={[definition, extension]}>
            <ExtensionPanelProvider board={board} panel={panel} surface="main">
                <Component settings={editSettings} onChange={onChange} errors={errors} />
            </ExtensionPanelProvider>
        </ErrorBoundary>;
    }
    return { select, validate, render, panel: { ...panel, extension: { ...extension, settings } } };
}
