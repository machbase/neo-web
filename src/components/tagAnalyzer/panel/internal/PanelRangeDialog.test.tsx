import { fireEvent, render, screen } from '@testing-library/react';
import { PanelRangeDialog, usePanelRangeDialog } from './PanelRangeDialog';

const start = 1796342400001.015625;
const end = 1796342400001.15625;
const main = { start, end };
const nav = { start: start - 1000, end: end + 1000 };
const formatted = { start: '1796342400001.015625ms', end: '1796342400001.15625ms' };

test.each([
    { target: 'main', configured: formatted, expected: formatted, concrete: main },
    { target: 'main', configured: undefined, expected: { start: `${start}ms`, end: `${end}ms` }, concrete: main },
    { target: 'navigator', configured: undefined, expected: { start: `${nav.start}ms`, end: `${nav.end}ms` }, concrete: nav },
])('applies the exact $target boundaries shown by the chart with saved input $configured', ({ target, configured, expected, concrete }) => {
    const applyMain = jest.fn();
    const applyNav = jest.fn();
    function Panel() {
        const range = { mainRange: main, navigatorRange: nav };
        const editor = usePanelRangeDialog({
            rangeState: { range, fullRange: nav, navigatorRangeInput: { start: '', end: '' } },
            renderRange: range, mainRangeInput: configured, isNumericXAxis: false,
            onMainRangeChange: applyMain, onNavigatorRangeChange: applyNav,
        });
        return <><button onClick={target === 'main' ? editor.openMain : editor.openNavigator}>Open</button><PanelRangeDialog {...editor} /></>;
    }
    render(<Panel />);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByTestId('tag-analyzer-range-from-input')).toHaveValue(expected.start);
    expect(screen.getByTestId('tag-analyzer-range-to-input')).toHaveValue(expected.end);
    fireEvent.click(screen.getByTestId('tag-analyzer-range-apply-button'));
    expect(screen.queryByTestId('tag-analyzer-range-dialog')).toBeNull();
    if (target === 'main') expect(applyMain).toHaveBeenCalledWith(concrete);
    else expect(applyNav).toHaveBeenCalledWith(concrete, expected);
});
