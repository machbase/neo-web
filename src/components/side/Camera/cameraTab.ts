import { getCamera, type CameraInfo, type MediaServerConfigItem } from '@/api/repository/mediaSvr';
import { buildBaseUrl } from '@/components/dashboard/panels/video/utils/api';
import type { LatestRequestController, RequestTicket } from '@/features/tabs/core';
import { getTabSessionRevision, registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import type { CameraPageMode } from './cameraPage';

export type CameraTabCode = CameraInfo & { detailLoaded: boolean };
export type CameraDetailFields = { name: string; mode: CameraPageMode; code: CameraTabCode; savedCode: CameraTabCode };
export type PendingCameraLoad = { ticket: RequestTicket; alias: string; cameraId: string };

export const pendingCameraLoads = new WeakMap<LatestRequestController, PendingCameraLoad>();
const cameraSaveVersions = new Map<string, number>();
registerTabSessionExit(() => cameraSaveVersions.clear());
const cameraSaveKey = (session: number, alias: string, cameraId: string) => `${session}:${alias}:${cameraId}`;

export function markCameraSaved(alias: string, cameraId: string, requests?: LatestRequestController) {
    const key = cameraSaveKey(getTabSessionRevision(), alias, cameraId);
    cameraSaveVersions.set(key, (cameraSaveVersions.get(key) ?? 0) + 1);
    const pending = requests ? pendingCameraLoads.get(requests) : undefined;
    if (pending && pending.alias === alias && pending.cameraId === cameraId && requests?.isCurrent(pending.ticket)) {
        requests.invalidate(['singletonTab', 'camera']);
    }
}

function omitUndefined<T>(value: T): T {
    if (Array.isArray(value)) return value.map(omitUndefined) as T;
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        return Object.fromEntries(
            Object.entries(value)
                .filter(([, entry]) => entry !== undefined)
                .map(([key, entry]) => [key, omitUndefined(entry)]),
        ) as T;
    }
    return value;
}

export async function cameraDetail(
    config: MediaServerConfigItem,
    cameraId: string,
    mode: CameraPageMode,
    fallback: CameraInfo & { detailLoaded?: boolean },
): Promise<CameraDetailFields>;
export async function cameraDetail(
    config: MediaServerConfigItem,
    cameraId: string,
    mode: CameraPageMode,
): Promise<CameraDetailFields | undefined>;
export async function cameraDetail(
    config: MediaServerConfigItem,
    cameraId: string,
    mode: CameraPageMode,
    fallback?: CameraInfo & { detailLoaded?: boolean },
): Promise<CameraDetailFields | undefined> {
    const { ip, port, alias } = config;
    const startSession = getTabSessionRevision();
    const saveKey = cameraSaveKey(startSession, alias, cameraId);
    const startSaveVersion = cameraSaveVersions.get(saveKey) ?? 0;
    const result = await getCamera(cameraId, buildBaseUrl(ip, port)).catch(() => undefined);
    if (!fallback && getTabSessionRevision() === startSession && (cameraSaveVersions.get(saveKey) ?? 0) !== startSaveVersion) {
        return undefined;
    }
    // The server response supplies optional details. Identity comes from the request.
    const saved = fallback?.camera_id === cameraId && fallback.detailLoaded !== false ? fallback : undefined;
    const detail = result?.success && result.data ? result.data : saved;
    const code: CameraTabCode = omitUndefined({
        ...(detail ?? { name: cameraId, table: '' }),
        ip, port, alias, camera_id: cameraId,
        detailLoaded: !!detail,
    });
    return { name: 'CAMERA: ' + cameraId, mode, code, savedCode: code };
}
