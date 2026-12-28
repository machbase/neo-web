// issue #1610 — a folded section kept its height, so the other one did not move up into it
import { fireEvent, render, screen } from '@testing-library/react';
import { SIDE_SECTION_FOLDED, Side } from './index';

const mockSplit = jest.fn();
jest.mock('../SplitPane', () => ({
    SplitPane: (aProps: any) => {
        mockSplit(aProps);
        return <button onClick={() => aProps.onChange([1, 2])}>drag</button>;
    },
    Pane: ({ children }: any) => <div>{children}</div>,
}));

const show = (aFirst: boolean, aSecond: boolean) => {
    const onSplitChange = jest.fn();
    render(
        <Side.Container splitSizes={[40, 60]} onSplitChange={onSplitChange}>
            <Side.Section folded={aFirst}>a</Side.Section>
            <Side.Section folded={aSecond}>b</Side.Section>
        </Side.Container>,
    );
    fireEvent.click(screen.getByText('drag'));
    return { sizes: mockSplit.mock.calls.at(-1)[0].sizes, onSplitChange };
};

test.each([
    [false, false, [40, 60], 1],
    [true, false, [SIDE_SECTION_FOLDED, 'auto'], 0],
    [false, true, ['auto', SIDE_SECTION_FOLDED], 0],
    [true, true, [SIDE_SECTION_FOLDED, 'auto'], 0],
])('folded %s, %s', (aFirst, aSecond, aSizes, aDrags) => {
    const { sizes, onSplitChange } = show(aFirst, aSecond);
    expect(sizes).toEqual(aSizes);
    // a folded section's height is not dragged, and the sizes from before are kept for when it opens
    expect(onSplitChange).toHaveBeenCalledTimes(aDrags);
});
