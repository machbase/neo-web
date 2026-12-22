import type { APP_INFO } from '@/api/repository/appStore';

/** The search box, applied to a finished list. */
export const searchPkgs = (pkgs: APP_INFO[], search: string): APP_INFO[] => {
    const q = search.toLowerCase();
    if (!q) return pkgs;
    return pkgs.filter(
        (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.github?.description ?? '').toLowerCase().includes(q) ||
            // A stray card is identified on screen by its DIRECTORY, which is also
            // the name the user saw in the file explorer — so it has to be
            // searchable. No other card has one, so nothing else changes.
            (p.stray?.dir ?? '').toLowerCase().includes(q),
    );
};
