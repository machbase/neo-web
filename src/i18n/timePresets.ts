import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { TimePresetKey } from '@/utils/timeRangePresets';

type Presets = (typeof en)['time-presets'];
type PresetPath = { [Id in keyof Presets]: `time-presets.${Id}.${keyof Presets[Id] & string}` }[keyof Presets];

export function timePresetLabel(option: { name: string; presetKey?: TimePresetKey }, t: TFunction): string {
    if (!option.presetKey) return option.name;
    const { id, variant } = option.presetKey;
    const key: PresetPath = `time-presets.${id}.${variant}`;
    return t(variant === 'label' ? key : `${key}.label`);
}
