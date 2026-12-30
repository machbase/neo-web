import { createBoardEnv } from '@/dashboardRuntime/boardEnv';
import { getTqlChart, getTqlScripts, fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { Markdown } from '@/components/worksheet/Markdown';

export function authenticatedPanel(surface: 'main' | 'standalone' | 'preview') {
    return { Markdown, env: createBoardEnv(surface, {
        getTqlChart: (tql, signal) => getTqlChart(tql, 'dsh', signal),
        getTqlScripts, fetchBlockTimeMinMax,
    }) };
}
