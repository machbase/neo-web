import { act, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import Panel from './Panel';

jest.mock('./chart/LineChart', () => ({ __esModule: true, default: () => <div>chart</div> }));
jest.mock('./PanelHeader', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/dashboard/panels/video/VideoPanel', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/dashboard/AutoRefreshControl', () => ({ __esModule: true, default: ({ pTitle, pValue, pOnChange }: any) => <button title={pTitle} onClick={() => pOnChange('5 seconds')}>{pValue}</button> }));

test('translates the refresh title without changing the saved interval', async () => {
    const change = jest.fn();
    const panel = { id: 'SQL-panel', type: 'Line', theme: 'dark', timeRange: { refresh: '3 seconds' } };
    render(<Panel pPanelInfo={panel} pOnChangePanelRefresh={change} />);
    try {
        expect(screen.getByTitle('Panel auto refresh: 3 seconds')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTitle('패널 자동 새로고침: 3초')).toBeInTheDocument();
        expect(panel.timeRange.refresh).toBe('3 seconds');
        expect(change).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
