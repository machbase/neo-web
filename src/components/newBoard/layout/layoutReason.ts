import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { LayoutReason } from './layoutModel';

const keys: Record<LayoutReason['code'], keyof (typeof en)['layout-reason']> = {
    'section-gone': 'section-gone',
    removed: 'removed',
    'item-gone': 'item-gone',
    'inside-itself': 'inside-itself',
    first: 'first',
    last: 'last',
    depth: 'depth',
    'too-narrow': 'too-narrow',
};

export const translateLayoutReason = (reason: LayoutReason | string, t: TFunction): string =>
    typeof reason === 'string' ? reason : t(`layout-reason.${keys[reason.code]}.error`, reason.params);
