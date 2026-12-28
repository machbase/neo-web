import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import { SearchPick, type SearchPickProps } from './SearchPick';

const options = [
    { value: 'archive', label: 'Archive', disabled: true },
    { value: 'codes', label: 'CODES (LOOKUP)' },
    { value: 'private', label: 'Read only', description: 'Data.SYS', disabled: true },
    { value: 'meter', label: 'METER (TAG)', description: 'Data.OWNER', testId: 'meter' },
    { value: 'other', label: 'METER (TAG)', description: 'Other.SYS', testId: 'other' },
    { value: 'locked', label: 'Locked', disabled: true },
] as const;

const setup = (aProps: Partial<SearchPickProps> = {}) => {
    const onChange = jest.fn();
    const props = { options, value: 'meter', onChange, 'aria-label': 'Table', 'data-testid': 'pick', ...aProps };
    const view = render(<SearchPick {...props} />);
    const trigger = screen.getByTestId('pick');
    return { trigger, onChange, update: (aNext: Partial<SearchPickProps>) => view.rerender(<SearchPick {...props} {...aNext} />) };
};

const search = () => screen.getByTestId('pick-search');
const type = (aText: string) => fireEvent.change(search(), { target: { value: aText } });
const key = (aKey: string) => fireEvent.keyDown(search(), { key: aKey });

afterEach(() => jest.restoreAllMocks());

