import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n, * as language from '@/i18n';
import { CommonTable, Drawer, Menu, Toast } from '@/design-system/components';
import { RecoilRoot } from 'recoil';
import { VariableHeader } from '@/components/dashboard/variable/header';
import { LanguageMenuItem, LanguageModal } from './LanguageModal';
import { LanguagePage } from './LanguageSettings';
import ko from '@/i18n/locales/ko.json';
import ja from '@/i18n/locales/ja.json';
import zh from '@/i18n/locales/zh.json';
import { manifest } from 'virtual:language-packs';
import * as registry from '@/i18n/languages';

const originalFetch = global.fetch;
const download = jest.fn();
const packKey = language.getLanguagePackStorageKey('ko');
const pack = JSON.stringify({ version: manifest.ko.version, bytes: manifest.ko.bytes, data: ko });
const notify = (newValue: string | null) => {
    if (newValue) localStorage.setItem(packKey, newValue);
    else localStorage.removeItem(packKey);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: packKey, storageArea: localStorage, newValue })); });
};

beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    i18n.removeResourceBundle('ko', 'translation');
    global.fetch = download.mockReset().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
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

function expectCheckedLanguage(code: 'en' | 'ko') {
    const selected = screen.getByRole('button', { pressed: true });
    expect(selected).toBe(screen.getByTestId(`language-${code}`));
    expect(selected.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText(/^(Current|사용 중)$/)).toBeNull();
}

test.each(['modal', 'page'])('the %s selects installed languages by row and only offers a download icon for missing packs', async surface => {
    renderDialog();
    if (surface === 'page') fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }));
    const english = screen.getByTestId('language-en');
    expect(english).toContainElement(screen.getByText('English'));
    expect(english).toHaveAccessibleName('English');
    expectCheckedLanguage('en');
    expect(screen.queryByTestId('language-install-en')).toBeNull();
    expect(screen.queryByTestId('language-uninstall-en')).toBeNull();
    const downloadIcon = screen.getByTestId('language-install-ko');
    expect(downloadIcon).toHaveTextContent(/^$/);
    expect(downloadIcon.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(downloadIcon).toHaveAccessibleName('Install Korean');
    expect(screen.queryByTestId('language-ko')).toBeNull();
    fireEvent.click(downloadIcon);
    const korean = await screen.findByTestId('language-ko');
    expect(korean).toHaveAccessibleName('한국어');
    expect(korean).toContainElement(screen.getByText('한국어'));
    expect(korean.querySelector('svg')).toBeNull();
    expect(english).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/^(Use|Save|Retry save)$/)).toBeNull();
    fireEvent.click(screen.getByText('한국어'));
    await waitFor(() => expect(i18n.language).toBe('ko'));
    if (surface === 'modal') expect(screen.getByRole('dialog', { name: '언어' })).toBeVisible();
    expectCheckedLanguage('ko');
    expect(screen.getByTestId('language-en').querySelector('svg')).toBeNull();
    expect(screen.queryByText(/^(저장|다시 저장|사용하기)$/)).toBeNull();
    fireEvent.click(screen.getByText('English'));
    await waitFor(() => expect(i18n.language).toBe('en'));
    expect(download).toHaveBeenCalledTimes(1);
});

test.each(['modal', 'page'])('double-clicking Install in the %s does not also select the language', async surface => {
    renderDialog();
    if (surface === 'page') fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }));
    const preference = localStorage.getItem(registry.LANGUAGE_KEY);
    fireEvent.click(screen.getByTestId('language-install-ko'), { detail: 1 });
    // Once the pack is ready, the same spot contains Remove instead of Download.
    const row = await screen.findByTestId('language-ko');
    await act(async () => { fireEvent.click(screen.getByTestId('language-uninstall-ko'), { detail: 2 }); });
    expect(localStorage.getItem(packKey)).not.toBeNull();
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe(preference);
    expect(row).toHaveFocus();
    expect(download).toHaveBeenCalledTimes(1);
    fireEvent.click(row, { detail: 1 });
    await waitFor(() => expect(i18n.language).toBe('ko'));
});

