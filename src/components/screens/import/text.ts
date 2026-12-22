import type { TFunction } from 'i18next';

/** The server's own words as they are, or ours, put into the language on screen when they are shown. */
export type Words = string | ((t: TFunction) => string);
export const say = (aWords: Words | undefined, t: TFunction) => (typeof aWords === 'function' ? aWords(t) : (aWords ?? ''));

export const count = (aNumber: number) => aNumber.toLocaleString('en-US');
export const rowsText = (aNumber: number, t: TFunction) => t('workspace.controls.table-rows.label', { count: aNumber, countText: count(aNumber) });
