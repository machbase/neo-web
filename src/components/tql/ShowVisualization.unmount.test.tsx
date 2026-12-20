import { act, render, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { loadChartAssets, loadEcharts } from '@/plugin/echartsRuntime';
import { ShowVisualization } from './ShowVisualization';

jest.mock('@/plugin/echartsRuntime', () => ({ loadChartAssets: jest.fn(), loadEcharts: jest.fn() }));

const data = { geomapID: '$map', jsAssets: ['leaflet.js'], jsCodeAssets: ['map_opt.js', 'map.js'] };
function MapPanel() {
    const ref = useRef<HTMLDivElement>(null);
    return <div ref={ref}><ShowVisualization pPanelRef={ref} pPanelId="map" pPanelType="Geomap" pData={data} pLoopMode={false} /></div>;
}

it.each(['common', 'code'])('stops after unmount while %s scripts are pending', async stage => {
    let finish!: () => void;
    const load = jest.mocked(loadChartAssets).mockReset();
    if (stage === 'code') load.mockResolvedValueOnce(undefined);
    load.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const { unmount } = render(<MapPanel />);
    await waitFor(() => expect(finish).toBeDefined());
    unmount();
    const lookup = jest.fn();
    Object.defineProperty(window, '$map', { get: lookup, configurable: true });
    try {
        await act(async () => { finish(); });
        expect(load).toHaveBeenCalledTimes(stage === 'common' ? 1 : 2);
        expect(lookup).not.toHaveBeenCalled();
    } finally {
        delete (window as any).$map;
    }
});

it('does not load more assets if unmounted while the chart runtime is loading', async () => {
    let finish!: () => void;
    (loadEcharts as jest.Mock).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    jest.mocked(loadChartAssets).mockReset();
    const { unmount } = render(<ShowVisualization pData={{ chartID: 'chart', jsAssets: ['theme.js'] }} pLoopMode={false} />);
    unmount();
    await act(async () => finish());
    expect(loadChartAssets).not.toHaveBeenCalled();
});
