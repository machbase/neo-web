const DAY = 24 * 60 * 60;

export type ExpiryState = 'expired' | 'soon' | 'ok';

/** expiry bucket from a unix-seconds notAfter; 'soon' is the 30-day warning window */
export const expiryState = (aNotAfter: number): ExpiryState => {
    const sNow = Date.now() / 1000;
    if (aNotAfter <= sNow) return 'expired';
    if (aNotAfter - sNow <= 30 * DAY) return 'soon';
    return 'ok';
};
