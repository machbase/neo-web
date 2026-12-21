import en from './locales/en.json';
import ko from './locales/ko.json';
import { UNITS } from '@/utils/Chart/AxisConstants';
import { ChartThemeList, ChartXAxisTypeList, ChartTooltipTriggerList, ChartLegendTopList, ChartLegendLeftList, ChartLegendOrientList, ChartSymbolList } from '@/utils/constants';

it.each([['English', en], ['Korean', ko]] as const)('provides every chart choice and unit in %s', (_language, resource) => {
    const choice = resource['chart-choice'];
    for (const [group, values] of [
        ['theme', ChartThemeList],
        ['axis-type', ChartXAxisTypeList],
        ['trigger', ChartTooltipTriggerList],
        ['position', [...ChartLegendTopList, ...ChartLegendLeftList]],
        ['orientation', ChartLegendOrientList],
        ['symbol', ChartSymbolList],
    ] as const) {
        for (const value of values) expect((choice[group] as Record<string, { label: string }>)[value].label).toEqual(expect.any(String));
    }
    for (const group of UNITS) {
        expect((resource['chart-unit-groups'] as Record<string, { label: string }>)[group.id].label).toEqual(expect.any(String));
        for (const item of group.items ?? []) expect((resource['chart-unit-items'] as Record<string, { label: string }>)[item.id].label).toEqual(expect.any(String));
    }
});
