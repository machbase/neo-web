import { act, render, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { appendScriptAlways, appendScriptOnce } from '@/assets/ts/ScriptRegister';
import { loadEcharts } from '@/plugin/echartsRuntime';
import { ShowVisualization } from './ShowVisualization';

jest.mock('@/plugin/echartsRuntime', () => ({ loadEcharts: jest.fn() }));
jest.mock('@/assets/ts/ScriptRegister', () => ({ appendScriptOnce: jest.fn(), appendScriptAlways: jest.fn() }));

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
});

const data = { geomapID: '$map', jsAssets: ['leaflet.js'], jsCodeAssets: ['map_opt.js', 'map.js'] };
function MapPanel() {
    const ref = useRef<HTMLDivElement>(null);
    return <div ref={ref}><ShowVisualization pPanelRef={ref} pPanelId="map" pPanelType="Geomap" pData={data} pLoopMode={false} /></div>;
}

it.each(['common', 'code', 'execution'])('stops after unmount while %s scripts are pending', async stage => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const common = jest.mocked(appendScriptOnce).mockImplementation(async () => { if (stage === 'common') await pending; });
    const execute = jest.mocked(appendScriptAlways).mockReturnValue(pending);
    global.fetch = jest.fn(async () => {
        if (stage === 'code') await pending;
        return { ok: true, text: async () => '' } as Response;
    });
    const { unmount } = render(<MapPanel />);
    await waitFor(() => expect(stage === 'common' ? common : stage === 'code' ? global.fetch : execute).toHaveBeenCalledTimes(1));
    unmount();
    const lookup = jest.fn();
    Object.defineProperty(window, '$map', { get: lookup, configurable: true });
    try {
        await act(async () => { finish(); });
        expect(common.mock.calls).toEqual([['leaflet.js']]);
        expect(global.fetch).toHaveBeenCalledTimes(stage === 'common' ? 0 : stage === 'code' ? 1 : 2);
        expect(execute).toHaveBeenCalledTimes(stage === 'execution' ? 1 : 0);
        expect(lookup).not.toHaveBeenCalled();
        expect(Object.getOwnPropertyDescriptor(window, '$map')?.get).toBe(lookup);
    } finally {
        delete (window as any).$map;
    }
});

it('does not load more assets if unmounted while the chart runtime is loading', async () => {
    let finish!: () => void;
    (loadEcharts as jest.Mock).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const { unmount } = render(<ShowVisualization pData={{ chartID: 'chart', jsAssets: ['theme.js'] }} pLoopMode={false} />);
    await waitFor(() => expect(finish).toBeDefined());
    unmount();
    await act(async () => finish());
    expect(appendScriptOnce).not.toHaveBeenCalled();
    expect(appendScriptAlways).not.toHaveBeenCalled();
});
