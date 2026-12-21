import { arrayTimestampNanoseconds, arrayTimestampIso } from './arrayTimestamp';

test('marks invalid ARRAY timestamps as local errors without changing valid precision', () => {
    const bad = 'bad-ns';
    try { arrayTimestampNanoseconds(bad); throw new Error('expected rejection'); }
    catch (error) { expect(error).toMatchObject({ message: 'Invalid ARRAY nanosecond timestamp.', localKey: 'array-invalid-timestamp' }); }
    expect(bad).toBe('bad-ns');
    expect(arrayTimestampNanoseconds('-1000000001')).toBe(-1000000001n);
    expect(arrayTimestampIso('1000000000')).toBe('1970-01-01T00:00:01.000Z');
});
