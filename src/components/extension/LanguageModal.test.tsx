import { useState } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import i18n, * as language from '@/i18n';
import useMoveTab from '@/hooks/useMoveTab';
import { CommonTable, Drawer, Menu, Toast } from '@/design-system/components';
import { RecoilRoot } from 'recoil';
import { VariableHeader } from '@/components/dashboard/variable/header';
import { LanguageMenuItem, LanguageModal } from './LanguageModal';
import { LanguagePage } from './LanguageSettings';
import * as registry from '@/i18n/languages';

const originalFetch = global.fetch;
beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    global.fetch = jest.fn();
});
afterEach(() => { jest.restoreAllMocks(); global.fetch = originalFetch; });

function Settings() {
    const [open, setOpen] = useState(false);
    const [page, setPage] = useState(false);
    return <>
        <Menu.Root>
            <Menu.Trigger><button>Settings</button></Menu.Trigger>
            <Menu.Content><LanguageMenuItem onOpen={() => setOpen(true)} /></Menu.Content>
            {open && <LanguageModal onClose={() => setOpen(false)} onOpenPage={() => setPage(true)} />}
        </Menu.Root>
        {page && <LanguagePage />}
    </>;
}

const openDialog = (detail = 0) => {
    fireEvent.click(screen.getByText('Settings'));
    const trigger = screen.getByTestId('settings-language');
    trigger.focus();
    fireEvent.click(trigger, { detail });
};

const renderDialog = (detail = 0) => {
    // jsdom does not lay out elements. The common modal only restores focus to visible controls.
    jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([document.body.getBoundingClientRect()] as unknown as DOMRectList);
    render(<Settings />);
    openDialog(detail);
};

function expectCheckedLanguage(code: string) {
    const list = within(screen.getByRole('list'));
    expect(list.getAllByRole('button')).toHaveLength(4);
    const selected = list.getByRole('button', { pressed: true });
    expect(selected).toBe(screen.getByTestId(`language-${code}`));
    expect(selected.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText(/^(Current|사용 중)$/)).toBeNull();
}

test.each(['modal', 'page'])('the %s switches between the four built-in languages without a network request', async surface => {
    localStorage.setItem('draft', 'SELECT 42');
    renderDialog();
    if (surface === 'page') fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }));
    expectCheckedLanguage('en');
    for (const [code, label, title, lang] of [
        ['ko', '한국어', '화면 언어', 'ko'],
        ['ja', '日本語', '表示言語', 'ja'],
        ['zh', '简体中文', '显示语言', 'zh-Hans'],
        ['en', 'English', 'Display language', 'en'],
    ] as const) {
        const choice = screen.getByRole('button', { name: label });
        expect(choice).toHaveAttribute('data-testid', 'language-' + code);
        expect(screen.getByText(label)).toHaveAttribute('lang', lang);
        await act(async () => { fireEvent.click(choice); });
        expectCheckedLanguage(code);
        expect(i18n.language).toBe(code);
        expect(document.documentElement.lang).toBe(lang);
        if (surface === 'modal') expect(screen.getByRole('dialog')).toBeVisible();
        else expect(screen.getByRole('heading', { name: title })).toBeVisible();
        expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe(code);
        expect(localStorage.getItem('draft')).toBe('SELECT 42');
    }
    expect(global.fetch).not.toHaveBeenCalled();
});

test.each([0, 1])('opening the active language tab again focuses the current language (click detail %i)', async detail => {
    await language.selectLanguage('ko');
    renderDialog(detail);
    const openPage = () => {
        const button = screen.getByRole('button', { name: '탭에서 열기' });
        button.focus();
        fireEvent.click(button);
    };
    openPage();
    const selected = screen.getByTestId('language-ko');
    expect(selected).toHaveFocus();
    openDialog(detail);
    openPage();
    expect(screen.getByTestId('language-ko')).toBe(selected);
    expect(selected).toHaveFocus();
});

test('Escape returns to Settings, which ignores held Enter and can reopen the dialog', async () => {
    renderDialog();
    const settings = screen.getByText('Settings');
    expect(screen.getByTestId('language-en')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(settings).toHaveFocus());
    expect(fireEvent.keyDown(settings, { key: 'Enter', repeat: true })).toBe(false);
    openDialog();
    expect(screen.getByTestId('language-en')).toHaveFocus();
});