test.each([0, 1])('opening the active language tab again focuses the current language (click detail %i)', async detail => {
    await language.installLanguagePack('ko', async () => ko);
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

test('opening the full page during installation keeps one download, switches in place and preserves other data', async () => {
    let finish!: () => void;
    download.mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(ko)).buffer });
    }));
    localStorage.setItem('draft', 'SELECT 1');
    renderDialog();
    fireEvent.click(screen.getByTestId('language-install-ko'));
    fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('language-page')).toBeVisible();
    expect(screen.getByTestId('language-install-ko')).toHaveAttribute('aria-busy', 'true');
    await act(async () => { finish(); });
    const korean = await screen.findByTestId('language-ko');
    expect(download).toHaveBeenCalledTimes(1);
    expect(i18n.language).toBe('en');
    fireEvent.click(korean);
    await waitFor(() => expect(korean).toHaveAttribute('aria-pressed', 'true'));
    expectCheckedLanguage('ko');
    expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe('ko');
    fireEvent.click(screen.getByTestId('language-uninstall-ko'));
    expect(await screen.findByTestId('language-install-ko')).toHaveFocus();
    expectCheckedLanguage('en');
    expect(localStorage.getItem('draft')).toBe('SELECT 1');
    expect(localStorage.getItem(packKey)).toBeNull();
});

test('the language page shows the unpacked size only on rows for missing packs', async () => {
    render(<LanguagePage />);
    const koreanRow = () => screen.getByText('한국어').closest('li');
    expect(koreanRow()).toHaveTextContent(/unpacked/);
    fireEvent.click(screen.getByTestId('language-install-ko'));
    const korean = await screen.findByTestId('language-ko');
    expect(korean).toHaveTextContent('Korean · Installed');
    expect(koreanRow()).not.toHaveTextContent(/unpacked/);
    expect(screen.getByText('日本語').closest('li')).toHaveTextContent(/unpacked/);
    fireEvent.click(korean);
    await waitFor(() => expect(i18n.language).toBe('ko'));
    expect(korean).toHaveTextContent('설치됨');
    expect(koreanRow()).not.toHaveTextContent(/압축 해제/);
    expect(screen.getByText('简体中文').closest('li')).toHaveTextContent(/압축 해제/);
    fireEvent.click(screen.getByTestId('language-uninstall-ko'));
    await waitFor(() => expect(koreanRow()).toHaveTextContent(/unpacked/));
    expect(download).toHaveBeenCalledTimes(1);
});

test('installs Korean on request, then switches only when selected', async () => {
    renderDialog();
    expect(screen.getByTestId('language-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Install Korean' }));
    await waitFor(() => expect(screen.getByTestId('language-ko')).toBeInTheDocument());
    expect(i18n.language).toBe('en');
    fireEvent.click(screen.getByTestId('language-ko'));
    await waitFor(() => expect(i18n.language).toBe('ko'));
    await i18n.changeLanguage('en');
});

test('shows a retryable error and keeps English when installation fails', async () => {
    download.mockRejectedValueOnce(new Error('offline'));
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Install Korean' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not install Korean');
    const retry = screen.getByRole('button', { name: 'Retry installing Korean' });
    expect(retry).toHaveAttribute('aria-disabled', 'false');
    expect(retry).toHaveTextContent(/^$/);
    expect(retry.querySelector('svg')).toBeInTheDocument();
    expect(i18n.language).toBe('en');
});

