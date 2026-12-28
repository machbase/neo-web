import { atom } from 'recoil';

/**
 * When each side panel's list was last read, by the read's name, and in which login. The lists outlive their
 * panels, so this does too: a panel opened again still knows how old its rows are.
 */
export const gSideReadAt = atom<Record<string, { at: number; session: number }>>({ key: 'gSideReadAt', default: {} });