test.each([
    { choice: 'en', detail: 0 },
    { choice: 'ko', detail: 0 },
    { choice: 'ko', detail: 1 },
])('keyboard selection of $choice keeps focus until Escape (opening click detail $detail)', async ({ choice, detail }) => {
    renderDialog(detail);
    const settings = screen.getByRole('button', { name: 'Settings' });
    const item = screen.getByTestId(`language-${choice}`);
    item.focus();
    await act(async () => { fireEvent.click(item, { detail: 0 }); });
    expect(i18n.language).toBe(choice);
    expect(screen.getByRole('dialog', { name: choice === 'ko' ? '언어' : 'Language' })).toBeVisible();
    expect(item).toHaveFocus();
    expect(item).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(item, { key: 'Escape' });
    await waitFor(() => expect(settings).toHaveFocus());
    expect(screen.queryByTestId('language-modal')).not.toBeInTheDocument();
    expect(i18n.language).toBe(choice);
});

test('mouse selection switches languages in the same dialog until the user closes it', async () => {
    renderDialog(1);
    const settings = screen.getByRole('button', { name: 'Settings' });
    const dialog = screen.getByRole('dialog', { name: 'Language' });
    for (const [code, title] of [['ko', '언어'], ['en', 'Language']] as const) {
        await act(async () => { fireEvent.click(screen.getByTestId('language-' + code), { detail: 1 }); });
        expect(screen.getByRole('dialog', { name: title })).toBe(dialog);
        expectCheckedLanguage(code);
        expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe(code);
        expect(settings).not.toHaveFocus();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    expect(dialog).not.toBeInTheDocument();
});

test('Tab wraps within the dialog and the close button leaves the preference alone', () => {
    renderDialog();
    const close = screen.getByRole('button', { name: 'Close modal' });
    const last = screen.getByRole('button', { name: 'Open in tab' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.click(close);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(i18n.language).toBe('en');
});

function blockPreferenceWrite(reason: string) {
    const set = Storage.prototype.setItem;
    return jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (key === registry.LANGUAGE_KEY) throw new DOMException('Cannot save', reason);
        set.call(this, key, value);
    });
}

test.each(['modal', 'page'])('the %s reports a tab-only language and retries saving on another click', async surface => {
    localStorage.setItem('draft', 'SELECT 1');
    renderDialog();
    if (surface === 'page') fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }));
    const blocked = blockPreferenceWrite('QuotaExceededError');
    const choice = screen.getByTestId('language-ko');
    choice.focus();
    await act(async () => { fireEvent.click(choice); });
    expect(i18n.language).toBe('ko');
    expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe('en');
    expect(screen.getByRole('alert')).toHaveTextContent('이 탭에만');
    expect(screen.getByRole('alert')).toHaveTextContent('저장 공간');
    expect(choice).toHaveAccessibleName('한국어');
    expect(screen.getByTestId('language-en')).toHaveAccessibleName('English');
    expectCheckedLanguage('ko');
    expect(screen.getByRole('alert')).toHaveTextContent('언어를 다시 선택');
    expect(choice).toHaveAccessibleDescription(/이 탭에만/);
    expect(choice).toHaveFocus();
    fireEvent.click(choice);
    expect(screen.getByRole('alert')).toBeVisible();
    blocked.mockRestore();
    fireEvent.click(choice);
    expect(screen.queryByRole('alert')).toBeNull();
    if (surface === 'modal') expect(screen.getByRole('dialog')).toBeVisible();
    else expect(screen.queryByRole('dialog')).toBeNull();
    expectCheckedLanguage('ko');
    expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe('ko');
    expect(localStorage.getItem('draft')).toBe('SELECT 1');
    expect(global.fetch).not.toHaveBeenCalled();
});

test('a blocked English preference remains visible after reopening until another tab saves it', async () => {
    await language.selectLanguage('ko');
    renderDialog();
    const blocked = blockPreferenceWrite('SecurityError');
    await act(async () => { fireEvent.click(screen.getByTestId('language-en')); });
    expect(screen.getByRole('alert')).toHaveTextContent('this tab only');
    expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe('ko');
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    openDialog();
    expect(screen.getByTestId('language-en')).toHaveAccessibleName('English');
    expectCheckedLanguage('en');
    expect(screen.getByRole('alert')).toHaveTextContent('select the language again');
    blocked.mockRestore();
    localStorage.setItem(registry.LANGUAGE_KEY, 'en');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: registry.LANGUAGE_KEY, newValue: 'en', storageArea: localStorage })); });
    expect(screen.queryByRole('alert')).toBeNull();
    expectCheckedLanguage('en');
});

test('selection failures keep the current language and show a toast', async () => {
    renderDialog();
    const toast = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    jest.spyOn(i18n, 'changeLanguage').mockRejectedValueOnce(new Error('selection failed'));
    fireEvent.click(screen.getByTestId('language-ko'));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Could not switch to Korean.', { content: expect.anything() }));
    expect(i18n.language).toBe('en');
});

test.each(['Enter', ' '])('ignores repeated activation with %s', key => {
    renderDialog();
    const item = screen.getByTestId('language-ko');
    expect(fireEvent.keyDown(item, { key, repeat: true })).toBe(false);
    expect(fireEvent.keyDown(item, { key, repeat: false })).toBe(true);
});

