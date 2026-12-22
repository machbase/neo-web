import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { TextOptions } from './TextOptions';
import { XAxisOptions } from './XAxisOptions';
import { YAxisOptions } from './YAxisOptions';
import { BarOptions } from './BarOptions';
import { LineOptions } from './LineOptions';
import { PieOptions } from './PieOptions';
import { LiquidfillOptions } from './LiquidfillOptions';
import { findUnitById } from '@/utils/Chart/AxisConstants';
import { ChartCommonOptions } from './ChartCommonOptions';
import { GeomapOptions } from './GeomapOptions';

it.each([
    [BarOptions, '누적 모드', 'isStack'],
    [LineOptions, '영역 채우기', 'areaStyle'],
    [PieOptions, '나이팅게일 모드', 'roseType'],
    [LiquidfillOptions, '물결 애니메이션', 'waveAnimation'],
])('translates an option and preserves its stored field', async (Component, label, field) => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const save = jest.fn();
        const Wrapper = () => {
            const [option, setOption] = useState({ chartOptions: { original: 'SQL', [field]: false } });
            return <Component pPanelOption={option} pSetPanelOption={(updater: (old: typeof option) => typeof option) => setOption((old) => { const next = updater(old); save(next); return next; })} />;
        };
        render(<Wrapper />);
        fireEvent.click(screen.getByLabelText(label as string));
        expect(save).toHaveBeenCalledWith({ chartOptions: { original: 'SQL', [field as string]: true } });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates scatter controls while preserving symbol size and other settings', async () => {
    const { ScatterOptions } = await import('./ScatterOptions');
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const save = jest.fn();
        render(<ScatterOptions pPanelOption={{ chartOptions: { symbol: 'circle', symbolSize: '4', original: 'TQL' } }} pSetPanelOption={(update: (v: unknown) => unknown) => save(update({ chartOptions: { symbol: 'circle', symbolSize: '4', original: 'TQL' } }))} />);
        expect(screen.getByText('기호')).toBeInTheDocument();
        expect(screen.getByTestId('type')).toHaveTextContent('원');
        fireEvent.change(screen.getByLabelText('크기'), { target: { value: '9' } });
        expect(save).toHaveBeenCalledWith({ chartOptions: { symbol: 'circle', symbolSize: '9', original: 'TQL' } });
        fireEvent.click(screen.getByTestId('type'));
        fireEvent.click(screen.getByTestId('option-triangle'));
        expect(save).toHaveBeenCalledWith({ chartOptions: { symbol: 'triangle', symbolSize: '4', original: 'TQL' } });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates unit choices without changing the saved unit definition', async () => {
    const unit = findUnitById('celsius');
    const setOption = jest.fn();
    render(<LiquidfillOptions pPanelOption={{ chartOptions: { unit, original: 'SQL' } }} pSetPanelOption={setOption} />);
    expect(screen.getByDisplayValue('Celsius (°C)')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByDisplayValue('섭씨 (°C)')).toBeInTheDocument();
        fireEvent.focus(screen.getByDisplayValue('섭씨 (°C)'));
        expect(screen.getByText('온도')).toBeInTheDocument();
        expect(setOption).not.toHaveBeenCalled();
        expect(unit?.label).toBe('Celsius (°C)');
        fireEvent.click(screen.getByText('화씨 (°F)'));
        expect(setOption).toHaveBeenCalledTimes(1);
        const saved = setOption.mock.calls[0][0]({ chartOptions: { unit, original: 'SQL' } });
        expect(saved.chartOptions).toEqual({ unit: findUnitById('fahrenheit'), original: 'SQL' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates legend choices without changing their stored values', async () => {
    const option = { type: 'Line', title: 'SQL title', theme: 'dark', commonOptions: { isLegend: true, legendTop: 'top', legendLeft: 'left', legendOrient: 'horizontal', isTooltip: true, tooltipTrigger: 'axis' } };
    const setOption = jest.fn();
    render(<ChartCommonOptions pPanelOption={option} pSetPanelOption={setOption} />);
    fireEvent.click(screen.getByTestId('legend-section').querySelector('[data-testid="toggle"]')!);
    expect(screen.getByTestId('alignment-type')).toHaveTextContent('horizontal');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('alignment-type')).toHaveTextContent('가로');
        expect(screen.getByTestId('title')).toHaveValue('SQL title');
        expect(setOption).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('alignment-type'));
        fireEvent.click(screen.getByTestId('option-vertical'));
        const saved = setOption.mock.calls[0][0](option);
        expect(saved.commonOptions.legendOrient).toBe('vertical');
        expect(saved.title).toBe('SQL title');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates map interval choices while keeping the saved value', async () => {
    const option = { blockList: [], chartOptions: { intervalType: 'sec', intervalValue: 4 } };
    const setOption = jest.fn();
    render(<GeomapOptions pPanelOption={option} pSetPanelOption={setOption} />);
    fireEvent.click(screen.getByTestId('interval-section').querySelector('[data-testid="toggle"]')!);
    expect(screen.getByTestId('type')).toHaveTextContent('sec');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('type')).toHaveTextContent('초');
        expect(setOption).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('type'));
        fireEvent.click(screen.getByTestId('option-min'));
        expect(setOption.mock.calls[0][0](option).chartOptions).toEqual({ intervalType: 'min', intervalValue: 4 });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([['circleMarker', '픽셀'], ['circle', '미터'], ['marker', '']])('translates the map marker label for %s without changing the saved shape', async (shape, unit) => {
    const option = { blockList: [{ values: [] }], chartOptions: { marker: [{ shape, radius: 30 }], coorLat: [], coorLon: [] } };
    const setOption = jest.fn();
    render(<GeomapOptions pPanelOption={option} pSetPanelOption={setOption} />);
    fireEvent.click(screen.getByTestId('map-option-section').querySelector('[data-testid="toggle"]')!);
    fireEvent.click(screen.getByTestId('series-section').querySelector('[data-testid="toggle"]')!);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(unit ? `마커 모양 (${unit})` : '마커 모양')).toBeInTheDocument();
        expect(option.chartOptions.marker[0].shape).toBe(shape);
        expect(setOption).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([
    [TextOptions, 'text-option-section'],
    [XAxisOptions, 'xaxis-section'],
    [YAxisOptions, 'yaxis-section'],
] as const)('updates a selected custom series in %p without changing its index', async (Options, section) => {
    const save = jest.fn();
    const option = {
        type: Options === TextOptions ? 'Text' : 'Adv scatter',
        theme: 'dark',
        axisInterval: { IntervalType: '', IntervalValue: 1 },
        xAxisOptions: [{ useBlockList: [0] }],
        yAxisOptions: [{ position: 'left' }, { position: 'right', useBlockList: [1] }],
        chartOptions: { textSeries: [1], color: [[0, '#ffffff']] },
        blockList: ['a', 'b'].map((id) => ({ id, color: '#ffffff', customFullTyping: { use: true, text: 'SELECT custom' } })),
    };
    const before = structuredClone(option);
    render(<Options pPanelOption={option} pSetPanelOption={save} />);
    save.mockClear();
    fireEvent.click(screen.getByTestId(section).querySelector('[data-testid="toggle"]')!);
    try {
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(screen.getByText(language === 'ko' ? '직접 입력' : 'custom')).toBeInTheDocument();
        }
        expect(option).toEqual(before);
        expect(save).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
