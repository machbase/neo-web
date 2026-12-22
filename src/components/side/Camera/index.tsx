import { useTranslation } from 'react-i18next';
import { TaggedText } from '@/i18n/TaggedText';
import { MdRefresh } from 'react-icons/md';
import { Badge, Button, ContextMenu, Side, StatusIndicator } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { GoPlus } from 'react-icons/go';
import { useRecoilState, useRecoilValue } from 'recoil';
import { gCameraList, gCameraHealthTrigger } from '@/recoil/recoil';
import { useTabSelector, useActiveCamera, useManagementTabs, useManagementWrite, useTabTransaction } from '@/features/tabs/runtime';
import { cameraDetail, pendingCameraLoads } from './cameraTab';
import icons from '@/utils/icons';
import { loadCameras, getCameraEventCount, buildBaseUrl, type CameraItem } from '@/components/dashboard/panels/video/utils/api';
import type { CameraPageMode } from './cameraPage';
import {
    deleteCamera,
    getCamerasHealth,
    getMediaServerConfig,
    type MediaServerConfigItem,
    type CameraStatusResponse,
} from '@/api/repository/mediaSvr';
import { VscServer, VscEdit } from 'react-icons/vsc';
import { BadgeStatus } from '@/components/badge';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import { Delete } from '@/assets/icons/Icon';

