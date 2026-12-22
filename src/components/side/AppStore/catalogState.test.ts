// issue #1452 — the catalog-provenance judgement, asserted on its own.
//
// These cases came over UNCHANGED from AppStoreBanner.test.tsx when the banner was
// replaced by a header icon. The surface moved; the rule did not, and that is the
// point of keeping them: `resolveCatalogState` is `resolveBannerState` renamed.

import { formatLastSync, resolveCatalogState } from './catalogState';

const LAST_SYNC = new Date('2026-02-03T04:05:06').getTime();

describe('resolveCatalogState', () => {
    test('online whenever the hub answered — regardless of how many cards there are', () => {
        expect(resolveCatalogState({ mode: 'online' }, 0)).toBe('online');
        expect(resolveCatalogState({ mode: 'online' }, 12)).toBe('online');
    });

    test('undefined / missing mode stays silent instead of flashing an error', () => {
        expect(resolveCatalogState(undefined, 0)).toBe('online');
        expect(resolveCatalogState({} as any, 0)).toBe('online');
    });

    test('hub failure with cards ⇒ offline, without cards ⇒ failed', () => {
        expect(resolveCatalogState({ mode: 'offline' }, 3)).toBe('offline');
        expect(resolveCatalogState({ mode: 'offline' }, 0)).toBe('failed');
    });
});

describe('formatLastSync', () => {
    test('formats a real epoch ms value', () => {
        expect(formatLastSync(LAST_SYNC)).toBe('2026-02-03 04:05:06');
    });

    test('a server that never reached the hub has no sync time', () => {
        expect(formatLastSync(undefined)).toBeUndefined();
        expect(formatLastSync(0)).toBeUndefined();
        expect(formatLastSync(Number.NaN)).toBeUndefined();
    });
});
