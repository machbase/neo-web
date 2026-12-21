import i18n from '@/i18n';
import { humanizeSpan } from './detailParts';

test('preserves duration thresholds and numbers while changing the unit labels', async () => {
    const day = 86400;
    const cases: Array<[number, string, string]> = [
        [-1, 'under a day', '1일 미만'], [day - 1, 'under a day', '1일 미만'],
        [day, '1d', '1일'], [44 * day, '44d', '44일'], [45 * day, '1mo', '1개월'],
        [400 * day, '13mo', '13개월'], [548 * day, '1.5y', '1.5년'], [3652 * day, '10y', '10년'],
    ];
    try {
        await i18n.changeLanguage('en');
        for (const [value, english] of cases) {
            expect(humanizeSpan(value)).toBe(english);
            expect(humanizeSpan(value, i18n.t)).toBe(english);
        }
        await i18n.changeLanguage('ko');
        for (const [value, , korean] of cases) expect(humanizeSpan(value, i18n.t)).toBe(korean);
    } finally { await i18n.changeLanguage('en'); }
});
