import PanelQueryController from './chartPipeline/PanelQueryController';
import { TqlChartParser } from '@/utils/DashboardTqlChartParser';

export function TqlPanelBody(props: any) {
    return <PanelQueryController {...props} script={TqlChartParser} />;
}