test.each(['modal', 'page'])('the %s explains how to recover from a mismatched download without losing work', async surface => {
    const newer = JSON.stringify({ ...ko, settings: { ...ko.settings, language: { ...ko.settings.language, display: '표시 언어' } } });
    download.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new TextEncoder().encode(newer).buffer });
    localStorage.setItem('draft', 'SELECT 42');
    renderDialog();
    if (surface === 'page') fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }));
    const install = screen.getByTestId('language-install-ko');
    fireEvent.click(install);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/save your work.*reload/i);
    expect(install).toHaveAccessibleDescription(alert.textContent!);
    expect(i18n.language).toBe('en');
    expect(screen.queryByTestId('language-ko')).toBeNull();
    expect(localStorage.getItem(packKey)).toBeNull();
    expect(localStorage.getItem('draft')).toBe('SELECT 42');
    fireEvent.click(install);
    expect(await screen.findByTestId('language-ko')).toHaveAccessibleName('한국어');
    expect(screen.queryByRole('alert')).toBeNull();
});

test('a retry keeps focus when hiding the error moves the dialog away from the pointer', async () => {
    download.mockRejectedValueOnce(new Error('offline'));
    renderDialog();
    const button = screen.getByTestId('language-install-ko');
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toBeVisible();
    fireEvent.click(button);
    fireEvent.mouseLeave(screen.getByTestId('language-modal'));
    expect(button).toHaveFocus();
    expect(await screen.findByTestId('language-ko')).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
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

test.each(['before', 'after'])('keyboard focus survives installation with another language %s Korean', async (position) => {
    const languages = [...registry.getAvailableLanguages()];
    const index = languages.findIndex(language => language.code === 'ko');
    languages.splice(position === 'before' ? index : index + 1, 0, { code: 'it', name: 'Italiano', locale: 'it-IT' });
    jest.spyOn(registry, 'getAvailableLanguages').mockReturnValue(languages);
    renderDialog();
    const install = screen.getByTestId('language-install-ko');
    install.focus();
    fireEvent.click(install);
    await waitFor(() => expect(screen.getByTestId('language-ko')).toHaveFocus());
    fireEvent.keyDown(screen.getByTestId('language-ko'), { key: 'Escape' });
    await waitFor(() => expect(screen.getByText('Settings')).toHaveFocus());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test.each(['en', 'ko'])('selecting %s with the keyboard keeps focus on the row until Escape', async (choice) => {
    if (choice === 'ko') await language.installLanguagePack('ko', async () => ko);
    renderDialog();
    const settings = screen.getByRole('button', { name: 'Settings' });
    const item = screen.getByTestId(`language-${choice}`);
    item.focus();
    await act(async () => { fireEvent.click(item, { detail: 0 }); });
    expect(i18n.language).toBe(choice);
    expect(screen.getByTestId('language-modal')).toBeVisible();
    expect(item).toHaveFocus();
    expect(item).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(item, { key: 'Escape' });
    await waitFor(() => expect(settings).toHaveFocus());
    expect(screen.queryByTestId('language-modal')).not.toBeInTheDocument();
    expect(i18n.language).toBe(choice);
});

test('mouse selection switches languages in the same dialog until the user closes it', async () => {
    await language.installLanguagePack('ko', async () => ko);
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

test('clicking the selected language keeps the dialog open without reading the pack again', async () => {
    renderDialog();
    await act(async () => {
        await language.installLanguagePack('ko', async () => ko);
        await language.selectLanguage('ko');
    });
    const get = jest.spyOn(Storage.prototype, 'getItem');
    fireEvent.click(screen.getByTestId('language-ko'), { detail: 1 });
    expect(screen.getByTestId('language-modal')).toBeVisible();
    expect(get).not.toHaveBeenCalledWith(packKey);
    expect(i18n.language).toBe('ko');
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

test('the selected language is announced to screen readers', () => {
    renderDialog();
    expect(screen.getByTestId('language-en')).toHaveAttribute('aria-pressed', 'true');
});

test('an open dialog notices a language installed in another tab', async () => {
    renderDialog();
    screen.getByTestId('language-install-ko').focus();
    notify(pack);
    expect(screen.getByTestId('language-ko')).toHaveFocus();
    notify(null);
    expect(screen.getByTestId('language-install-ko')).toHaveFocus();
    expect(screen.queryByTestId('language-ko')).not.toBeInTheDocument();
});

test('deleting the active language returns to English and focuses the install button', async () => {
    renderDialog();
    await act(async () => { await language.installLanguagePack('ko', async () => ko); await language.selectLanguage('ko'); });
    const remove = screen.getByRole('button', { name: '한국어 삭제' });
    expect(remove).toHaveAttribute('title', '한국어 삭제');
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => expect(screen.getByTestId('language-install-ko')).toHaveFocus());
    expect(screen.getByTestId('language-en')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('language-uninstall-en')).toBeNull();
});

test('keyboard navigation reaches the separate uninstall button for an inactive pack', async () => {
    await language.installLanguagePack('ko', async () => ko);
    renderDialog();
    const item = screen.getByRole('button', { name: '한국어' });
    const remove = screen.getByRole('button', { name: 'Uninstall Korean' });
    expect(item.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    remove.focus();
    expect(remove).toHaveAttribute('title', 'Uninstall Korean');
    fireEvent.click(remove, { detail: 0 });
    expect(await screen.findByTestId('language-install-ko')).toHaveFocus();
    expect(localStorage.getItem(packKey)).toBeNull();
    expect(i18n.language).toBe('en');
});

test('only one request is made while busy and completion does not steal focus', async () => {
    renderDialog();
    const button = screen.getByTestId('language-install-ko');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-label', 'Installing Korean...');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    screen.getByTestId('language-en').focus();
    expect(await screen.findByTestId('language-ko')).toBeInTheDocument();
    expect(screen.getByTestId('language-en')).toHaveFocus();
    expect(download).toHaveBeenCalledTimes(1);
});

test('removing a pack can be retried if storage denies the change', async () => {
    await language.installLanguagePack('ko', async () => ko);
    renderDialog();
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw new Error('locked'); });
    const remove = screen.getByTestId('language-uninstall-ko');
    fireEvent.click(remove);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not uninstall Korean');
    expect(remove).toHaveFocus();
    fireEvent.click(remove);
    expect(await screen.findByTestId('language-install-ko')).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
});

test('renders every registered language by its native name', () => {
    jest.spyOn(registry, 'getAvailableLanguages').mockReturnValue([...registry.getAvailableLanguages(), { code: 'fr', name: 'Français', locale: 'fr-FR' }]);
    renderDialog();
    expect(screen.getByText('Français')).toBeInTheDocument();
    expect(screen.getByTestId('language-install-fr')).toHaveAttribute('aria-label', 'Install Français');
    expect(screen.queryByTestId('language-install-en')).not.toBeInTheDocument();
});

test('marks native names and ignores the second click after the install control becomes uninstall', async () => {
    renderDialog();
    expect(screen.getByText('한국어')).toHaveAttribute('lang', 'ko');
    const button = screen.getByTestId('language-install-ko');
    fireEvent.click(button, { detail: 1 });
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(await screen.findByTestId('language-uninstall-ko'), { detail: 2 });
    expect(JSON.parse(localStorage.getItem(packKey)!)).toMatchObject(JSON.parse(pack));
    expect(screen.getByText('한국어')).toHaveAttribute('lang', 'ko');
});

test.each([
    [new DOMException('full', 'QuotaExceededError'), /storage/i],
    [undefined, /browser/i],
] as const)('shows an actionable error for unavailable storage or gzip', async (error, message) => {
    if (error) jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw error; });
    else download.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new Uint8Array([0x1f, 0x8b]).buffer });
    renderDialog();
    fireEvent.click(screen.getByTestId('language-install-ko'));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByTestId('language-install-ko')).toHaveAttribute('aria-busy', 'false');
    expect(localStorage.getItem(packKey)).toBeNull();
});

function blockPreferenceWrite(reason: string) {
    const set = Storage.prototype.setItem;
    return jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (key === registry.LANGUAGE_KEY) throw new DOMException('Cannot save', reason);
        set.call(this, key, value);
    });
}

