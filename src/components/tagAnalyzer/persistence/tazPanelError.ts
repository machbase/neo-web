import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import { MixedAxisError } from '../seriesModel';

export type TazPanelErrorInfo =
    | { key: 'panel-structure'; version: string }
    | { key: 'value'; path: string }
    | { key: 'mixed-axis'; source: string }
    | { key: 'legacy-panel' | 'series-v21' | 'series-legacy' | 'series' | 'calculation-legacy' | 'calculation'
        | 'time-v21' | 'navigator-v21' | 'axis-v21' | 'time-range-config' | 'time-range-config-legacy' | 'axis' | 'array-version' };

export class TazPanelError extends Error {
    constructor(message: string, readonly info: TazPanelErrorInfo) { super(message); }
}

export function classifyTazPanelError(error: unknown): TazPanelErrorInfo | undefined {
    if (error instanceof MixedAxisError) return { key: 'mixed-axis', source: error.source };
    return error instanceof TazPanelError ? error.info : undefined;
}

const KNOWN_TAZ_PANEL_ERROR_KEYS = new Set<keyof (typeof en)['taz-panel-error']>([
    'panel-structure', 'value', 'legacy-panel', 'series-v21', 'series-legacy', 'series',
    'calculation-legacy', 'calculation', 'time-v21', 'navigator-v21', 'axis-v21',
    'time-range-config', 'time-range-config-legacy', 'axis', 'array-version',
]);

export function localizeTazPanelError(error: string, info: TazPanelErrorInfo | undefined, t: TFunction): string {
    if (!info || typeof info !== 'object') return error;
    if (info.key === 'mixed-axis') return `${info.source}: ${t('panel-editor.validation.mixed-axis.error')}`;
    if (!KNOWN_TAZ_PANEL_ERROR_KEYS.has(info.key)) return error;
    const key: keyof (typeof en)['taz-panel-error'] = info.key;
    return t(`taz-panel-error.${key}.error`, { ...info });
}
