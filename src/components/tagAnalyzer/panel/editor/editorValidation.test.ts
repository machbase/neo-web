import { getDisplayNumberError } from './editorValidation';

test('returns a stable code for each invalid number and accepts zero', () => {
    expect(getDisplayNumberError('fill', 1.01)).toEqual({ code: 'opacity-range' });
    expect(getDisplayNumberError('stroke', -1)).toEqual({ code: 'non-negative' });
    expect(getDisplayNumberError('pointRadius', NaN)).toEqual({ code: 'number-required' });
    expect(getDisplayNumberError('stroke', undefined)).toEqual({ code: 'number-required' });
    expect(getDisplayNumberError('fill', 0)).toBeUndefined();
    expect(getDisplayNumberError('fill', 1)).toBeUndefined();
    expect(getDisplayNumberError('stroke', 0)).toBeUndefined();
    expect(getDisplayNumberError('pointRadius', 20)).toBeUndefined();
});
