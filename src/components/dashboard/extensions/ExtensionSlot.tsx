import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ExtensionPanelDefinition, ExtensionSettings } from '@/extensions/types';

interface Props {
    Component: NonNullable<ExtensionPanelDefinition['Editor']>;
    settings: ExtensionSettings;
    onChange: (value: ExtensionSettings) => void;
    errors: Readonly<Record<string, string | undefined>>;
}

export function ExtensionSlot({ Component, settings, onChange, errors }: Props) {
    const alive = useRef(true);
    const latestOnChange = useRef(onChange);
    latestOnChange.current = onChange;
    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; };
    }, []);
    const guardedOnChange = useCallback((value: ExtensionSettings) => {
        if (!alive.current) return;
        latestOnChange.current(value);
    }, []);
    return useMemo(
        () => <Component settings={settings} onChange={guardedOnChange} errors={errors} />,
        [Component, settings, guardedOnChange, errors],
    );
}
