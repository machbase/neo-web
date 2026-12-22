import { useTranslation } from 'react-i18next';
import { Badge, Dropdown, Input, Page, TextHighlight } from '@/design-system/components';

// RTSP Transport options
const RTSP_TRANSPORT_OPTIONS = [
    'tcp', 'udp', 'udp_multicast', 'http',
];

// RTSP Flags options
const RTSP_FLAGS_OPTIONS = [
    'prefer_tcp', 'filter_src', 'listen', 'latm', 'rfc2190', 'skip_rtcp',
];

// Log level options
// const LOG_LEVEL_OPTIONS = [
//     { label: 'Quiet', value: 'quiet' },
//     { label: 'Panic', value: 'panic' },
//     { label: 'Fatal', value: 'fatal' },
//     { label: 'Error', value: 'error' },
//     { label: 'Warning', value: 'warning' },
//     { label: 'Info', value: 'info' },
//     { label: 'Verbose', value: 'verbose' },
//     { label: 'Debug', value: 'debug' },
//     { label: 'Trace', value: 'trace' },
// ];

// Video codec options
// const VIDEO_CODEC_OPTIONS = [
//     { label: 'H.264 (libx264)', value: 'libx264' },
//     { label: 'H.265 (libx265)', value: 'libx265' },
//     { label: 'VP8 (libvpx)', value: 'libvpx' },
//     { label: 'VP9 (libvpx-vp9)', value: 'libvpx-vp9' },
//     { label: 'AV1 (libaom-av1)', value: 'libaom-av1' },
//     { label: 'Copy (no re-encoding)', value: 'copy' },
// ];

// Hardware acceleration options
// const HW_ACCEL_OPTIONS = [
//     { label: 'None (Software)', value: 'none' },
//     { label: 'NVIDIA NVENC', value: 'nvenc' },
//     { label: 'Intel QSV', value: 'qsv' },
//     { label: 'AMD AMF', value: 'amf' },
//     { label: 'VAAPI (Linux)', value: 'vaapi' },
//     { label: 'VideoToolbox (macOS)', value: 'videotoolbox' },
// ];

// Default values
export const FFMPEG_DEFAULT_CONFIG: FFmpegConfigType = {
    // Input & Network settings (RTSP/Network)
    rtspTransport: 'tcp',
    rtspFlags: 'prefer_tcp',
    bufferSize: 10485760,
    maxDelay: 5000000,
    probesize: 10000000,
    analyzeduration: 10000000,
    useWallclockAsTimestamps: '1',
    // Encoding settings
    videoCodec: 'copy',
    format: 'dash',
    // Output & DASH settings (Output/Muxer)
    segDuration: 5,
    useTemplate: false,
    useTimeline: false,
    // logLevel: 'error',
    // hwAccel: 'none',
    // Path settings
    ffmpegCommand: '',
    outputDir: '',
    archiveDir: '',
};

export interface FFmpegConfigType {
    // Input & Network settings
    rtspTransport: string;
    rtspFlags: string;
    bufferSize: number;
    maxDelay: number;
    probesize: number;
    analyzeduration: number;
    useWallclockAsTimestamps: string; // hidden
    // Encoding settings
    videoCodec: string; // hidden
    format: string; // hidden
    // Output & DASH settings
    segDuration: number;
    useTemplate: boolean;
    useTimeline: boolean;
    // logLevel: string;
    // hwAccel: string;
    // Path settings
    ffmpegCommand: string;
    outputDir: string;
    archiveDir: string;
}

export interface FFmpegConfigProps {
    value?: FFmpegConfigType;
    onChange?: (config: FFmpegConfigType) => void;
    readOnly?: boolean;
}

