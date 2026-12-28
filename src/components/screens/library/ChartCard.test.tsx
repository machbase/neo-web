import { render, screen } from '@testing-library/react';
import { ChartCard, type SeriesValue } from './ChartCard';

const value = (aName: string): SeriesValue => ({ name: aName, color: 'red', text: `${aName}1` });
const values = () => screen.getByTestId('library-chart-values');
const show = (aValues?: SeriesValue[]) =>
    render(
        <ChartCard name="v3" label="CPU" note="%" values={aValues}>
            chart
        </ChartCard>,
    );

it('names a chart and tells its values, small when there are many', () => {
    const { unmount } = show([value('a'), value('b')]);
    expect(screen.getByRole('region', { name: 'CPU' })).toHaveTextContent('v3%a1ab1bchart');
    expect(values()).not.toHaveAttribute('data-size');
    unmount();
    show(['a', 'b', 'c', 'd'].map(value));
    expect(values()).toHaveAttribute('data-size', 'small');
});

it('leaves out the name of the only series, unless there is no value to tell', () => {
    const { unmount } = show([value('a')]);
    expect(values()).toHaveTextContent(/^a1$/);
    expect(screen.getByTitle('a')).toBeInTheDocument();
    unmount();
    show([{ name: 'x by y', color: 'red' }]);
    expect(values()).toHaveTextContent('x by y');
});

it('keeps the line of values on their way, and has none for a chart that tells its own', () => {
    const { unmount } = show([]);
    expect(values()).toBeEmptyDOMElement();
    unmount();
    show();
    expect(screen.queryByTestId('library-chart-values')).toBeNull();
});
