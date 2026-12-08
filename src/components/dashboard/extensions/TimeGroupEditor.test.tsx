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

test('validates a draft color, trims it on apply and supports removing a saved color', () => {
    const group = { id: 'g', name: 'Line', panelIds: ['p'] };
    const apply = jest.fn();
    const editor = (color?: string) => <TimeGroupEditor groups={[{ ...group, color }]} panels={[]} onClose={() => {}} onApply={apply} />;
    const view = render(editor());
    const input = screen.getByLabelText('Cursor color for Line');
    expect(input).toHaveAttribute('placeholder', '#f59e0b');
    fireEvent.change(input, { target: { value: 'not-a-color' } });
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    fireEvent.change(input, { target: { value: ' #112233 ' } });
    fireEvent.click(screen.getByText('Apply'));
    expect(apply).toHaveBeenLastCalledWith([{ ...group, color: '#112233' }]);
    view.unmount();
    render(editor('#112233'));
    fireEvent.change(screen.getByLabelText('Cursor color for Line'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Apply'));
    expect(apply).toHaveBeenLastCalledWith([group]);
});

test('opening and applying an unchanged legacy board does not add a syncGroups key', () => {
    const apply = jest.fn();
    const close = jest.fn();
    render(<TimeGroupEditor panels={[]} onApply={apply} onClose={close} />);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(apply).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
});
