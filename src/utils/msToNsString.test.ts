import { msToNsString } from './msToNsString';

test.each([
    [0, '0'], [-0, '0'], [1234, '1234000000'], [1234.5, '1234500000'], [-1234.5, '-1234500000'],
    [1733270400123.5, '1733270400123500000'], [-1733270400123.5, '-1733270400123500000'],
    [0.000001, '1'], [0.0000019, '2'], [-0.0000019, '-2'],
    [1796342400001 + 1 / 64, '1796342400001015625'], [1796342400001 + 5 / 32, '1796342400001156250'],
    [Number.MAX_VALUE, String(BigInt(Number.MAX_VALUE) * 1_000_000n)], [1e-7, '0'], [1e21, '1000000000000000000000000000'],
] as const)('%s ms yields %s ns', (ms, expected) => expect(msToNsString(ms)).toBe(expected));

test.each([NaN, Infinity, -Infinity])('rejects %s', ms => expect(() => msToNsString(ms)).toThrow(RangeError));
