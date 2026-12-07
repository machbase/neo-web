import { fireEvent, render, screen } from '@testing-library/react';
import { TimeGroupEditor } from './TimeGroupEditor';

test('add, rename, reassign, unassign and delete groups using the board editor', () => {
    const apply = jest.fn();
    const groups = [{ id: 'old', name: 'Old', panelIds: ['chart'] }];
    render(<TimeGroupEditor groups={groups} panels={[{ id: 'chart', title: 'Line' }, { id: 'ext', title: 'Note' }]} onClose={() => {}} onApply={apply} />);
    fireEvent.click(screen.getByText('Add time group'));
    fireEvent.change(screen.getAllByLabelText('Group name')[1], { target: { value: 'Shift B' } });
    const id = (screen.getAllByRole('option', { name: 'Shift B' })[0] as HTMLOptionElement).value;
    const [line, note] = screen.getAllByRole('combobox');
    fireEvent.change(line, { target: { value: id } });
    fireEvent.change(note, { target: { value: id } });
    fireEvent.change(line, { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Delete Old'));
    fireEvent.click(screen.getByText('Apply'));
    expect(apply).toHaveBeenCalledWith([{ id, name: 'Shift B', panelIds: ['ext'] }]);
    expect(groups).toEqual([{ id: 'old', name: 'Old', panelIds: ['chart'] }]);
});

test('opening and applying an unchanged legacy board does not add a syncGroups key', () => {
    const apply = jest.fn();
    const close = jest.fn();
    render(<TimeGroupEditor panels={[]} onApply={apply} onClose={close} />);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(apply).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
});
