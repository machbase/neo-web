// Probes /public/{name}/cgi-bin/health to learn whether the package supports
// start/stop AND whether the service is currently running. Served by neo-server
// outside the /web axios baseURL, so the probe uses fetch.
//
// Response shapes:
//   running:        HTTP 200 { ok: true,  data: { healthy: true,  status: "running", ... } }
//   not installed:  HTTP 200 { ok: true,  data: { healthy: false, status: "not_installed", ... } }
//   controller bad: HTTP 503 { ok: false, reason: "..." }
//
// reachable = ok === true (controller responded). When unreachable we hide
// start/stop entirely; when reachable, `running` decides which of the two to
// show as a toggle.
//
// New PKG controllers may attach `data.service_summary` describing aggregated
// child-service state for replication / opcua-client style packages. Legacy
// controllers omit the field. Parse defensively — only construct serviceSummary
// when both `total` and `running` are numbers; `errors` is normalised to a
// string[] (empty when absent or non-array). Note: `serviceSummary.running`
// is a count, while top-level `running` is a boolean derived from `healthy`.

import { answerWithin, READ_TIMEOUT_MS } from '../answerWithin';

export type PkgServiceSummary = {
    scope: string;
    total: number;
    running: number;
    errors: string[];
};

export type PkgHealthStatus = {
    reachable: boolean;
    running: boolean;
    status?: string;
    serviceSummary?: PkgServiceSummary;
    /** A malformed response cannot confirm that a failed stop is safe to ignore. */
    serviceStateUnknown?: true;
};

const UNREACHABLE: PkgHealthStatus = { reachable: false, running: false };

function parseServiceSummary(raw: unknown): PkgServiceSummary | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const obj = raw as Record<string, unknown>;
    const { scope, total, running, errors } = obj;
    if (typeof total !== 'number' || typeof running !== 'number') return undefined;
    const normalizedErrors: string[] = Array.isArray(errors)
        ? (errors.filter((s) => typeof s === 'string') as string[])
        : [];
    return {
        scope: typeof scope === 'string' ? scope : '',
        total,
        running,
        errors: normalizedErrors,
    };
}

export async function checkPkgHealth(appName: string): Promise<PkgHealthStatus> {
    const asking = new AbortController();
    const ask = async (): Promise<any> => {
        const res = await fetch(`/public/${appName}/cgi-bin/api/health`, { method: 'GET', signal: asking.signal });
        // 503 from a live controller still returns JSON; HTTP-level errors
        // (network, 404 because cgi-bin doesn't exist, etc.) drop into catch.
        return res.json().catch(() => null);
    };
    try {
        // A controller that takes the request and never answers is as unreachable as one that is gone.
        const body: any = await answerWithin(READ_TIMEOUT_MS, ask());
        if (!body || typeof body !== 'object') return UNREACHABLE;
        if (body.ok !== true) return UNREACHABLE;
        const data = body.data ?? {};
        const serviceSummary = parseServiceSummary(data.service_summary);
        const known = data.service_summary === undefined
            ? typeof data.healthy === 'boolean' || ['stopped', 'not_installed', 'running'].includes(data.status)
            : serviceSummary && Number.isSafeInteger(serviceSummary.total) && Number.isSafeInteger(serviceSummary.running) &&
                serviceSummary.running >= 0 && serviceSummary.running <= serviceSummary.total;
        return {
            reachable: true,
            running: data.healthy === true,
            status: typeof data.status === 'string' ? data.status : undefined,
            serviceSummary,
            ...(!known && { serviceStateUnknown: true as const }),
        };
    } catch {
        asking.abort();
        return UNREACHABLE;
    }
}

/**
 * Whether a probe shows at least one service still running. Errors-only state (running=0
 * with errors[]) does not count: a broken package whose services are already down can be
 * replaced or removed. Legacy controllers without `serviceSummary` fall back to the
 * boolean `running` / `status === 'running'` signal. An unreachable controller counts as
 * nothing running — holding a package back for it would strand the ones whose CGI
 * endpoint is gone.
 */
export function servicesRunning(health: PkgHealthStatus): boolean {
    if (!health.reachable) return false;
    if (health.serviceSummary) return health.serviceSummary.running > 0;
    return health.running === true || health.status === 'running';
}

export { servicesRunning as shouldBlockUninstall };
