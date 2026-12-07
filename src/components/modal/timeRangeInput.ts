import moment from 'moment';
import { formatTimeValue, isSpecialTimeValue } from '@/utils/dashboardUtil';
import { parseEpochMilliseconds } from '@/components/tagAnalyzer/rangeExpression/expressionSyntax';

type TimeInput = string | { literal: string | number; milliseconds: number };

export function initialTimeInput(value: string | number | undefined, fromBoard: boolean): TimeInput {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return { literal: value, milliseconds: value };
    }
    if (typeof value === 'string') {
        const milliseconds = parseEpochMilliseconds(value);
        if (milliseconds !== undefined) return { literal: value, milliseconds };
        if (!fromBoard) return value;
    }
    return formatTimeValue(value, 'YYYY-MM-DD HH:mm:ss');
}

export function displayTimeInput(input: TimeInput): string {
    return typeof input === 'string' ? input : formatTimeValue(input.milliseconds, 'YYYY-MM-DD HH:mm:ss');
}

export function resolveTimeInput(input: TimeInput): string | number {
    if (typeof input !== 'string') return input.milliseconds;
    if (input === '' || isSpecialTimeValue(input)) return input;
    const milliseconds = parseEpochMilliseconds(input);
    if (milliseconds !== undefined) return milliseconds;
    return moment(input).valueOf();
}
