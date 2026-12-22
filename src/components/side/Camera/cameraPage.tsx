import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useManagementForm, useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import type { LatestRequestController, RequestTicket } from '@/features/tabs/core';
import { cameraDetail, markCameraSaved, type CameraTabCode } from './cameraTab';
import { Alert, Button, Checkbox, Dropdown, Input, Page, TextHighlight, Toast } from '@/design-system/components';
import { DetectObjectPicker } from './DetectObjectPicker';
import { useSetRecoilState } from 'recoil';
import { gCameraList, gCameraHealthTrigger } from '@/recoil/recoil';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MdRefresh } from 'react-icons/md';
import { CreateTableModal } from './CreateTableModal';
import { FFmpegConfig, FFmpegConfigType, FFMPEG_DEFAULT_CONFIG } from './FFmpegConfig';
import { EventsConfig } from './eventsConfig';
import {
    getTables,
    getDetects,
    createCamera,
    getCameraStatus,
    CameraCreateRequest,
    CameraInfo,
    CameraStatusType,
    CameraUpdateRequest,
    updateCamera,
    updateCameraDetectObjects,
    getCameraDetectObjects,
    enableCamera,
    disableCamera,
    pingCamera,
} from '@/api/repository/mediaSvr';
import { buildBaseUrl } from '@/components/dashboard/panels/video/utils/api';
import { CameraLivePreview } from './CameraLivePreview';

export type CameraPageMode = 'create' | 'edit' | 'readonly';

export type CameraPageProps = {
    ownerTabId: string;
    isActiveTab: boolean;
    mode?: CameraPageMode;
    pCode?: CameraTabCode;
};

export enum E_CAMERA {
    KEY = 'camera_id',
}

type PingAlert =
    | { kind: 'invalid'; url: string }
    | { kind: 'reachable'; ip: string; latency: string }
    | { kind: 'unreachable'; ip: string }
    | { kind: 'failed'; reason?: string };

type StaleDetectEntry = { alias: string; cameraId: string; ticket: RequestTicket };
const activeDetectRefresh = new WeakMap<LatestRequestController, Map<string, () => void>>();
const staleLoadDetectSync = new WeakMap<LatestRequestController, Map<string, StaleDetectEntry>>();
const cameraTabKey = (session: number, ownerTabId: string) => `${session}:${ownerTabId}`;
const cameraDetectKey = (session: number, ownerTabId: string, code?: CameraTabCode) =>
    code?.camera_id ? `${session}:${ownerTabId}:${code.alias ?? ''}:${code.camera_id}` : undefined;

const buildFfmpegPayload = (config: FFmpegConfigType) => ({
    ffmpeg_options: [
        { k: 'rtsp_transport', v: config.rtspTransport },
        { k: 'rtsp_flags', v: config.rtspFlags },
        { k: 'buffer_size', v: String(config.bufferSize) },
        { k: 'max_delay', v: String(config.maxDelay) },
        { k: 'probesize', v: String(config.probesize) },
        { k: 'analyzeduration', v: String(config.analyzeduration) },
        { k: 'use_wallclock_as_timestamps', v: config.useWallclockAsTimestamps },
        { k: 'c:v', v: config.videoCodec },
        { k: 'f', v: config.format },
        { k: 'seg_duration', v: String(config.segDuration) },
        { k: 'use_template', v: config.useTemplate ? '1' : '0' },
        { k: 'use_timeline', v: config.useTimeline ? '1' : '0' },
    ],
    ffmpeg_command: config.ffmpegCommand || undefined,
    output_dir: config.outputDir || undefined,
    archive_dir: config.archiveDir || undefined,
});