export const FFmpegConfig = ({ value = FFMPEG_DEFAULT_CONFIG, onChange, readOnly = false }: FFmpegConfigProps) => {
    const { t } = useTranslation();
    const handleChange = (key: keyof FFmpegConfigType, newValue: string | number | boolean) => {
        if (onChange) {
            onChange({ ...value, [key]: newValue });
        }
    };
    // Apply default values using default API. (future)
    return (
        <Page.ContentBlock pHoverNone style={{ margin: 0 }}>
            <Page.Collapse
                pTrigger={
                    <Page.DpRow style={{ textWrap: 'nowrap', gap: '20px', width: '100%' }}>
                        <Page.ContentTitle>{t('ffmpeg-config.header.title')}</Page.ContentTitle>
                        <Page.Divi direction="horizontal" />
                    </Page.DpRow>
                }
                // pTrigger={<Page.ContentTitle>{t('ffmpeg-config.header.title')}</Page.ContentTitle>}
            >
                <Page.Space />
                <Page.ContentBlock pHoverNone style={{ border: 'solid 0.5px var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', borderRadius: 'calc(4px * var(--neo-radius-scale, 1))', flexDirection: 'column' }}>
                    <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                        {/* Input & Network Settings */}
                        <Page.ContentDesc>
                            <TextHighlight variant="primary">{t('ffmpeg-config.input.label')}</TextHighlight>
                        </Page.ContentDesc>
                        <Page.Space />
                        <Page.DpRow style={{ gap: '20px' }}>
                            <Dropdown.Root
                                label={t('ffmpeg-config.transport.label')}
                                fullWidth
                                options={RTSP_TRANSPORT_OPTIONS.map((option) => ({ value: option, label: t(`ffmpeg-config.transport-${option}.label`) }))}
                                placeholder={t('ffmpeg-config.select-transport.label')}
                                value={value.rtspTransport}
                                onChange={(val) => handleChange('rtspTransport', val)}
                                disabled={readOnly}
                            >
                                <Dropdown.Trigger />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <Dropdown.Root
                                label={t('ffmpeg-config.flags.label')}
                                fullWidth
                                options={RTSP_FLAGS_OPTIONS.map((option) => ({ value: option, label: t(`ffmpeg-config.${option}.label`) }))}
                                placeholder={t('ffmpeg-config.select-flags.label')}
                                value={value.rtspFlags}
                                onChange={(val) => handleChange('rtspFlags', val)}
                                disabled={readOnly}
                            >
                                <Dropdown.Trigger />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        </Page.DpRow>
                        <Page.Space />
                        <Page.DpRow style={{ gap: '20px' }}>
                            <Input
                                label={t('ffmpeg-config.buffer.label')}
                                type="number"
                                fullWidth
                                value={value.bufferSize.toString()}
                                onChange={(e) => handleChange('bufferSize', parseInt(e.target.value) || 0)}
                                disabled={readOnly}
                            />
                            <Input
                                label={t('ffmpeg-config.delay.label')}
                                type="number"
                                fullWidth
                                value={value.maxDelay.toString()}
                                onChange={(e) => handleChange('maxDelay', parseInt(e.target.value) || 0)}
                                disabled={readOnly}
                            />
                        </Page.DpRow>
                        <Page.Space />
                        <Page.DpRow style={{ gap: '20px' }}>
                            <Input
                                label={t('ffmpeg-config.probe.label')}
                                type="number"
                                fullWidth
                                value={value.probesize.toString()}
                                onChange={(e) => handleChange('probesize', parseInt(e.target.value) || 0)}
                                disabled={readOnly}
                            />
                            <Input
                                label={t('ffmpeg-config.analyze.label')}
                                type="number"
                                fullWidth
                                value={value.analyzeduration.toString()}
                                onChange={(e) => handleChange('analyzeduration', parseInt(e.target.value) || 0)}
                                disabled={readOnly}
                            />
                        </Page.DpRow>

                        <Page.Space pHeight="20px" />
                        <Page.Divi spacing="0" />
                        <Page.Space pHeight="20px" />

                        {/* Output & DASH Settings */}
                        <Page.ContentDesc>
                            <TextHighlight variant="primary">{t('ffmpeg-config.output.label')}</TextHighlight>
                        </Page.ContentDesc>
                        <Page.Space />
                        <Page.DpRow style={{ gap: '20px' }}>
                            <Input
                                label={t('ffmpeg-config.duration.label')}
                                type="number"
                                fullWidth
                                value={value.segDuration.toString()}
                                onChange={(e) => handleChange('segDuration', parseFloat(e.target.value) || 0)}
                                disabled={readOnly}
                            />
                            <Dropdown.Root
                                label={t('ffmpeg-config.template.label')}
                                fullWidth
                                options={[
                                    { label: t('ffmpeg-config.enable.label'), value: 'true' },
                                    { label: t('ffmpeg-config.disable.label'), value: 'false' },
                                ]}
                                placeholder={t('ffmpeg-config.select.label')}
                                value={value.useTemplate.toString()}
                                onChange={(val) => handleChange('useTemplate', val === 'true')}
                                disabled={readOnly}
                            >
                                <Dropdown.Trigger />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                            <Dropdown.Root
                                label={t('ffmpeg-config.timeline.label')}
                                fullWidth
                                options={[
                                    { label: t('ffmpeg-config.enable.label'), value: 'true' },
                                    { label: t('ffmpeg-config.disable.label'), value: 'false' },
                                ]}
                                placeholder={t('ffmpeg-config.select.label')}
                                value={value.useTimeline.toString()}
                                onChange={(val) => handleChange('useTimeline', val === 'true')}
                                disabled={readOnly}
                            >
                                <Dropdown.Trigger />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        </Page.DpRow>

                        <Page.Space pHeight="20px" />
                        <Page.Divi spacing="0" />
                        <Page.Space pHeight="20px" />

                        {/* Generated FFmpeg params preview */}
                        <Page.ContentDesc>
                            <TextHighlight variant="primary">{t('ffmpeg-config.generated.label')}</TextHighlight>
                        </Page.ContentDesc>
                        <Page.Space />
                        <Page.DpRow style={{ border: 'solid 0.5px var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', borderRadius: 'calc(4px * var(--neo-radius-scale, 1))', flexDirection: 'row', margin: 0, flexWrap: 'wrap' }}>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-rtsp_transport {value.rtspTransport}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-rtsp_flags {value.rtspFlags}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-buffer_size {value.bufferSize}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-max_delay {value.maxDelay}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-probesize {value.probesize}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-analyzeduration {value.analyzeduration}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-seg_duration {value.segDuration}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-use_template {value.useTemplate ? 1 : 0}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                            <Page.DpRow style={{ padding: '4px 8px', margin: 0 }}>
                                <Badge variant="primary" size="lg">
                                    <TextHighlight variant="neutral">-use_timeline {value.useTimeline ? 1 : 0}</TextHighlight>
                                </Badge>
                            </Page.DpRow>
                        </Page.DpRow>

                        <Page.Space pHeight="20px" />
                        <Page.Divi spacing="0" />
                        <Page.Space pHeight="20px" />

                        {/* PATH */}
                        <Page.ContentDesc>
                            <TextHighlight variant="primary">{t('ffmpeg-config.path.label')}</TextHighlight>
                        </Page.ContentDesc>
                        <Page.Space />
                        <Input
                            label={t('ffmpeg-config.command.label')}
                            placeholder={t('ffmpeg-config.server-default.label')}
                            fullWidth
                            value={value.ffmpegCommand}
                            onChange={(e) => handleChange('ffmpegCommand', e.target.value)}
                            disabled={readOnly}
                        />
                        <Page.Space />
                        <Page.DpRow style={{ gap: '20px' }}>
                            <Input
                                label={t('ffmpeg-config.output-dir.label')}
                                placeholder={t('ffmpeg-config.output-placeholder.placeholder')}
                                fullWidth
                                value={value.outputDir}
                                onChange={(e) => handleChange('outputDir', e.target.value)}
                                disabled={readOnly}
                            />
                            <Input
                                label={t('ffmpeg-config.archive-dir.label')}
                                placeholder={t('ffmpeg-config.archive-placeholder.placeholder')}
                                fullWidth
                                value={value.archiveDir}
                                onChange={(e) => handleChange('archiveDir', e.target.value)}
                                disabled={readOnly}
                            />
                        </Page.DpRow>
                    </Page.ContentBlock>
                </Page.ContentBlock>
            </Page.Collapse>
        </Page.ContentBlock>
    );
};
