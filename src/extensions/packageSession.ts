import { getTqlChart } from '@/api/repository/machiot';
import { postPackageJob } from '@/api/repository/appStore';
import { getRequestSession } from '@/api/core/requestSession';
import { getUserName } from '@/utils';

export function packageSession(): string {
    return JSON.stringify([getRequestSession(), getUserName() ?? localStorage.getItem('accessToken')]);
}

export function assertPackageSession(session: string): void {
    if (packageSession() !== session) throw new Error('Login session changed. Check the package job before continuing.');
}

export function requestPackageTql(tql: string, params?: Record<string, string>, session?: string) {
    if (session === undefined) return getTqlChart(tql, 'pkg', undefined, params);
    return postPackageJob(tql, params, () => session === packageSession());
}
