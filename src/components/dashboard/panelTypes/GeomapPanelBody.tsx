import type { SeriesSlot } from '@/utils/dashboardTypes/seriesSlot';
import PanelQueryController from './chartPipeline/PanelQueryController';
import { visible } from './chartPipeline/project';

function mapSeries(options: any, slots: SeriesSlot[]) {
    const markers = slots.map(({ origin }) => options.marker[origin.index]);
    return {
        columns: slots.map(({ origin: { index } }) => {
            const lat = options.coorLat[index], lon = options.coorLon[index];
            return lat === lon ? [0, 1] : [lat, lon];
        }),
        shapes: markers.map(marker => marker.shape),
        radii: markers.map(marker => marker.radius),
        colors: slots.map(slot => slot.alias.color),
        sql: slots.map(slot => ({ sql: slot.query.sql })),
    };
}

export function GeomapPanelBody(props: any) {
    return <PanelQueryController key={props.zoomRevision} {...props} project={visible} mapSeries={mapSeries} />;
}