test('Language opens a named dialog only on activation and closes Settings', () => {
    render(<Settings />);
    fireEvent.click(screen.getByText('Settings'));
    const trigger = screen.getByRole('button', { name: 'Language' });
    fireEvent.mouseEnter(trigger);
    expect(screen.queryByTestId('language-ko')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Language' })).toBeVisible();
    expect(trigger).not.toBeInTheDocument();
});

test('the tab shortcut cannot focus an editor behind the language dialog, but works again after Escape', () => {
    const editor = render(<textarea defaultValue="SELECT 42" />).getByRole('textbox');
    const moveTab = jest.fn(() => editor.focus());
    renderHook(() => useMoveTab(moveTab));
    const modifier = navigator.platform.includes('Win') ? 'altKey' : 'ctrlKey';
    const firstTab = { key: '1', keyCode: 49, [modifier]: true };
    renderDialog();
    const choice = screen.getByTestId('language-en');
    fireEvent.keyDown(choice, firstTab);
    expect(choice).toHaveFocus();
    // Clicking empty space can leave the dialog open with no button focused.
    choice.blur();
    fireEvent.keyDown(document.body, firstTab);
    expect(moveTab).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(screen.getByText('Settings'), firstTab);
    expect(moveTab).toHaveBeenCalledTimes(1);
    expect(moveTab).toHaveBeenCalledWith(1);
    expect(editor).toHaveFocus();
});

test.each(['ctrlKey', 'metaKey'])('the dialog blocks %s+S before document save handlers until closed', async modifier => {
    const capture = jest.fn();
    const bubble = jest.fn();
    // Tag Analyzer listens during capture, the main editor during bubbling.
    document.addEventListener('keydown', capture, true);
    document.addEventListener('keydown', bubble);
    try {
        renderDialog();
        const choice = screen.getByTestId('language-ko');
        choice.focus();
        await act(async () => { fireEvent.click(choice); });
        const shortcut = { key: 's', [modifier]: true };
        expect(fireEvent.keyDown(choice, shortcut)).toBe(false);
        expect(capture).not.toHaveBeenCalled();
        expect(bubble).not.toHaveBeenCalled();
        expect(choice).toHaveFocus();
        expect(screen.getByRole('dialog')).toBeVisible();

        expect(fireEvent.keyDown(choice, { key: 's' })).toBe(true);
        fireEvent.keyDown(choice, { key: 'Escape' });
        capture.mockClear();
        bubble.mockClear();
        fireEvent.keyDown(screen.getByText('Settings'), shortcut);
        expect(capture).toHaveBeenCalledTimes(1);
        expect(bubble).toHaveBeenCalledTimes(1);
    } finally {
        document.removeEventListener('keydown', capture, true);
        document.removeEventListener('keydown', bubble);
    }
});

test('Escape closes only language settings and preserves the unsaved table cell', () => {
    const onSave = jest.fn();
    const data = { columns: ['NAME', 'NOTE'], rows: [['sensor', 'original']] };
    render(<><CommonTable data={data} editable onSave={onSave} /><Settings /></>);
    fireEvent.doubleClick(screen.getByText('original'));
    fireEvent.change(screen.getByDisplayValue('original'), { target: { value: 'draft 42' } });
    openDialog(1);
    expect(screen.getByDisplayValue('draft 42')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('language-en'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByDisplayValue('draft 42')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    // Escape still cancels the table edit once the dialog is gone.
    fireEvent.keyDown(screen.getByDisplayValue('draft 42'), { key: 'Escape' });
    expect(screen.getByText('original')).toBeInTheDocument();
});

test('Escape keeps a pending dashboard variable when focus has left the dialog controls', () => {
    const first = { id: 'a', type: 'CSV', value: 'Plant A' };
    const second = { ...first, id: 'b', value: 'Plant B' };
    const board = { dashboard: { variables: [{ id: 'plant', label: 'Plant', type: 'SELECT', use: first, valueList: [first, second] }] } };
    const onClose = jest.fn();
    const apply = jest.fn();
    render(<RecoilRoot>
        <Drawer.Root isOpen onClose={onClose} overlay={false} usePortal={false}>
            <VariableHeader pViewMode pBoardInfo={board} pSelectVariable="ALL" callback={apply} />
        </Drawer.Root>
        <Settings />
    </RecoilRoot>);
    fireEvent.click(screen.getByText('Plant A'));
    fireEvent.click(screen.getByTestId('variable-option-Plant%20B'));
    openDialog(1);
    screen.getByTestId('language-en').blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('variables-apply'));
    expect(apply).toHaveBeenCalledWith([expect.objectContaining({ use: second })]);
});
