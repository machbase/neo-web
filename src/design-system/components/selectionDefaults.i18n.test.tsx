
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { Dropdown } from './Dropdown';
import { Combobox } from './Combobox';
import { HierarchicalCombobox } from './HierarchicalCombobox';
import { QuickTimeRange } from './QuickTimeRange';

it('translates default prompts while keeping custom text and selected values', async () => {
    const select = jest.fn();
    const preset = { key: 1, name: 'Last 5 minutes', value: ['now-5m', 'now'] };
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<>
            <Dropdown.Root options={[]}><Dropdown.Trigger /></Dropdown.Root>
            <Combobox.Root options={[]}><Combobox.Input /></Combobox.Root>
            <HierarchicalCombobox.Root><HierarchicalCombobox.Input /></HierarchicalCombobox.Root>
            <HierarchicalCombobox.Root placeholder="SQL custom"><HierarchicalCombobox.Input /></HierarchicalCombobox.Root>
            <QuickTimeRange options={[[preset]]} onSelect={select} />
        </>);
        expect(screen.getByRole('button', { name: '옵션을 선택하세요' })).toBeInTheDocument();
        expect(screen.getAllByPlaceholderText('옵션을 선택하세요')).toHaveLength(2);
        expect(screen.getByPlaceholderText('SQL custom')).toBeInTheDocument();
        expect(screen.getByText('빠른 범위 선택')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('preset-now-5m:now'));
        expect(select).toHaveBeenCalledWith(preset);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps custom preset names even when they match a built-in preset', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const custom = { key: 'custom', name: 'Last 5 minutes', value: ['CUSTOM_SQL', 'last'] };
        const select = jest.fn();
        render(<QuickTimeRange translatePresets options={[[custom]]} onSelect={select} />);
        fireEvent.click(screen.getByRole('button', { name: 'Last 5 minutes' }));
        expect(select).toHaveBeenCalledWith(custom);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates explicitly marked built-in presets and preserves their values', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const preset = { presetKey: { id: 3, variant: 'label' } as const, key: 1, name: 'Last 5 minutes', value: ['now-5m', 'now'] };
        const select = jest.fn();
        render(<QuickTimeRange translatePresets options={[[preset]]} onSelect={select} />);
        fireEvent.click(screen.getByRole('button', { name: '최근 5분' }));
        expect(select).toHaveBeenCalledWith(preset);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
