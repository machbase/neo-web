import { act, fireEvent, render, screen } from '@testing-library/react';
import { DataGrid } from './DataGrid';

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
