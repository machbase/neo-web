/** Scale whole milliseconds as an integer and round only the fractional part to nanoseconds. */
export function msToNsString(ms: number): string {
    if (!Number.isFinite(ms)) throw new RangeError('Time value must be a finite number.');
    const whole = Math.trunc(ms);
    const fracNs = Math.round((ms - whole) * 1_000_000);
    return String(BigInt(whole) * 1_000_000n + BigInt(fracNs));
}

/** Place the decimal point in the exact nanosecond count without rounding through a Number. */
export function msToUsString(ms: number): string {
    const ns = msToNsString(ms);
    const negative = ns.startsWith('-');
    const digits = (negative ? ns.slice(1) : ns).padStart(4, '0');
    const fraction = digits.slice(-3).replace(/0+$/, '');
    return (negative ? '-' : '') + digits.slice(0, -3) + (fraction ? '.' + fraction : '');
}
