import { useTranslation } from 'react-i18next';
import { Page, Dropdown } from '@/design-system/components';
import { SourceInfoType } from './VideoBlock';

interface VideoBlockSourceProps {
    sourceInfo: SourceInfoType;
    cameraList: { label: string; value: string }[];
    tableList: { label: string; value: string }[];
    isLoadingCameras: boolean;
    onChangeVideoInfo: <K extends keyof SourceInfoType>(key: K, value: SourceInfoType[K]) => void;
    onCameraChange: (compositeValue: string) => void;
    selectedCompositeValue: string;
}

export const VideoBlockSource = ({ sourceInfo, cameraList, isLoadingCameras, onChangeVideoInfo, onCameraChange, selectedCompositeValue }: VideoBlockSourceProps) => {
    const { t } = useTranslation();
    return (
        <Page.ContentBlock pHoverNone style={{ padding: '0' }}>
            <Page.DpRow style={{ gap: '8px', alignItems: 'center' }}>
                <Dropdown.Root
                    label={t('video-options.camera.label')}
                    options={cameraList}
                    value={selectedCompositeValue}
                    onChange={(val) => onCameraChange(val)}
                    placeholder={t(isLoadingCameras ? 'video-options.loading.label' : 'video-options.select-camera.label')}
                    disabled={isLoadingCameras}
                    style={{ width: '200px' }}
                >
                    <Dropdown.Trigger data-testid="camera" />
                    <Dropdown.Menu data-testid="dashboard-panel-editor-dropdown-menu">
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
            </Page.DpRow>
            <Page.Space />
            <Page.DpRow style={{ gap: '8px', alignItems: 'center' }}>
                <Page.Switch pState={sourceInfo.liveModeOnStart} pCallback={() => onChangeVideoInfo('liveModeOnStart', !sourceInfo.liveModeOnStart)} data-testid="live-on-start" />
                <Page.ContentDesc>{t('video-options.live.label')}</Page.ContentDesc>
            </Page.DpRow>
            <Page.Space />
            <Page.DpRow style={{ gap: '8px', alignItems: 'center' }}>
                <Page.Switch pState={sourceInfo.enableSync} pCallback={() => onChangeVideoInfo('enableSync', !sourceInfo.enableSync)} data-testid="enable-sync" />
                <Page.ContentDesc>{t('video-options.sync.label')}</Page.ContentDesc>
            </Page.DpRow>
        </Page.ContentBlock>
    );
};
