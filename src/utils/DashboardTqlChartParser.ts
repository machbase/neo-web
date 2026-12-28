import { parseEpochMilliseconds } from './epochMilliseconds';
import { resolveDashboardTime } from './bgnEndTimeRange';
import { VariableParser, variableValueConverter } from './DashboardQueryParser';
import { createTqlVariableReplacer } from './TqlVariableReplacer';

export const TqlChartParser = (
    aTqlChartInfo: any,
    aTimeParams: { start: number | string; end: number | string; exactMilliseconds?: boolean },
    aInterval: { IntervalType: string; IntervalValue: number },
    aVariableList: Parameters<typeof VariableParser>[0]
) => {
    // Ordinary TQL files historically receive whole-second boundaries.
    // Groups, custom ranges and explicit ms literals request precise edges.
    const explicit = parseEpochMilliseconds(aTimeParams.start) !== undefined || parseEpochMilliseconds(aTimeParams.end) !== undefined;
    // Panels pass resolved numbers, including the data clock for 'last'. Direct
    // file previews can still pass expressions and have only the wall clock.
    const now = Date.now();
    const time = {
        start: resolveDashboardTime(aTimeParams.start, now) ?? aTimeParams.start,
        end: resolveDashboardTime(aTimeParams.end, now) ?? aTimeParams.end,
        interval: aInterval,
        exactMilliseconds: aTimeParams.exactMilliseconds ?? explicit,
    };
    const valueConverter = (name: string) => variableValueConverter(`{{${name.slice(1)}}}`, time);
    const replace = createTqlVariableReplacer(aVariableList, time);
    const params = (aTqlChartInfo?.params ?? []).filter((item: any) => item.name !== '' && item.value !== '')
        .map(({ name, value }: any) => `${replace(value)}=${HIDDEN_PARAM_LIST.includes(name) ? valueConverter(name) : replace(name)}`);
    return `${aTqlChartInfo?.path ?? ''}?${params.join('&')}`;
};

export const HIDDEN_PARAM_LIST = [
    '$from_str',
    '$from_s',
    '$from_ms',
    '$from_us',
    '$from_ns',
    '$to_str',
    '$to_s',
    '$to_ms',
    '$to_us',
    '$to_ns',
    '$period',
    '$period_unit',
    '$period_value',
];

export const SHOW_PARAM_LIST = [
    '{{from_str}}',
    '{{from_s}}',
    '{{from_ms}}',
    '{{from_us}}',
    '{{from_ns}}',
    '{{to_str}}',
    '{{to_s}}',
    '{{to_ms}}',
    '{{to_us}}',
    '{{to_ns}}',
    '{{period}}',
    '{{period_unit}}',
    '{{period_value}}',
];
