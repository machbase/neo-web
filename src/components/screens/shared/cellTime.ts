const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?)?/;

/**
 * A DATETIME cell in ms, or undefined when it does not say the whole date. Text is read as the clock it shows (as if UTC):
 * the server already wrote it in the picked zone. A number is told from its size: seconds, ms, µs or ns.
 */
export const cellTime = (aValue: unknown): number | undefined => {
    if (aValue === null || aValue === undefined || aValue === '') return undefined;
    const sNumber = Number(aValue);
    if (Number.isFinite(sNumber)) {
        const sSize = Math.abs(sNumber);
        return sSize >= 1e17 ? sNumber / 1e6 : sSize >= 1e14 ? sNumber / 1e3 : sSize >= 1e11 ? sNumber : sNumber * 1e3;
    }
    const sParts = DATE_TEXT.exec(String(aValue));
    if (!sParts) return undefined;
    const [, y, mo, d, h = '0', mi = '0', s = '0', f = '0'] = sParts;
    return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) + Number(`0.${f}`) * 1000;
};

export const isTimeType = (aType: unknown) => typeof aType === 'string' && /^datetime/i.test(aType);
