import i18n from '@/i18n';
import { TimeUnit } from '../rangeExpression/intervalResolver';
import { formatTimeInterval } from './timeFormat';

it('translates every interval unit without changing the query interval', async () => {
    const units = [
        [TimeUnit.Millisecond, '밀리초'], [TimeUnit.Second, '초'], [TimeUnit.Minute, '분'],
        [TimeUnit.Hour, '시간'], [TimeUnit.Day, '일'], [TimeUnit.Week, '주'],
        [TimeUnit.Month, '개월'], [TimeUnit.Year, '년'],
    ] as const;
    try {
        for (const [type, label] of units) {
            const interval = { IntervalType: type, IntervalValue: 2 };
            await i18n.changeLanguage('en');
            expect(formatTimeInterval(interval, i18n.t)).toBe(`2${type}`);
            await i18n.changeLanguage('ko');
            expect(formatTimeInterval(interval, i18n.t)).toBe(`2${label}`);
            expect(interval).toEqual({ IntervalType: type, IntervalValue: 2 });
        }
        expect(formatTimeInterval({ IntervalType: 'custom' as TimeUnit, IntervalValue: 3 }, i18n.t)).toBe('3custom');
    } finally { await i18n.changeLanguage('en'); }
});
