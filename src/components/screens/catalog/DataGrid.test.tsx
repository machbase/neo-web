import { act, fireEvent, render, screen } from '@testing-library/react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { DataGrid } from './DataGrid';

jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));

const SCHEMA = [{ name: 'NAME', type: 'VARCHAR(80)' }];
let resize: () => void = () => undefined;
const original = global.ResizeObserver;
beforeEach(() => {
    global.ResizeObserver = class {
        constructor(aCallback: ResizeObserverCallback) {
            resize = () => aCallback([], this as unknown as ResizeObserver);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
    } as unknown as typeof ResizeObserver;
});
afterEach(() => {
    global.ResizeObserver = original;
});

it('keeps the head over the words when no row is left', () => {
    render(<DataGrid columns={['NAME']} types={['string']} rows={[]} schema={SCHEMA} empty="No rows match" />);
    expect(screen.getByRole('columnheader', { name: /NAME/ }).textContent).toBe('NAMEVARCHAR(80)');
    expect(screen.getByRole('status').textContent).toBe('No rows match');
});

it('fades the last row in sight only while there are more under it', () => {
    render(<DataGrid columns={['NAME']} types={['string']} rows={[['a'], ['b']]} schema={SCHEMA} empty="No rows match" />);
    const sGrid = screen.getByTestId('catalog-grid');
    expect(sGrid.className).not.toContain('gridMore');
    Object.defineProperties(sGrid, { scrollHeight: { value: 300, configurable: true }, clientHeight: { value: 100, configurable: true } });
    act(() => resize());
    expect(sGrid.className).toContain('gridMore');
    fireEvent.scroll(sGrid, { target: { scrollTop: 200 } });
    expect(sGrid.className).not.toContain('gridMore');
});

describe('the button that copies a cell', () => {
    const LONG = `  ${'long '.repeat(40)}`;
    const show = (isCopyable?: boolean) =>
        render(
            <VirtuosoMockContext.Provider value={{ viewportHeight: 280, itemHeight: 28 }}>
                <DataGrid columns={['NAME', 'V', 'J']} types={['string', 'double', 'string']} rows={[[LONG, 0, { a: [1] }], [null, 1.25, '']]} schema={SCHEMA} isCopyable={isCopyable} />
            </VirtuosoMockContext.Provider>,
        );

    it('copies the whole value, and stands in no empty cell', () => {
        show(true);
        const sCopied = jest.mocked(ClipboardCopy);
        screen.getAllByTestId('grid-copy').forEach((aButton) => fireEvent.click(aButton));
        expect(sCopied.mock.calls).toEqual([[LONG], ['0'], ['{"a":[1]}'], ['1.25']]);
    });

    it('is only in a grid that asks for it', () => {
        show();
        expect(screen.getByText('1.25')).toBeTruthy();
        expect(screen.queryByTestId('grid-copy')).toBeNull();
    });
});