test.each(['modal', 'page'])('the %s reports a tab-only language and retries saving without reinstalling', async surface => {
    localStorage.setItem('draft', 'SELECT 1');
    await language.installLanguagePack('ko', async () => ko);
    const installed = localStorage.getItem(packKey);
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
    expect(screen.queryByText(/^(저장|다시 저장|사용하기)$/)).toBeNull();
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
    expect(localStorage.getItem(packKey)).toBe(installed);
    expect(localStorage.getItem('draft')).toBe('SELECT 1');
    expect(download).not.toHaveBeenCalled();
});

test('a blocked English preference remains visible after reopening until another tab saves it', async () => {
    await language.installLanguagePack('ko', async () => ko);
    await language.selectLanguage('ko');
    renderDialog();
    const blocked = blockPreferenceWrite('SecurityError');
    await act(async () => { fireEvent.click(screen.getByTestId('language-en')); });
    expect(screen.getByRole('alert')).toHaveTextContent('this tab only');
    expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe('ko');
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    openDialog();
    expect(screen.getByTestId('language-en')).toHaveAccessibleName('English');
    expect(screen.queryByText(/^(Save|Retry save|Use)$/)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('select the language again');
    blocked.mockRestore();
    localStorage.setItem(registry.LANGUAGE_KEY, 'en');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: registry.LANGUAGE_KEY, newValue: 'en', storageArea: localStorage })); });
    expect(screen.queryByRole('alert')).toBeNull();
    expectCheckedLanguage('en');
});

