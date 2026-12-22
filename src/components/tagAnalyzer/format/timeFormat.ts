import moment from 'moment';
import type { IntervalOption } from '../rangeExpression/intervalResolver';
import type { TFunction } from 'i18next';

export function formatTimeInterval(interval: IntervalOption, t?: TFunction): string {
    const original = `${interval.IntervalValue}${interval.IntervalType}`;
    return t ? t(`tag-time-interval.${interval.IntervalType}.label`, { value: interval.IntervalValue, defaultValue: original }) : original;
}

export function formatAbsoluteTime(timestamp: number): string {
    return moment(timestamp).format(DATE_TIME_FORMAT);
}

// -------------------- Local --------------------

const DATE_TIME_FORMAT = 'YYYY-MM-DD HH:mm:ss';
