import { getTutorial } from '@/api/repository/api';
import { readDshContent } from './openFileContent';
import { STATZ_TABLE } from './serverMetrics';

/**
 * Ready-to-run examples for the New tab. Every one of them reads `_NEO_STATZ` or generates its own
 * data, so each produces a result on a server that has nothing else in it yet.
 */
export interface StarterTemplate {
    id: string;
    /** Shown as a monospace preview under the title. */
    snippet?: string;
    snippetKey?: string;
    /** Fields that turn the current New tab into the example; the caller keeps the tab id. Absent for the neo_statz dashboard, which is loaded from the server. */
    build?: () => Record<string, any>;
    /** Reads `_NEO_STATZ`, so it is left out for an account that cannot (see widgetAccess). */
    needsStatz?: boolean;
}

/**
 * The server's own dashboard over `_NEO_STATZ`, shipped with machbase-neo and listed under
 * References as `neo_statz`. Both entry points use the same canonical address. The shared opener
 * records the origin once it knows which requester still owns the response.
 */
export const NEO_STATZ_DASHBOARD = { title: 'neo_statz', address: './tutorials/neo_statz.dsh' };

export class MissingNeoStatzDashboardError extends Error {
    constructor() { super('The server did not return the neo_statz dashboard.'); }
}

export const loadNeoStatzDashboard = async (): Promise<Record<string, any>> => {
    const sContent: any = await getTutorial(NEO_STATZ_DASHBOARD.address);
    const sParsed = typeof sContent === 'string' ? JSON.parse(sContent) : sContent;
    if (!sParsed?.dashboard) {
        if (sParsed?.reason != null) throw new Error(sParsed.reason);
        throw new MissingNeoStatzDashboardError();
    }
    return {
        ...readDshContent(sParsed),
        type: 'dsh',
        name: NEO_STATZ_DASHBOARD.title,
        path: '',
        _CHEAT_SHEET: true,
    };
};

const CPU_SQL = `SELECT TIME, VALUE
FROM ${STATZ_TABLE}
WHERE NAME = 'ps:cpu_percent'
  AND TIME > NOW - 1h
ORDER BY TIME;`;

const WAVE_TQL = `// Generated data, so this runs without any table.
FAKE( oscillator(freq(1.5, 1.0), freq(0.4, 0.5), range('now', '3s', '10ms')) )
CHART_LINE()`;

export const STARTER_TEMPLATES: StarterTemplate[] = [
    {
        id: 'server-metrics',
        snippetKey: 'new-board.template.server-metrics.snippet.label',
        needsStatz: true,
    },
    {
        id: 'cpu-sql',
        snippet: `SELECT TIME, VALUE FROM _NEO_STATZ\nWHERE NAME = 'ps:cpu_percent' AND TIME > NOW - 1h`,
        build: () => ({ type: 'sql', name: 'server-cpu.sql', path: '', code: CPU_SQL, savedCode: false, autoRun: true }),
        needsStatz: true,
    },
    {
        id: 'wave-tql',
        snippet: `FAKE( oscillator(freq(1.5, 1.0), ...) )\nCHART_LINE()`,
        build: () => ({ type: 'tql', name: 'wave-chart.tql', path: '', code: WAVE_TQL, savedCode: false, autoRun: true }),
    },
];