test('selection failures keep the current language and show a toast', async () => {
    await language.installLanguagePack('ko', async () => ko);
    renderDialog();
    const toast = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    jest.spyOn(i18n, 'changeLanguage').mockRejectedValueOnce(new Error('selection failed'));
    fireEvent.click(screen.getByTestId('language-ko'));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Could not switch to Korean.', { content: expect.anything() }));
    expect(i18n.language).toBe('en');
});

test('opening the dialog again shares progress and a remote install cancels a late failure', async () => {
    let reject!: (reason: Error) => void;
    download.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    renderDialog();
    const button = screen.getByTestId('language-install-ko');
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Escape' });
    openDialog();
    expect(screen.getByTestId('language-install-ko')).toHaveAttribute('aria-busy', 'true');
    notify(pack);
    expect(download.mock.calls[0][1].signal.aborted).toBe(true);
    expect(screen.getByTestId('language-uninstall-ko')).toHaveAttribute('aria-disabled', 'false');
    await act(async () => { reject(new Error('offline')); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(localStorage.getItem(packKey)).toBe(pack);
});

test('a failed installation remains visible after reopening and can be retried once', async () => {
    download.mockRejectedValueOnce(new Error('offline'));
    renderDialog();
    fireEvent.click(screen.getByTestId('language-install-ko'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not install Korean');
    fireEvent.keyDown(screen.getByTestId('language-install-ko'), { key: 'Escape' });
    openDialog();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not install Korean');
    const retry = screen.getByTestId('language-install-ko');
    fireEvent.click(retry, { detail: 0 });
    fireEvent.click(retry, { detail: 0 });
    expect(await screen.findByTestId('language-ko')).toHaveFocus();
    expect(download).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(Object.keys(localStorage).sort()).toEqual(['neo-web.language', packKey]);
});

test('reselecting an active stale language in the dialog retries refresh until current', async () => {
    const { createHash } = await import('node:crypto');
    const oldData = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '이전 사용자' } } };
    const oldBytes = Buffer.from(JSON.stringify(oldData));
    const oldVersion = createHash('sha256').update(oldBytes).digest('hex');
    localStorage.setItem(`neo-web.language-pack.ko.${oldVersion}`, JSON.stringify({ version: oldVersion, bytes: oldBytes.byteLength, data: oldData, savedAt: 1 }));
    download.mockResolvedValueOnce({ ok: false, status: 503 });

    await act(async () => { await language.selectLanguage('ko'); });
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(i18n.t('login.user.placeholder')).toBe('이전 사용자');
    expect(language.isLanguagePackStale('ko')).toBe(true);

    renderDialog();
    fireEvent.click(screen.getByTestId('language-ko'), { detail: 1 });
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(i18n.t('login.user.placeholder')).toBe('사용자'));
    expect(language.isLanguagePackStale('ko')).toBe(false);
});

