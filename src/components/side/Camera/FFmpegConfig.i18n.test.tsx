import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { FFmpegConfig, FFMPEG_DEFAULT_CONFIG } from './FFmpegConfig';

it('translates settings while retaining FFmpeg flags and configuration values', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const change = jest.fn();
        render(<FFmpegConfig value={{ ...FFMPEG_DEFAULT_CONFIG, outputDir: 'SQL/path' }} onChange={change} />);
        fireEvent.click(screen.getByText('FFmpeg 설정'));
        expect(screen.getByText('-rtsp_transport tcp')).toBeInTheDocument();
        expect(screen.getByLabelText('출력 디렉터리')).toHaveValue('SQL/path');
        fireEvent.change(screen.getByLabelText('버퍼 크기 (바이트)'), { target: { value: '123' } });
        expect(change).toHaveBeenCalledWith({ ...FFMPEG_DEFAULT_CONFIG, outputDir: 'SQL/path', bufferSize: 123 });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates the multicast option without changing the FFmpeg transport value', async () => {
    const change = jest.fn();
    const config = { ...FFMPEG_DEFAULT_CONFIG, rtspTransport: 'udp_multicast', outputDir: 'SQL/path' };
    render(<FFmpegConfig value={config} onChange={change} />);
    fireEvent.click(screen.getByText('FFmpeg configuration'));
    expect(screen.getByText('UDP Multicast')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('UDP 멀티캐스트')).toBeInTheDocument();
        expect(screen.getByText('-rtsp_transport udp_multicast')).toBeInTheDocument();
        expect(screen.getByLabelText('출력 디렉터리')).toHaveValue('SQL/path');
        expect(change).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('UDP 멀티캐스트'));
        fireEvent.click(screen.getByTestId('option-tcp'));
        expect(change).toHaveBeenCalledWith({ ...config, rtspTransport: 'tcp' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