export const CameraSide = () => {
    const { t } = useTranslation();
    const { open, load, pendingLoadTicket } = useManagementTabs();
    const write = useManagementWrite();
    const run = useTabTransaction();
    const [sIsCollapse, setIsCollapse] = useState<boolean>(true);
    const [serverCameraMap, setServerCameraMap] = useRecoilState(gCameraList);
    const sActiveName = useActiveCamera();
    const [sIsLoading, setIsLoading] = useState<boolean>(false);
    const [serverEventCountMap, setServerEventCountMap] = useState<Record<string, number>>({});
    const cameraHealthTrigger = useRecoilValue(gCameraHealthTrigger);
    const PAGE_TYPE = 'camera';
    const EVENT_PAGE = 'event';

    // Per-server state
    const [serverConfigs, setServerConfigs] = useState<MediaServerConfigItem[]>([]);
    const [serverHealthMap, setServerHealthMap] = useState<Record<string, Record<string, CameraStatusResponse['status']>>>({});
    const [serverCollapseMap, setServerCollapseMap] = useState<Record<string, boolean>>({});
    const [serverErrorMap, setServerErrorMap] = useState<Record<string, boolean>>({});
    const [serverLoadedMap, setServerLoadedMap] = useState<Record<string, boolean>>({});
    const [cameraContextMenu, setCameraContextMenu] = useState<{ open: boolean; x: number; y: number; camera: CameraItem | null; config: MediaServerConfigItem | null }>({
        open: false,
        x: 0,
        y: 0,
        camera: null,
        config: null,
    });
    const [isDeleteCameraModalOpen, setIsDeleteCameraModalOpen] = useState(false);
    const [deleteCameraTarget, setDeleteCameraTarget] = useState<{ camera: CameraItem; config: MediaServerConfigItem } | null>(null);

    // Determine which server the currently active tab belongs to
    const activeServerAlias = useTabSelector<string>(({ tabById, activeTabId }) => {
        const current = tabById[activeTabId]?.payload;
        if (current?.kind === 'camera' || current?.kind === 'event' || current?.kind === 'blackboxsvr') {
            return current.page.alias || '';
        }
        return '';
    });

    const handleServerClick = (config: MediaServerConfigItem) => {
        // Toggle collapse
        setServerCollapseMap((prev) => ({ ...prev, [config.alias]: !prev[config.alias] }));
    };

    const fetchServerCameras = async (config: MediaServerConfigItem) => {
        const baseUrl = buildBaseUrl(config.ip, config.port);
        const cameras = await loadCameras(baseUrl);
        setServerCameraMap((prev) => ({ ...prev, [config.alias]: cameras }));
        setServerLoadedMap((prev) => ({ ...prev, [config.alias]: true }));
    };

    const fetchServerHealth = async (config: MediaServerConfigItem): Promise<boolean> => {
        try {
            const baseUrl = buildBaseUrl(config.ip, config.port);
            const res = await getCamerasHealth(baseUrl);
            if (res.data?.cameras?.length) {
                const map: Record<string, CameraStatusResponse['status']> = {};
                res.data.cameras.forEach((c) => {
                    map[c.name] = c.status;
                });
                setServerHealthMap((prev) => ({ ...prev, [config.alias]: map }));
            }
            setServerErrorMap((prev) => ({ ...prev, [config.alias]: false }));
            return true;
        } catch (err) {
            setServerErrorMap((prev) => ({ ...prev, [config.alias]: true }));
            return false;
        }
    };

    const fetchServerEventCount = async (config: MediaServerConfigItem) => {
        const baseUrl = buildBaseUrl(config.ip, config.port);
        const count = await getCameraEventCount(baseUrl);
        setServerEventCountMap((prev) => ({ ...prev, [config.alias]: count }));
    };

    const fetchAllServers = async (configs: MediaServerConfigItem[]) => {
        setIsLoading(true);
        const minDelay = new Promise((r) => setTimeout(r, 100));
        await Promise.all([
            minDelay,
            ...configs.map(async (config) => {
                const healthy = await fetchServerHealth(config);
                if (!healthy) return;
                await fetchServerCameras(config);
                await fetchServerEventCount(config);
            }),
        ]);
        setIsLoading(false);
    };

    const openInfo = (camera: CameraItem, config: MediaServerConfigItem, mode: CameraPageMode = 'readonly') => {
        const promise = load(PAGE_TYPE, () => cameraDetail(config, camera.id, mode));
        const requests = run(tx => tx.getLatestRequestController());
        const ticket = pendingLoadTicket(PAGE_TYPE);
        if (ticket) {
            pendingCameraLoads.set(requests, { ticket, alias: config.alias, cameraId: camera.id });
            promise.finally(() => {
                if (pendingCameraLoads.get(requests)?.ticket === ticket) pendingCameraLoads.delete(requests);
            });
        }
        return promise;
    };

    const reloadConfigs = () => {
        getMediaServerConfig().then((configs) => {
            if (configs.length > 0) {
                setServerConfigs(configs);
                setServerCollapseMap((prev) => {
                    const updated = { ...prev };
                    configs.forEach((c) => {
                        if (!(c.alias in updated)) updated[c.alias] = true;
                    });
                    return updated;
                });
                fetchAllServers(configs);
            } else {
                setServerConfigs([]);
            }
        });
    };

    const handleRefresh = (e: React.MouseEvent) => {
        e && e.stopPropagation();
        reloadConfigs();
    };

    const handleCollapse = () => {
        setIsCollapse(!sIsCollapse);
    };

    const handleCameraContextMenu = (e: React.MouseEvent, camera: CameraItem, config: MediaServerConfigItem) => {
        e.preventDefault();
        e.stopPropagation();
        setCameraContextMenu({ open: true, x: e.pageX, y: e.pageY, camera, config });
    };

    const closeCameraContextMenu = () => {
        setCameraContextMenu((prev) => ({ ...prev, open: false }));
    };

    const handleEditCameraMenu = () => {
        if (!cameraContextMenu.camera || !cameraContextMenu.config) return;
        openInfo(cameraContextMenu.camera, cameraContextMenu.config, 'edit');
        closeCameraContextMenu();
    };

    const handleDeleteCameraMenu = () => {
        if (!cameraContextMenu.camera || !cameraContextMenu.config) return;
        setDeleteCameraTarget({ camera: cameraContextMenu.camera, config: cameraContextMenu.config });
        closeCameraContextMenu();
        setIsDeleteCameraModalOpen(true);
    };

    const handleConfirmDeleteCamera = async () => {
        if (!deleteCameraTarget) return;
        const { camera, config } = deleteCameraTarget;
        const cameraId = camera.id;
        const baseUrl = buildBaseUrl(config.ip, config.port);

        const target = run(tx => {
            const tab = tx.getBoards().find(board => board.type === PAGE_TYPE && board.code?.alias === config.alias && board.code?.camera_id === cameraId);
            return {
                id: tab?.id,
                revision: tab && tx.getTabMeta(tab.id)?.remountRevision,
                session: tx.getSessionRevision(),
                pendingLoad: pendingLoadTicket(PAGE_TYPE),
            };
        });
        await write(PAGE_TYPE, [config.alias, cameraId], async () => {
            const res = await deleteCamera(cameraId, baseUrl).catch(() => undefined);
            if (!res?.success || run(tx => tx.getSessionRevision()) !== target.session) return;
            setIsDeleteCameraModalOpen(false);
            setDeleteCameraTarget(null);
            setServerCameraMap(prev => ({
                ...prev, [config.alias]: (prev[config.alias] ?? []).filter(camera => camera.id !== cameraId),
            }));
            run(tx => {
                const requests = tx.getLatestRequestController();
                const pendingLoad = pendingLoadTicket(PAGE_TYPE);
                const loading = pendingLoad ? pendingCameraLoads.get(requests) : undefined;
                const matchedLoad = loading && loading.ticket === pendingLoad ? loading : undefined;
                const loadingDeletedCamera = matchedLoad?.alias === config.alias && matchedLoad.cameraId === cameraId;
                const loadingOtherCamera = !!pendingLoad && !loadingDeletedCamera
                    && (!!matchedLoad || pendingLoad !== target.pendingLoad);
                if (loadingOtherCamera) return;
                if (target.id && tx.getTabMeta(target.id)?.remountRevision === target.revision) {
                    tx.closeTab(target.id, false);
                } else if (loadingDeletedCamera) {
                    requests.invalidate(['singletonTab', PAGE_TYPE]);
                }
            });
        });
    };

    const handleAddCamera = (e: React.MouseEvent, config: MediaServerConfigItem) => {
        e.stopPropagation();
        open(PAGE_TYPE, { name: 'CAMERA: New', mode: 'create', code: config, savedCode: config });
    };

    const handleEvent = (e: React.MouseEvent, config: MediaServerConfigItem) => {
        e.stopPropagation();
        setServerEventCountMap(prev => ({ ...prev, [config.alias]: 0 }));
        open(EVENT_PAGE, { name: 'EVENT: ' + config.alias, code: config, savedCode: config });
    };

    /** Load media server configs from file on mount */
    useEffect(() => {
        getMediaServerConfig().then((configs) => {
            if (configs.length > 0) {
                setServerConfigs(configs);
                // Initialize collapse state (all expanded)
                const collapseInit: Record<string, boolean> = {};
                configs.forEach((c) => {
                    collapseInit[c.alias] = true;
                });
                setServerCollapseMap(collapseInit);
                fetchAllServers(configs);
            }
        });
    }, []);

    /** Re-fetch health when camera status is toggled */
    useEffect(() => {
        if (cameraHealthTrigger > 0) {
            serverConfigs.forEach((config) => fetchServerHealth(config));
        }
    }, [cameraHealthTrigger]);

    /** Polling: health check + event count every 10 seconds */
    useEffect(() => {
        if (serverConfigs.length === 0) return;

        const poll = async () => {
            await Promise.all(
                serverConfigs.map(async (config) => {
                    const healthy = await fetchServerHealth(config);
                    if (healthy) {
                        await fetchServerEventCount(config);
                    }
                })
            );
        };

        const timer = setInterval(poll, 10_000);

        return () => clearInterval(timer);
    }, [serverConfigs]);

    return (
        <>
            <Side.Container>
                <Side.Section>
                    <Side.Collapse pCallback={handleCollapse} pCollapseState={sIsCollapse}>
                        <span>{t('camera-server.blackbox.label')}</span>
                        <Button.Group>
                            <Button size="side" variant="ghost" icon={<MdRefresh size={16} />} isToolTip toolTipContent={t('camera-server.refresh.label')} onClick={handleRefresh} disabled={sIsLoading} />
                        </Button.Group>
                    </Side.Collapse>
                    {sIsLoading && (
                        <div style={{ width: '100%', height: '2px', overflow: 'hidden', backgroundColor: 'var(--color-bg-tertiary, var(--neo-bg-elevated, #2c2c2c))' }}>
                            <div
                                style={{
                                    width: '40%',
                                    height: '100%',
                                    backgroundColor: 'var(--color-primary, var(--neo-selected-hover-bg, rgb(0, 108, 210)))',
                                    animation: 'indeterminate-progress 1.2s ease-in-out infinite',
                                }}
                            />
                            <style>{`@keyframes indeterminate-progress { 0% { transform: translateX(-100%); } 100% { transform: translateX(350%); } }`}</style>
                        </div>
                    )}

                    {sIsCollapse && !sIsLoading && (
                        <Side.List>
                            {serverConfigs.length > 0 ? (
                                serverConfigs.map((config) => {
                                    const cameras = serverCameraMap[config.alias] || [];
                                    const healthMap = serverHealthMap[config.alias] || {};
                                    const isExpanded = serverCollapseMap[config.alias] ?? true;
                                    const hasError = serverErrorMap[config.alias] ?? false;
                                    const isLoaded = serverLoadedMap[config.alias] ?? false;

                                    const isActiveServer = activeServerAlias === config.alias;

                                    return (
                                        <Side.Box key={config.alias}>
                                            <Side.Item
                                                onClick={hasError ? undefined : () => handleServerClick(config)}
                                                style={{
                                                    ...(hasError ? { cursor: 'default' } : undefined),
                                                    ...(isActiveServer ? { boxShadow: 'inset 2px 0 0 0 var(--neo-selected-text, rgb(243, 243, 243))', backgroundColor: 'var(--neo-side-selected-bg, var(--neo-hover-bg, rgba(255, 255, 255, 0.08)))' } : undefined),
                                                }}
                                            >
                                                <Side.ItemContent>
                                                    {!hasError && isLoaded ? (
                                                        <Side.ItemArrow isOpen={isExpanded} />
                                                    ) : (
                                                        <div style={{ minWidth: '16px', maxWidth: '16px', flexShrink: 0, marginRight: '2px' }} />
                                                    )}
                                                    <Side.ItemIcon style={{ width: '16px' }}>
                                                        <VscServer size={14} />
                                                    </Side.ItemIcon>
                                                    <Side.ItemText>{config.alias || `${config.ip}:${config.port}`}</Side.ItemText>
                                                    <Button.Group>
                                                        {!hasError && (
                                                            <Button
                                                                size="side"
                                                                variant="ghost"
                                                                icon={<GoPlus size={16} />}
                                                                isToolTip
                                                                toolTipContent={t('camera-server.add-camera.label')}
                                                                aria-label={t('camera-server.add-camera.label')}
                                                                onClick={(e: React.MouseEvent) => handleAddCamera(e, config)}
                                                            />
                                                        )}
                                                        <div style={{ display: 'flex', alignItems: 'center', paddingRight: '11px', transform: 'scale(0.8)' }}>
                                                            <BadgeStatus status={hasError ? 'error' : 'success'} />
                                                        </div>
                                                    </Button.Group>
                                                </Side.ItemContent>
                                            </Side.Item>
                                            {!hasError &&
                                                isLoaded &&
                                                isExpanded &&
                                                cameras.map((cam, idx) => {
                                                    const status = healthMap[cam.id] ?? 'stopped';
                                                    return (
                                                        <Side.Box key={idx}>
                                                            <Side.Item
                                                                onClick={() => openInfo(cam, config)}
                                                                onContextMenu={(e: React.MouseEvent) => handleCameraContextMenu(e, cam, config)}
                                                                active={sActiveName === `${config.alias}::${cam.id}`}
                                                                style={{ paddingLeft: '52px', paddingRight: '8px' }}
                                                            >
                                                                <Side.ItemContent>
                                                                    <Side.ItemIcon style={{ width: '16px' }}>{icons('camera')}</Side.ItemIcon>
                                                                    <Side.ItemText>{cam.label || cam.id}</Side.ItemText>
                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', paddingRight: '8px' }}>
                                                                        <StatusIndicator
                                                                            variant={status === 'running' ? 'running' : 'neutral'}
                                                                            size="sm"
                                                                            style={{ marginLeft: 'auto' }}
                                                                        />
                                                                    </div>
                                                                </Side.ItemContent>
                                                            </Side.Item>
                                                        </Side.Box>
                                                    );
                                                })}
                                            {!hasError && isLoaded && isExpanded && (
                                                <Side.Box>
                                                    <Side.Item
                                                        onClick={(e: React.MouseEvent) => handleEvent(e, config)}
                                                        active={sActiveName === `${config.alias}::__events__`}
                                                        style={{ paddingLeft: '52px', paddingRight: '8px' }}
                                                    >
                                                        <Side.ItemContent style={cameras?.length > 0 ? { borderTop: 'solid 1px var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' } : {}}>
                                                            <Side.ItemIcon style={{ width: '16px' }}>{icons('event')}</Side.ItemIcon>
                                                            <Side.ItemText>{t('camera-server.events.label')}</Side.ItemText>
                                                            {(serverEventCountMap[config.alias] ?? 0) > 0 && (
                                                                <Badge variant="error" size="sm">
                                                                    {serverEventCountMap[config.alias]}
                                                                </Badge>
                                                            )}
                                                        </Side.ItemContent>
                                                    </Side.Item>
                                                </Side.Box>
                                            )}
                                        </Side.Box>
                                    );
                                })
                            ) : (
                                <span style={{ color: 'var(--color-text-secondary)', fontSize: '12px', padding: '8px' }}>
                                    {t(sIsLoading ? 'camera-server.loading.label' : 'camera-server.empty.label')}
                                </span>
                            )}
                        </Side.List>
                    )}
                </Side.Section>
            </Side.Container>
            <ContextMenu isOpen={cameraContextMenu.open} position={{ x: cameraContextMenu.x, y: cameraContextMenu.y }} onClose={closeCameraContextMenu}>
                <ContextMenu.Item onClick={handleEditCameraMenu}>
                    <VscEdit size={12} />
                    <span>{t('camera-server.edit-camera.label')}</span>
                </ContextMenu.Item>
                <ContextMenu.Item onClick={handleDeleteCameraMenu}>
                    <Delete />
                    <span>{t('camera-server.delete-camera.label')}</span>
                </ContextMenu.Item>
            </ContextMenu>
            {isDeleteCameraModalOpen && (
                <ConfirmModal
                    setIsOpen={setIsDeleteCameraModalOpen}
                    pContents={
                        <>
                            <TaggedText i18nKey="camera-server.confirm-delete.body" tag="1" value={deleteCameraTarget?.camera.label || deleteCameraTarget?.camera.id} element={<strong />} />
                            <br />
                            {t('camera-rules.irreversible.warning')}
                        </>
                    }
                    pCallback={handleConfirmDeleteCamera}
                />
            )}
        </>
    );
};