test('explicitly selecting English after pack corruption updates stored preference so reinstalling Korean stays in English', async () => {
    await language.installLanguagePack('ko', async () => ko);
    await language.selectLanguage('ko');
    localStorage.setItem(packKey, '{corrupt');
    act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key: packKey, storageArea: localStorage, newValue: '{corrupt' }));
    });
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem('neo-web.language')).toBe('ko');

    renderDialog();
    fireEvent.click(screen.getByTestId('language-en'), { detail: 1 });
    expect(localStorage.getItem('neo-web.language')).toBe('en');

    // Reopen and install Korean without selecting it. English should stay selected.
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    openDialog();
    fireEvent.click(screen.getByTestId('language-install-ko'), { detail: 1 });
    await waitFor(() => expect(screen.getByTestId('language-ko')).toBeInTheDocument());
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem('neo-web.language')).toBe('en');
});

test('reselecting an active stale language persists preference after quota recovery while refreshing', async () => {
    const { createHash } = await import('node:crypto');
    const oldData = { ...ko, login: { ...ko.login, user: { ...ko.login.user, placeholder: '이전 사용자' } } };
    const oldVersion = createHash('sha256').update(JSON.stringify(oldData)).digest('hex');
    const oldRaw = JSON.stringify({ version: oldVersion, bytes: Buffer.byteLength(JSON.stringify(oldData)), data: oldData, savedAt: 1 });
    localStorage.setItem(`neo-web.language-pack.ko.${oldVersion}`, oldRaw);
    download.mockResolvedValueOnce({ ok: false, status: 503 });

    const rawSet = Storage.prototype.setItem;
    const quotaSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'neo-web.language') throw new DOMException('full', 'QuotaExceededError');
        rawSet.call(this, k, v);
    });
    try {
        await act(async () => { await language.selectLanguage('ko'); });
        await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    } finally { quotaSpy.mockRestore(); }
    expect(i18n.language).toBe('ko');
    expect(localStorage.getItem('neo-web.language')).toBe('en');
    expect(language.isLanguagePackStale('ko')).toBe(true);

    renderDialog();
    fireEvent.click(screen.getByTestId('language-ko'), { detail: 1 });
    expect(localStorage.getItem('neo-web.language')).toBe('ko');
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(language.isLanguagePackStale('ko')).toBe(false));
});

test('prevents auto-repeated Enter on install/uninstall and newly focused language items', async () => {
    renderDialog();
    const installFirst = screen.getByTestId('language-install-ko');
    fireEvent.click(installFirst, { detail: 0 });
    const koItem = await screen.findByTestId('language-ko');
    const repeatSelectKey = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    expect(koItem.dispatchEvent(repeatSelectKey)).toBe(false);
    expect(i18n.language).toBe('en');

    const remove = screen.getByTestId('language-uninstall-ko');
    const firstKey = new KeyboardEvent('keydown', { key: 'Enter', repeat: false, bubbles: true, cancelable: true });
    expect(remove.dispatchEvent(firstKey)).toBe(true);
    fireEvent.click(remove, { detail: 0 });
    const installBtn = await screen.findByTestId('language-install-ko');
    const repeatKey = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    expect(installBtn.dispatchEvent(repeatKey)).toBe(false);
    expect(download).toHaveBeenCalledTimes(1);
});

