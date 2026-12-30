import { FakeTextBlock } from '@/utils/helpers/Dashboard/BlockHelper';
import { seriesIndex, type SeriesSlot } from '@/utils/dashboardTypes/seriesSlot';
import PanelQueryController from './chartPipeline/PanelQueryController';
import type { Projection } from './chartPipeline/project';

function select(slots: SeriesSlot[], selection: unknown): SeriesSlot {
    const value = Array.isArray(selection) ? selection[0] : selection;
    const index = value == null || value === '' ? NaN : Number(value);
    return slots.find(slot => slot.visible && seriesIndex(slot) === index) ?? {
        origin: { kind: 'block', index: -1 },
        query: { ...FakeTextBlock.block, dataType: 'TIME_VALUE', isFakePlaceholder: true },
        alias: { ...FakeTextBlock.alias, type: 'block' },
        visible: true,
    };
}

const textSlots: Projection = ({ chartOptions }, read, slots) => [
    select(read('NAME_VALUE'), chartOptions.textSeries),
    select(slots, chartOptions.chartSeries),
];

export function TextPanelBody(props: any) {
    return <PanelQueryController {...props} project={textSlots} />;
}
