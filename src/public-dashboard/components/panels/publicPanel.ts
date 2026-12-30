import { createBoardEnv } from '@/dashboardRuntime/boardEnv';
import { getTqlChart, getTqlScripts, fetchBlockTimeMinMax } from '../../api/repository/machiot';
import { gRollupTableList } from '../../recoil/recoil';
import { Markdown } from '../worksheet/Markdown';

export const publicPanel = { Markdown, rollupAtom: gRollupTableList, env: createBoardEnv('public', {
    getTqlChart: (tql, signal) => getTqlChart(tql, 'dsh', signal),
    getTqlScripts, fetchBlockTimeMinMax,
}) };