test('Language opens a named dialog only on activation and closes Settings', () => {
    render(<Settings />);
    fireEvent.click(screen.getByText('Settings'));
    const trigger = screen.getByRole('button', { name: 'Language' });
    fireEvent.mouseEnter(trigger);
    expect(screen.queryByTestId('language-install-ko')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Language' })).toBeVisible();
    expect(trigger).not.toBeInTheDocument();
});

test('a remote install replaces the pressed install button before it can delete the pack', () => {
    renderDialog();
    const pressed = screen.getByTestId('language-install-ko');
    fireEvent.mouseDown(pressed);
    notify(pack);
    expect(screen.getByTestId('language-uninstall-ko')).not.toBe(pressed);
    fireEvent.mouseUp(pressed);
    fireEvent.click(pressed);
    expect(localStorage.getItem(packKey) === pack).toBe(true);
});

test('opening the dialog after a local removal drops the missing pack and preserves the draft', async () => {
    await language.installLanguagePack('ko', async () => ko);
    await language.selectLanguage('ko');
    localStorage.removeItem(packKey);
    localStorage.setItem('draft', 'SELECT 42');
    renderDialog();
    expect(screen.getByTestId('language-install-ko')).toBeVisible();
    expect(screen.getByTestId('language-en')).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('draft')).toBe('SELECT 42');
    expect(download).not.toHaveBeenCalled();
});

test('regaining focus sees a pack missed during a blocked read without rewriting it', async () => {
    renderDialog();
    localStorage.setItem(packKey, pack);
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => { throw new Error('blocked'); });
    fireEvent.focus(window);
    expect(screen.getByTestId('language-install-ko')).toBeVisible();
    spy.mockRestore();
    fireEvent.focus(window);
    expect(screen.getByTestId('language-ko')).toBeVisible();
    expect(localStorage.getItem(packKey)).toBe(pack);
    expect(download).not.toHaveBeenCalled();
});

test('after opening by mouse, keyboard selection stays in the dialog and Escape restores Settings focus', async () => {
    await language.installLanguagePack('ko', async () => ko);
    renderDialog(1);
    const korean = screen.getByTestId('language-ko');
    korean.focus();
    await act(async () => { fireEvent.click(korean, { detail: 0 }); });
    expect(korean).toHaveFocus();
    expect(screen.getByRole('dialog', { name: '언어' })).toBeVisible();
    fireEvent.keyDown(korean, { key: 'Escape' });
    await waitFor(() => expect(screen.getByText('Settings')).toHaveFocus());
    expect(i18n.language).toBe('ko');
    expect(screen.queryByRole('dialog')).toBeNull();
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

test('Japanese and Simplified Chinese install independently, switch in place and preserve drafts and other packs', async () => {
    localStorage.setItem('draft', 'SELECT 42');
    render(<LanguagePage />);
    for (const [code, label, title, lang, data] of [
        ['ja', '日本語', '表示言語', 'ja', ja],
        ['zh', '简体中文', '显示语言', 'zh-Hans', zh],
    ] as const) {
        expect(screen.queryByTestId('language-' + code)).toBeNull();
        const install = screen.getByTestId('language-install-' + code);
        download.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(data)).buffer });
        const before = i18n.language;
        fireEvent.click(install);
        const choice = await screen.findByRole('button', { name: label });
        expect(i18n.language).toBe(before);
        expect(download).toHaveBeenLastCalledWith(expect.stringContaining('/i18n/' + code + '.json.gz?v='), expect.anything());
        fireEvent.click(choice);
        await screen.findByRole('heading', { name: title });
        expect(document.documentElement.lang).toBe(lang);
        expect(localStorage.getItem(registry.LANGUAGE_KEY)).toBe(code);
    }
    const zhKey = language.getLanguagePackStorageKey('zh');
    const chinese = localStorage.getItem(zhKey);
    expect(chinese).not.toBeNull();
    fireEvent.click(screen.getByTestId('language-uninstall-ja'));
    await screen.findByTestId('language-install-ja');
    expect(i18n.language).toBe('zh');
    expect(localStorage.getItem(zhKey) === chinese).toBe(true);
    fireEvent.click(screen.getByTestId('language-uninstall-zh'));
    await screen.findByTestId('language-install-zh');
    expectCheckedLanguage('en');
    expect(localStorage.getItem('draft')).toBe('SELECT 42');
    expect(download).toHaveBeenCalledTimes(2);
});