export const CameraPage = ({ mode = 'edit', pCode, ownerTabId, isActiveTab }: CameraPageProps) => {
    const { t } = useTranslation();
    const isCreateMode = mode === 'create';
    const isEditMode = mode === 'edit';
    const isReadOnlyMode = mode === 'readonly';
    const baseUrl = pCode && pCode?.ip ? buildBaseUrl(pCode?.ip, pCode?.port) : undefined;
    const svrName = pCode ? pCode?.alias : undefined;
    const { owner, write, close, edited } = useManagementForm(ownerTabId);
    const { pendingLoadTicket } = useManagementTabs();
    const { getLatestRequestController } = useTabRuntimeCommands();
    const read = useReadTabsTransaction();
    const detectRequestSeq = useRef(0);
    const detectSyncPromise = useRef<Promise<void>>();
    const detectObjectsRef = useRef<string[]>([]);
    const missingDetail = !isCreateMode && !pCode?.detailLoaded;
    const pendingEdits = useRef<Partial<CameraInfo>>();
    const recordEdit = useCallback((change: Partial<CameraInfo> = {}) => {
        if (!owner.read()) return;
        if (pendingEdits.current) Object.assign(pendingEdits.current, change);
        edited();
    }, [owner, edited]);
    const setCameraList = useSetRecoilState(gCameraList);
    const [tableModal, setTableModal] = useState<'closed' | 'waiting' | 'open'>('closed');
    useEffect(() => {
        if (tableModal === 'waiting' && isActiveTab && owner.read(true)) setTableModal('open');
    }, [tableModal, isActiveTab, owner]);
    const setCameraHealthTrigger = useSetRecoilState(gCameraHealthTrigger);
    const [isLoading, setIsLoading] = useState(false);
    const [ffmpegConfig, setFfmpegConfig] = useState<FFmpegConfigType>(FFMPEG_DEFAULT_CONFIG);
    const [tableList, setTableList] = useState<string[]>([]);
    const [detectList, setDetectList] = useState<string[]>([]);

    // Form state
    const [selectedTable, setSelectedTable] = useState<string>('');
    const [newTableName, setNewTableName] = useState<string>('');
    const [cameraName, setCameraName] = useState<string>('');
    const [cameraDesc, setCameraDesc] = useState<string>('');
    const [rtspUrl, setRtspUrl] = useState<string>('');
    const [_webrtcUrl, setWebrtcUrl] = useState<string>('');

    // AI Model state
    const [detectObjects, setDetectObjects] = useState<string[]>([]);
    const updateDetectObjects = useCallback((next: string[]) => {
        detectObjectsRef.current = next;
        setDetectObjects(next);
    }, []);
    const [saveObjects, setSaveObjects] = useState<boolean>(false);

    // Validation state
    const [cameraNameError, setCameraNameError] = useState(false);

    // Ping state
    const [pingAlert, setPingAlert] = useState<PingAlert | null>(null);
    const [isPinging, setIsPinging] = useState(false);

    // Camera status state
    const [cameraStatus, setCameraStatus] = useState<CameraStatusType>('stopped');

    const extractIpFromRtspUrl = (url: string): string | null => {
        // Match IP/hostname after @ or after rtsp://
        const match = url.match(/rtsp:\/\/(?:[^@]+@)?([^:/]+)/i);
        return match ? match[1] : null;
    };

    const handlePing = useCallback(async () => {
        setPingAlert(null);
        const ip = extractIpFromRtspUrl(rtspUrl);
        if (!ip) {
            setPingAlert({ kind: 'invalid', url: rtspUrl });
            return;
        }

        setIsPinging(true);
        try {
            const res = await pingCamera(ip, baseUrl);
            if (res.success && res.data?.alive) {
                setPingAlert({ kind: 'reachable', ip, latency: res.data.latency });
            } else {
                setPingAlert({ kind: 'unreachable', ip });
            }
        } catch (err) {
            setPingAlert({ kind: 'failed', reason: err instanceof Error ? err.message : undefined });
        } finally {
            setIsPinging(false);
        }
    }, [rtspUrl, baseUrl]);

    const applyDetectObjectChange = async (op: 'add' | 'remove', name: string) => {
        const current = detectObjectsRef.current;
        const next = op === 'add'
            ? (current.includes(name) ? null : [...current, name])
            : (current.includes(name) ? current.filter((d) => d !== name) : null);
        if (!next) return;
        ++detectRequestSeq.current;
        detectSyncPromise.current = undefined;
        staleLoadDetectSync.get(getLatestRequestController())?.delete(cameraTabKey(owner.sessionRevision, ownerTabId));
        recordEdit({ detect_objects: next });
        updateDetectObjects(next);

        if (isEditMode && pCode?.detailLoaded) {
            try {
                await updateCameraDetectObjects(pCode[E_CAMERA.KEY], { detect_objects: next }, baseUrl);
            } catch {
            }
        }
    };

    const handleAddDetectObject = (name: string) => applyDetectObjectChange('add', name);

    const handleRemoveDetectObject = (name: string) => applyDetectObjectChange('remove', name);

    const fetchTables = useCallback(async () => {
        try {
            const res = await getTables(baseUrl);
            if (owner.read() && res.success && res.data?.tables) {
                const tables: string[] = res.data?.tables;
                setTableList(tables);

                // If tables exist, set first table as default
                if (tables.length > 0) {
                    setSelectedTable(tables[0]);
                } else {
                    // If no tables exist, open create table modal
                    setTableModal('waiting');
                }
            }
        } catch (err) {
        }
    }, [baseUrl, owner]);

    const fetchDetects = useCallback(async () => {
        try {
            const res = await getDetects(baseUrl);
            if (res.success && res.data?.detect_objects) {
                setDetectList(res.data.detect_objects);
            }
        } catch (err) {
        }
    }, [baseUrl]);

    const fetchCameraStatus = useCallback(
        async (id: string) => {
            try {
                const res = await getCameraStatus(id, baseUrl);
                if (res.success && res.data?.status) {
                    setCameraStatus(res.data.status);
                }
            } catch (err) {
            }
        },
        [baseUrl]
    );

    const fetchCameraDetectObjects = useCallback(() => {
        const cameraId = pCode?.camera_id;
        if (!cameraId || owner.read()?.code?.camera_id !== cameraId) return;
        // This refresh follows a server write. Calling edited() here would cancel a newer sidebar selection.
        const req = ++detectRequestSeq.current;
        const promise = getCameraDetectObjects(cameraId, baseUrl)
            .catch(() => undefined)
            .then((res) => {
                if (!res?.success || req !== detectRequestSeq.current || owner.read()?.code?.camera_id !== cameraId) return;
                updateDetectObjects(res.data?.detect_objects ?? []);
                const requests = getLatestRequestController();
                const tKey = cameraTabKey(owner.sessionRevision, ownerTabId);
                const stale = staleLoadDetectSync.get(requests);
                const entry = stale?.get(tKey);
                if (entry && entry.cameraId === cameraId && !requests.isCurrent(entry.ticket)) stale?.delete(tKey);
            })
            .finally(() => {
                if (detectSyncPromise.current === promise) detectSyncPromise.current = undefined;
            });
        detectSyncPromise.current = promise;
        return promise;
    }, [pCode, baseUrl, owner, ownerTabId, updateDetectObjects, getLatestRequestController]);

    useLayoutEffect(() => {
        const key = cameraDetectKey(owner.sessionRevision, ownerTabId, pCode);
        if (!key) return;
        const requests = getLatestRequestController();
        const registry = activeDetectRefresh.get(requests) ?? new Map<string, () => void>();
        registry.set(key, fetchCameraDetectObjects);
        activeDetectRefresh.set(requests, registry);
        return () => {
            if (registry.get(key) === fetchCameraDetectObjects) registry.delete(key);
        };
    }, [owner.sessionRevision, ownerTabId, pCode, getLatestRequestController, fetchCameraDetectObjects]);

    const handleDetectObjectsChange = useCallback(() => {
        const cameraId = pCode?.camera_id;
        if (!cameraId) return;
        const live = read.getBoards().find(board => board.id === ownerTabId);
        if (read.getSessionRevision() !== owner.sessionRevision || live?.type !== 'camera'
            || live.code?.alias !== pCode.alias || live.code?.camera_id !== cameraId) return;
        const key = cameraDetectKey(owner.sessionRevision, ownerTabId, pCode);
        if (!key) return;
        const requests = getLatestRequestController();
        const ticket = pendingLoadTicket('camera');
        if (ticket) {
            const stale = staleLoadDetectSync.get(requests) ?? new Map<string, StaleDetectEntry>();
            stale.set(cameraTabKey(owner.sessionRevision, ownerTabId), { alias: pCode.alias ?? '', cameraId, ticket });
            staleLoadDetectSync.set(requests, stale);
        }
        activeDetectRefresh.get(requests)?.get(key)?.();
    }, [pCode, ownerTabId, owner.sessionRevision, read, getLatestRequestController, pendingLoadTicket]);

    const handleToggleCameraStatus = useCallback(async () => {
        if (!pCode?.[E_CAMERA.KEY]) return;
        recordEdit();
        try {
            const res = cameraStatus === 'running' ? await disableCamera(pCode[E_CAMERA.KEY], baseUrl) : await enableCamera(pCode[E_CAMERA.KEY], baseUrl);
            if (res.success) {
                fetchCameraStatus(pCode[E_CAMERA.KEY]);
                setCameraHealthTrigger((prev) => prev + 1);
            }
        } catch (err) {
        }
    }, [pCode, cameraStatus, fetchCameraStatus, baseUrl, recordEdit, setCameraHealthTrigger]);

    const handleTableCreated = useCallback(
        (tableName: string) => {
            recordEdit({ table: tableName });
            setTableList((prevList) => [...prevList, tableName]);
            setSelectedTable(tableName);
        },
        [recordEdit]
    );

    const handleSave = () => write(async ({ current, unchanged }) => {
        if (!pCode || missingDetail || isReadOnlyMode) return;
        if (isCreateMode) {
            setCameraNameError(!cameraName);
            if (!selectedTable || !cameraName) return;
        }
        const startCode = owner.read()?.code;
        const startSession = read.getSessionRevision();
        const draft: Partial<CameraInfo> = {};
        pendingEdits.current = draft;
        setIsLoading(true);
        try {
            while (detectSyncPromise.current) await detectSyncPromise.current;
            if (!current()) return;
            const currentDetectObjects = detectObjectsRef.current;
            const payload: CameraUpdateRequest = {
                desc: cameraDesc || undefined,
                rtsp_url: rtspUrl || undefined,
                model_id: 0, // FIX 0
                detect_objects: currentDetectObjects.length > 0 ? currentDetectObjects : undefined,
                save_objects: saveObjects,
                ...buildFfmpegPayload(ffmpegConfig),
            };
            let saved: CameraInfo;
            if (isCreateMode) {
                const create: CameraCreateRequest = { ...payload, table: selectedTable, name: cameraName, server_url: pCode.ip || undefined };
                const res = await createCamera(create, baseUrl);
                if (read.getSessionRevision() !== startSession) return;
                if (!res.success || !res.data) {
                    if (current()) showTranslatedToast(Toast.error, t => res.reason || t('camera-page.create-failed.error'));
                    return;
                }
                const { server_url: _serverUrl, ...cameraBody } = create;
                saved = { ...cameraBody, ...res.data };
                const alias = pCode.alias;
                setCameraList(prev => ({
                    ...prev,
                    [alias]: [...(prev[alias] ?? []), { id: saved.camera_id, label: saved.name }],
                }));
                if (!current()) return;
                showTranslatedToast(Toast.success, t => t('camera-page.created.success', { name: cameraName }));
            } else {
                const res = await updateCamera(pCode.camera_id, payload, baseUrl);
                if (!current()) return;
                if (!res.success) {
                    showTranslatedToast(Toast.error, t => res.reason || t('camera-page.save-failed.error'));
                    return;
                }
                markCameraSaved(pCode.alias, pCode.camera_id, getLatestRequestController());
                saved = { ...pCode, ...payload, ...res.data, camera_id: pCode.camera_id };
                showTranslatedToast(Toast.success, t => t('camera-page.saved.success'));
            }

            const fields = await cameraDetail(pCode, saved.camera_id, 'readonly', saved);
            if (!current()) return;
            const reopenedMidSave = owner.read()?.code !== startCode;
            if (unchanged()) {
                owner.commitSave(board => ({ ...board, ...fields }));
            } else if (isCreateMode || reopenedMidSave) {
                // Carry only edits made after Submit onto the freshly saved server detail.
                owner.commitSave(board => ({ ...board, ...fields, mode: 'edit', code: { ...fields.code, ...draft } }));
            } else {
                // Keeping the same code object leaves the local form (including FFmpeg) intact.
                owner.commitSave(board => ({ ...board, savedCode: fields.savedCode }));
            }
        } catch {
            if (current()) showTranslatedToast(Toast.error, t => t(isCreateMode ? 'camera-page.create-failed.error' : 'camera-page.save-failed.error'));
        } finally {
            pendingEdits.current = undefined;
            if (current()) setIsLoading(false);
        }
    });

    useEffect(() => {
        // Reset all form state
        setPingAlert(null);
        setSelectedTable('');
        setNewTableName('');
        setCameraName('');
        setCameraDesc('');
        updateDetectObjects([]);
        setSaveObjects(false);
        setFfmpegConfig({ ...FFMPEG_DEFAULT_CONFIG });
        setCameraStatus('stopped');

        if (isCreateMode) {
            // Create mode: set default URL templates
            setRtspUrl('');
            setWebrtcUrl('');
            setSelectedTable('');
            setTableList([]);
        } else if ((isEditMode || isReadOnlyMode) && pCode) {
            // Edit mode: initialize empty, then populate from server data
            setRtspUrl(pCode.rtsp_url ?? '');
            setWebrtcUrl(pCode.webrtc_url ?? '');
            setNewTableName(pCode.table ?? '');
            setCameraName(pCode.name ?? '');
            setCameraDesc(pCode.desc ?? '');
            updateDetectObjects(pCode.detect_objects ?? []);
            if (pCode.save_objects !== undefined) setSaveObjects(pCode.save_objects);

            // Populate ffmpegConfig from pCode.ffmpeg_options
            if (pCode.ffmpeg_options) {
                const newFfmpegConfig: FFmpegConfigType = { ...FFMPEG_DEFAULT_CONFIG };

                // Convert array of {k, v} to config object
                pCode.ffmpeg_options.forEach((option) => {
                    const { k, v } = option;
                    switch (k) {
                        case 'rtsp_transport':
                            newFfmpegConfig.rtspTransport = String(v || '');
                            break;
                        case 'rtsp_flags':
                            newFfmpegConfig.rtspFlags = String(v || '');
                            break;
                        case 'buffer_size':
                            newFfmpegConfig.bufferSize = Number(v) || 0;
                            break;
                        case 'max_delay':
                            newFfmpegConfig.maxDelay = Number(v) || 0;
                            break;
                        case 'probesize':
                            newFfmpegConfig.probesize = Number(v) || 0;
                            break;
                        case 'analyzeduration':
                            newFfmpegConfig.analyzeduration = Number(v) || 0;
                            break;
                        case 'use_wallclock_as_timestamps':
                            newFfmpegConfig.useWallclockAsTimestamps = String(v || '');
                            break;
                        case 'c:v':
                            newFfmpegConfig.videoCodec = String(v || '');
                            break;
                        case 'f':
                            newFfmpegConfig.format = String(v || '');
                            break;
                        case 'seg_duration':
                            newFfmpegConfig.segDuration = Number(v) || 0;
                            break;
                        case 'use_template':
                            newFfmpegConfig.useTemplate = v === '1' || v === 1;
                            break;
                        case 'use_timeline':
                            newFfmpegConfig.useTimeline = v === '1' || v === 1;
                            break;
                    }
                });

                // Set additional ffmpeg fields
                if (pCode.ffmpeg_command) newFfmpegConfig.ffmpegCommand = pCode.ffmpeg_command;
                if (pCode.output_dir) newFfmpegConfig.outputDir = pCode.output_dir;
                if (pCode.archive_dir) newFfmpegConfig.archiveDir = pCode.archive_dir;

                setFfmpegConfig(newFfmpegConfig);
            }

            // Fetch camera status
            if (pCode.detailLoaded && pCode[E_CAMERA.KEY]) {
                fetchCameraStatus(pCode[E_CAMERA.KEY]);
            }
        }
    }, [pCode, mode, fetchCameraStatus, updateDetectObjects]);

    useEffect(() => {
        const requests = getLatestRequestController();
        const stale = staleLoadDetectSync.get(requests);
        const tKey = cameraTabKey(owner.sessionRevision, ownerTabId);
        const entry = stale?.get(tKey);
        if (!entry) return;
        if (entry.alias === (pCode?.alias ?? '') && entry.cameraId === pCode?.camera_id) {
            if (!requests.isCurrent(entry.ticket)) {
                stale?.delete(tKey);
                void fetchCameraDetectObjects();
            }
        } else {
            stale?.delete(tKey);
        }
    }, [pCode, mode, owner.sessionRevision, ownerTabId, getLatestRequestController, fetchCameraDetectObjects]);

    useEffect(() => {
        // Only fetch tables in create mode
        if (isCreateMode) {
            fetchTables();
        }
        fetchDetects();
    }, [isCreateMode, fetchTables, fetchDetects]);

    return (
        <>
            {/* Show info */}
            {(isCreateMode || isReadOnlyMode || pCode) && (
                <Page>
                    <Page.Header />
                    <Page.Body footer={isReadOnlyMode ? false : true}>
                        <Page.ContentBlock pHoverNone pSticky style={{ padding: '12px 0 0 0' }}>
                            <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                                <Page.DpRow style={{ width: '100%', justifyContent: 'space-between' }}>
                                    {isCreateMode ? (
                                        <Page.DpRow style={{ gap: '8px' }}>
                                            <Page.SubTitle>{t('camera-page.new.label')}</Page.SubTitle>
                                        </Page.DpRow>
                                    ) : missingDetail ? (
                                        <Page.SubTitle>{pCode?.camera_id}</Page.SubTitle>
                                    ) : (
                                        <Page.DpRow style={{ gap: '8px' }}>
                                            <Page.SubTitle>{cameraName || pCode?.camera_id}</Page.SubTitle>
                                            <Page.DpRow style={{ gap: '8px', alignItems: 'center' }}>
                                                <Page.Switch pState={cameraStatus === 'running'} pCallback={handleToggleCameraStatus} />
                                                <TextHighlight variant={cameraStatus === 'running' ? 'neutral' : 'muted'} style={{ cursor: 'pointer', fontSize: '12px' }}>
                                                    {t(cameraStatus === 'running' ? 'camera-page.enabled.label' : 'camera-page.disabled.label')}
                                                </TextHighlight>
                                            </Page.DpRow>
                                        </Page.DpRow>
                                    )}
                                    {isReadOnlyMode && pCode?.detailLoaded && <CameraLivePreview webrtcUrl={cameraStatus === 'running' ? pCode.webrtc_url : undefined} />}
                                </Page.DpRow>
                                <Page.DpRow style={{ flexDirection: 'column', alignItems: 'start', paddingBottom: '8px' }}>
                                    <TextHighlight>{svrName}</TextHighlight>
                                    <TextHighlight variant="muted" style={{ fontSize: '12px' }}>
                                        {baseUrl}
                                    </TextHighlight>
                                </Page.DpRow>
                                {missingDetail && <Alert variant="error" message={t('camera-page.load-failed.error')} />}
                                {!isCreateMode && !missingDetail && (
                                    <>
                                        <Page.ContentDesc>
                                            <TextHighlight variant="primary">{t('camera-page.table.label')}</TextHighlight> {newTableName}
                                        </Page.ContentDesc>
                                        <Page.Space />
                                        <Page.ContentDesc>{cameraDesc}</Page.ContentDesc>
                                    </>
                                )}
                            </Page.ContentBlock>
                            <Page.Divi spacing="0" />
                        </Page.ContentBlock>

                        {isCreateMode ? (
                            <Page.ContentBlock pHoverNone>
                                <Page.ContentTitle>{t('camera-page.basic.label')}</Page.ContentTitle>
                                <Page.ContentBlock pHoverNone>
                                    <Dropdown.Root
                                        disabled
                                        fullWidth
                                        options={tableList.map((table) => ({ label: table, value: table }))}
                                        placeholder={t('camera-page.select-table.label')}
                                        value={selectedTable}
                                        onChange={(val) => {
                                            recordEdit({ table: val });
                                            setSelectedTable(val);
                                        }}
                                        label={<span style={{ fontSize: '12px', fontWeight: 500 }}>{t('camera-page.target-table.label')}</span>}
                                    >
                                        <Dropdown.Trigger />
                                        <Dropdown.Menu>
                                            <Dropdown.List />
                                        </Dropdown.Menu>
                                    </Dropdown.Root>
                                </Page.ContentBlock>
                                <Page.ContentBlock pHoverNone>
                                    <Input
                                        size="md"
                                        label={
                                            <>
                                                {t('camera-page.name.label')} <span style={{ color: 'var(--color-danger, var(--neo-error-main, rgb(255, 83, 83)))' }}>*</span>
                                            </>
                                        }
                                        placeholder="CAM-01"
                                        disabled={isLoading}
                                        fullWidth
                                        value={cameraName}
                                        error={cameraNameError ? t('camera-page.required.error') : ''}
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            if (v === '' || /^[^!@#$%^&*()+=[\]{};:'",<>?/\\|`~\s]+$/.test(v)) {
                                                recordEdit({ name: v });
                                                setCameraName(v);
                                                if (cameraNameError) setCameraNameError(false);
                                            }
                                        }}
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock pHoverNone>
                                    <Input
                                        label={t('camera-page.content.description')}
                                        placeholder={t('camera-page.enter.description')}
                                        fullWidth
                                        value={cameraDesc}
                                        onChange={(e) => {
                                            recordEdit({ desc: e.target.value });
                                            setCameraDesc(e.target.value);
                                        }}
                                    />
                                </Page.ContentBlock>
                            </Page.ContentBlock>
                        ) : null}

                        {/* conn info */}
                        <Page.ContentBlock pHoverNone>
                            <Page.DpRow style={{ textWrap: 'nowrap', gap: '20px' }}>
                                <Page.ContentTitle>{t('camera-page.connection.label')}</Page.ContentTitle>
                                <Page.Divi direction="horizontal" />
                            </Page.DpRow>
                            <Page.ContentBlock pHoverNone>
                                <Page.DpRow style={{ textWrap: 'nowrap', gap: '8px', alignItems: 'end' }}>
                                    <Input
                                        label={t('camera-page.camera-information.label')}
                                        placeholder={`rtsp://{USER}:{PASSWORD}@{IP}:{PORT}/live`}
                                        value={rtspUrl}
                                        onChange={(e) => {
                                            recordEdit({ rtsp_url: e.target.value });
                                            setRtspUrl(e.target.value);
                                            if (pingAlert) setPingAlert(null);
                                        }}
                                        fullWidth
                                        disabled={isReadOnlyMode || missingDetail}
                                    />
                                    <Button variant="success" size="sm" onClick={handlePing} loading={isPinging} disabled={isPinging || missingDetail} style={{ height: '32px' }}>
                                        {t('camera-page.ping.label')}
                                    </Button>
                                </Page.DpRow>
                                {pingAlert && (
                                    <>
                                        <Page.Space />
                                        <Alert variant={pingAlert.kind === 'reachable' ? 'success' : 'error'} message={
                                            pingAlert.kind === 'invalid' ? t('camera-page.invalid-rtsp.error', { url: pingAlert.url || t('camera-page.empty.label') })
                                                : pingAlert.kind === 'reachable' ? t('camera-page.reachable.label', { ip: pingAlert.ip, latency: pingAlert.latency })
                                                : pingAlert.kind === 'unreachable' ? t('camera-page.unreachable.label', { ip: pingAlert.ip })
                                                : t('camera-page.ping-failed.error', { reason: pingAlert.reason ?? t('camera-page.unknown.label') })
                                        } onClose={() => setPingAlert(null)} />
                                    </>
                                )}
                            </Page.ContentBlock>
                        </Page.ContentBlock>

                        {/* model info */}
                        <Page.ContentBlock pHoverNone>
                            <Page.DpRow style={{ textWrap: 'nowrap', gap: '20px' }}>
                                <Page.ContentTitle>{t('camera-page.detect-information.label')}</Page.ContentTitle>
                                <Page.Divi direction="horizontal" />
                            </Page.DpRow>
                            <Page.ContentBlock pHoverNone>
                                <Page.DpRow style={{ gap: '4px', alignItems: 'center', marginBottom: '8px' }}>
                                    <TextHighlight variant="muted" style={{ fontSize: '12px' }}>
                                        {t('camera-page.detect-objects.label')}
                                    </TextHighlight>
                                    <Button variant="ghost" size="xsm" icon={<MdRefresh size={16} />} onClick={fetchDetects} aria-label={t('camera-page.refresh.label')} />
                                </Page.DpRow>
                                <DetectObjectPicker
                                    items={detectObjects}
                                    options={detectList}
                                    onAdd={handleAddDetectObject}
                                    onRemove={handleRemoveDetectObject}
                                    readonly={isReadOnlyMode || missingDetail}
                                />
                            </Page.ContentBlock>
                            <Page.ContentBlock pHoverNone>
                                <Checkbox
                                    size="sm"
                                    label={t('camera-page.save-results.label')}
                                    helperText={t('camera-page.save-results.hint')}
                                    checked={saveObjects}
                                    onChange={(e) => {
                                        recordEdit({ save_objects: e.target.checked });
                                        setSaveObjects(e.target.checked);
                                    }}
                                    disabled={isReadOnlyMode || missingDetail}
                                />
                            </Page.ContentBlock>
                        </Page.ContentBlock>

                        {/* event info */}
                        {pCode?.detailLoaded && (isEditMode || isReadOnlyMode) ? (
                            <Page.ContentBlock pHoverNone style={{ margin: 0 }}>
                                <EventsConfig selectedCamera={pCode[E_CAMERA.KEY]} onDetectObjectsChange={handleDetectObjectsChange} baseUrl={baseUrl} />
                            </Page.ContentBlock>
                        ) : null}

                        {/* ffmpeg info */}
                        {!isCreateMode && !missingDetail && (
                            <FFmpegConfig value={ffmpegConfig} readOnly={isReadOnlyMode} onChange={config => {
                                recordEdit(buildFfmpegPayload(config));
                                setFfmpegConfig(config);
                            }} />
                        )}
                    </Page.Body>
                    {!isReadOnlyMode && (
                        <Page.Footer>
                            <Page.DpRow style={{ justifyContent: 'end', width: '100%' }}>
                                <Button.Group>
                                    <Button size="sm" onClick={handleSave} loading={isLoading} disabled={isLoading || missingDetail}>
                                        {t(isCreateMode ? 'camera-controls.create.label' : 'camera-page.save.label')}
                                    </Button>
                                </Button.Group>
                            </Page.DpRow>
                        </Page.Footer>
                    )}
                </Page>
            )}

            {tableModal === 'open' && <CreateTableModal
                isOpen
                onClose={(keepTab) => {
                    setTableModal('closed');
                    // If no tables exist, close camera create page
                    if (!keepTab) close();
                }}
                onCreated={handleTableCreated}
                baseUrl={baseUrl}
            />}
        </>
    );
};