it('keeps showing the selected name when the list opens and while the search hides the selection', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const zones = [{ value: 'Asia/Seoul', label: 'Asia/Seoul' }, { value: 'UTC', label: 'UTC' }];
        const { trigger, onChange } = setup({ options: zones, value: 'Asia/Seoul', 'aria-label': '시간대' });
        expect(trigger).toBe(screen.getByRole('button', { name: '시간대' }));
        expect(trigger).toHaveTextContent('Asia/Seoul');
        expect(trigger).toHaveAttribute('title', 'Asia/Seoul');
        expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(trigger);
        expect(trigger).toHaveTextContent('Asia/Seoul');
        expect(trigger).not.toHaveTextContent('옵션을 선택하세요');
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        expect(search()).toHaveFocus();
        expect(search()).toHaveAccessibleName('검색...');
        expect(search()).toHaveValue('');
        type('utc');
        expect(screen.getByRole('option')).toHaveTextContent('UTC');
        expect(trigger).toHaveTextContent('Asia/Seoul');
        expect(onChange).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('filters by label and description, distinguishes equal names, and checks only the chosen row on its right', () => {
    const { trigger, onChange, update } = setup({ searchPlaceholder: 'Find table' });
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox', { name: 'Table' });
    expect(list.parentElement?.parentElement).toBe(document.body);
    expect(search()).toHaveAttribute('placeholder', 'Find table');
    expect(search()).toHaveAccessibleName('Find table');
    expect(search()).toHaveAttribute('aria-controls', list.id);
    expect(screen.getByTestId('meter')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('meter').lastElementChild?.tagName).toBe('svg');
    expect(screen.getByTestId('other').querySelector('svg')).toBeNull();
    type('eTeR');
    expect(within(list).getAllByRole('option')).toHaveLength(2);
    type('oThEr.sy');
    expect(within(list).getByRole('option')).toBe(screen.getByTestId('other'));
    fireEvent.click(screen.getByTestId('other'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('other');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    update({ value: 'other' });
    fireEvent.click(trigger);
    expect(search()).toHaveValue('');
    expect(screen.getAllByRole('option')).toHaveLength(options.length);
    expect(screen.getByTestId('meter').querySelector('svg')).toBeNull();
    expect(screen.getByRole('option', { selected: true })).toBe(screen.getByTestId('other'));
    expect(screen.getByTestId('other').lastElementChild?.tagName).toBe('svg');
});

it('shows a qualified table name only on the trigger and keeps the row label and description separate', () => {
    const selectedLabel = 'MACHBASEDB.OPS.CODES (LOOKUP)';
    const { trigger, update } = setup({
        value: 'codes',
        options: [{ value: 'codes', label: 'CODES (LOOKUP)', description: 'MACHBASEDB.OPS', selectedLabel }],
    });
    expect(trigger).toHaveTextContent(selectedLabel);
    expect(trigger).toHaveAttribute('title', selectedLabel);
    fireEvent.click(trigger);
    expect(trigger).toHaveTextContent(selectedLabel);
    expect(trigger).toHaveAttribute('title', selectedLabel);
    const row = screen.getByRole('option', { selected: true });
    expect(within(row).getByText('CODES (LOOKUP)')).toBeInTheDocument();
    expect(within(row).getByText('MACHBASEDB.OPS')).toBeInTheDocument();
    expect(row).not.toHaveTextContent(selectedLabel);
    type('OPS.CODES');
    expect(screen.getByRole('option')).toBe(row);
    type('MACHBASEDB.OPS.CODES (LOOKUP)');
    expect(screen.getByRole('option')).toBe(row);
    update({ value: '', placeholder: 'Pick table' });
    expect(trigger).toHaveAttribute('title', 'Pick table');
});

it.each(['Enter', ' ', 'ArrowDown'])('opens from the trigger with %p and closes on Tab without selecting', (aKey) => {
    const { trigger, onChange } = setup({ value: '', placeholder: 'Pick table' });
    fireEvent.keyDown(trigger, { key: aKey });
    expect(trigger).toHaveTextContent('Pick table');
    expect(search()).toHaveFocus();
    type('codes');
    expect(key('Tab')).toBe(true);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(search()).toHaveValue('');
});

it('moves among enabled rows, scrolls the selection and keyboard focus into view, and commits only on Enter', () => {
    const scroll = jest.fn();
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll });
    try {
        const { trigger, onChange, update } = setup();
        fireEvent.click(trigger);
        const expectFocus = (aOption: HTMLElement) => {
            expect(search()).toHaveFocus();
            expect(search()).toHaveAttribute('aria-activedescendant', aOption.id);
            expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' });
            expect(scroll.mock.contexts.at(-1)).toBe(aOption);
        };
        const first = screen.getByRole('option', { name: 'CODES (LOOKUP)' });
        expectFocus(screen.getByTestId('meter'));
        key('ArrowUp');
        expectFocus(first);
        key('ArrowDown');
        expectFocus(screen.getByTestId('meter'));
        key('End');
        expectFocus(screen.getByTestId('other'));
        key('Home');
        expectFocus(first);
        expect(first).toHaveAttribute('aria-selected', 'false');
        expect(onChange).not.toHaveBeenCalled();
        key('Enter');
        expect(onChange).toHaveBeenCalledWith('codes');
        expect(trigger).toHaveFocus();
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(trigger).toHaveTextContent('METER (TAG)');
        update({ value: 'codes' });
        expect(trigger).toHaveTextContent('CODES (LOOKUP)');
    } finally {
        if (original) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', original);
        else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
});

it('ignores disabled rows and IME confirmation, then accepts the first enabled search result on Enter', () => {
    const { trigger, onChange } = setup({ value: '' });
    fireEvent.click(trigger);
    type('read only');
    const locked = screen.getByRole('option');
    expect(locked).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(locked);
    key('ArrowDown');
    key('Enter');
    expect(onChange).not.toHaveBeenCalled();
    type('sYs');
    fireEvent.keyDown(search(), { key: 'Enter', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('other');
    expect(screen.queryByRole('listbox')).toBeNull();
});

it('ignores an IME Enter with key code 229 even after composition ends', () => {
    const { trigger, onChange } = setup();
    const confirm = { key: 'Enter', keyCode: 229, isComposing: false };
    fireEvent.click(trigger);
    type('codes');
    fireEvent.keyDown(search(), confirm);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('codes');
    fireEvent.keyDown(trigger, confirm);
    expect(screen.queryByRole('listbox')).toBeNull();
});

it('scrolls back to the first enabled match and highlights the row Enter will choose on each query change', () => {
    const zones = [
        { value: 'America/Disabled', label: 'America/Disabled', disabled: true },
        { value: 'America/Adak', label: 'America/Adak' },
        ...Array.from({ length: 100 }, (_, i) => ({ value: String(i), label: `America/Zone ${i}` })),
        { value: 'Pacific/Wallis', label: 'Pacific/Wallis' },
    ];
    const { trigger, onChange } = setup({ options: zones, value: 'Pacific/Wallis' });
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');
    for (const query of ['America', '', 'america']) {
        key('End');
        list.scrollTop = 3860;
        type(query);
        const first = screen.getByText('America/Adak').closest('li')!;
        expect(list.scrollTop).toBe(0);
        expect(search()).toHaveAttribute('aria-activedescendant', first.id);
        expect(first).toHaveAttribute('data-focused', 'true');
        expect(trigger).toHaveTextContent('Pacific/Wallis');
    }
    expect(onChange).not.toHaveBeenCalled();
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('America/Adak');
});

it('lets a surrounding dialog receive Escape only after the menu closes', () => {
    const onKeyDown = jest.fn();
    const onChange = jest.fn();
    render(
        <div onKeyDown={onKeyDown}>
            <SearchPick options={options} value="meter" onChange={onChange} data-testid="pick" />
        </div>
    );
    const trigger = screen.getByRole('button');
    fireEvent.click(trigger);
    type('codes');
    key('Escape');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
});

it('keeps inside presses open and discards the query on an outside press or a second trigger click', () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    fireEvent.mouseDown(search());
    type('codes');
    fireEvent.mouseDown(screen.getByRole('listbox'));
    fireEvent.mouseDown(trigger);
    expect(search()).toHaveValue('codes');
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveTextContent('METER (TAG)');
    fireEvent.click(trigger);
    expect(search()).toHaveValue('');
    type('owner');
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    expect(search()).toHaveValue('');
    expect(onChange).not.toHaveBeenCalled();
});

it('shows the empty message without selecting a hidden option on Enter', () => {
    const { trigger, onChange } = setup({ emptyMessage: 'No tables' });
    fireEvent.click(trigger);
    type('missing');
    expect(screen.queryByRole('option')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('No tables');
    key('Enter');
    expect(search()).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
});

it('keeps focus after clicking the empty result so Escape closes the menu and returns to the trigger', () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    type('missing');
    const empty = screen.getByRole('status');
    expect(empty).toHaveTextContent(i18n.t('selection-controls.no-results.label'));
    // jsdom does not blur the input on mousedown, so check that the browser default is cancelled too.
    expect(fireEvent.mouseDown(empty)).toBe(false);
    fireEvent.click(empty);
    expect(search()).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
});

it('handles Escape after focus leaves the search unless the user is composing text', () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    search().blur();
    expect(document.body).toHaveFocus();
    fireEvent.keyDown(document.body, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(document.body, { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
});

it('cannot open when disabled and stays closed after disabling an open menu', () => {
    const { trigger, update } = setup({ disabled: true });
    expect(trigger).toBeDisabled();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).toBeNull();
    update({ disabled: false });
    fireEvent.click(trigger);
    type('codes');
    update({ disabled: true });
    update({ disabled: false });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    expect(search()).toHaveValue('');
});

it('keeps the same focused value when the table list changes order', () => {
    const { trigger, onChange, update } = setup();
    fireEvent.click(trigger);
    key('End');
    update({ options: [...options].reverse() });
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('other');
});

it('follows the trigger on ancestor scroll and resize, flipping only when there is more room above', () => {
    const { trigger } = setup();
    const rect = jest.spyOn(trigger, 'getBoundingClientRect');
    rect.mockReturnValue({ top: 50, bottom: 82, left: 32, width: 240 } as DOMRect);
    fireEvent.click(trigger);
    const menu = screen.getByRole('listbox').parentElement!;
    expect(menu).toHaveStyle({ top: '86px', left: '32px', width: '240px' });
    rect.mockReturnValue({ top: window.innerHeight - 200, bottom: window.innerHeight - 168, left: 44, width: 255 } as DOMRect);
    fireEvent.scroll(trigger.parentElement!);
    expect(menu).toHaveStyle({ bottom: '204px', left: '44px', width: '255px' });
    rect.mockReturnValue({ top: 60, bottom: 92, left: 20, width: 200 } as DOMRect);
    fireEvent.resize(window);
    expect(menu).toHaveStyle({ top: '96px', left: '20px', width: '200px' });
});

it('allows a wider menu and clamps both edges to the viewport', () => {
    const { trigger, update } = setup({ menuWidth: 'auto' });
    const rect = jest.spyOn(trigger, 'getBoundingClientRect');
    rect.mockReturnValue({ top: 50, bottom: 82, left: window.innerWidth - 208, width: 200 } as DOMRect);
    fireEvent.click(trigger);
    const menu = screen.getByRole('listbox').parentElement!;
    jest.spyOn(menu, 'getBoundingClientRect').mockReturnValue({ width: 380.25 } as DOMRect);
    fireEvent.resize(window);
    expect(menu).toHaveStyle({ minWidth: '200px', maxWidth: '420px', left: `${window.innerWidth - 388.25}px` });
    rect.mockReturnValue({ top: 50, bottom: 82, left: -12, width: 200 } as DOMRect);
    update({ maxMenuWidth: 390 });
    expect(menu).toHaveStyle({ maxWidth: '390px', left: '8px' });
});
