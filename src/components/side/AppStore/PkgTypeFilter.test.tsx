// issue #1587 — the package-type filter's trigger, menu and summary line.

import { fireEvent, render, screen } from '@testing-library/react';
import { PkgTypeFilter, PkgTypeFilterSummary } from './PkgTypeFilter';
import { typeOptions, type PkgTypeKey } from './pkgTypes';
import type { APP_INFO } from '@/api/repository/appStore';

const card = (name: string, neoTypes?: ('app' | 'library')[]) => ({ name, latest_version: '1.0.0', published_at: '', github: { description: '' }, neoTypes }) as APP_INFO;
const LIST = [card('a', ['app']), card('b', ['app', 'library']), card('c')];

const renderFilter = (selected: PkgTypeKey[]) => {
    const onChange = jest.fn();
    const onToggle = jest.fn();
    render(<PkgTypeFilter pOptions={typeOptions(LIST, selected)} pSelected={selected} onChange={onChange} onToggle={onToggle} />);
    return { onChange, onToggle };
};

test('off: a quiet funnel; the menu lists each type with what it would show', () => {
    const { onToggle, onChange } = renderFilter([]);
    const trigger = screen.getByTestId('packages-type-filter');
    expect(trigger).not.toHaveClass('is-active');
    expect(trigger).toHaveAccessibleName('Filter package types');

    fireEvent.click(trigger);
    const rows = [...screen.getByTestId('packages-type-menu').querySelectorAll('.pkg-type-menu-row')].map((r) => r.textContent);
    expect(rows).toEqual(['App2', 'Library1', 'Unspecified1']);

    fireEvent.click(screen.getByTestId('packages-type-library'));
    expect(onToggle).toHaveBeenCalledWith('library');
    // checking does not close the menu
    expect(screen.getByTestId('packages-type-menu')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(onChange).toHaveBeenCalledWith(['app', 'library', 'unspecified']);
    expect(screen.getByRole('button', { name: 'None' })).toBeDisabled();
});

test('on: the trigger is filled and counts the checked types; None and Reset clear', () => {
    const { onChange } = renderFilter(['library']);
    const trigger = screen.getByTestId('packages-type-filter');
    expect(trigger).toHaveClass('is-active');
    expect(trigger.textContent).toBe('1');

    fireEvent.click(trigger);
    expect(screen.getByTestId('packages-type-library')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onChange).toHaveBeenCalledWith([]);
});

test('the summary line says why the list is short, and clears', () => {
    const onClear = jest.fn();
    const { rerender } = render(<PkgTypeFilterSummary pSelected={[]} pShown={3} pTotal={3} onClear={onClear} />);
    expect(screen.queryByTestId('packages-type-summary')).not.toBeInTheDocument();

    rerender(<PkgTypeFilterSummary pSelected={['app', 'unspecified']} pShown={3} pTotal={21} onClear={onClear} />);
    expect(screen.getByTestId('packages-type-summary').textContent).toBe('App, Unspecified · 3 of 21 shownClear');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalled();
});
