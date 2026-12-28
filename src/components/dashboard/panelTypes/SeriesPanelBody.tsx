import PanelQueryController from './chartPipeline/PanelQueryController';
import { visible } from './chartPipeline/project';

export function SeriesPanelBody(props: any) {
    return <PanelQueryController {...props} project={visible} />;
}
