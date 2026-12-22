import { atom } from 'recoil';

/** Data files another screen hands to Import data (#1610) before it opens the tab. Import data takes them and empties the list. */
export const gImportFiles = atom<readonly File[]>({ key: 'gImportFiles', default: [], dangerouslyAllowMutability: true });
