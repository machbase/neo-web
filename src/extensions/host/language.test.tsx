import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { useToasterStore } from 'react-hot-toast';
import * as sdk from '@machbase/neo-web';
import { Dialog, getLanguage, onLanguageChange, useLanguage, usePanel } from '@machbase/neo-web';
import { ExtensionSlot } from '@/components/dashboard/extensions/ExtensionSlot';
import { usePanelModule } from '@/components/dashboard/extensions/usePanelModule';
import ExtensionPanel from '@/components/dashboard/panels/extension/ExtensionPanel';
import i18n, { installLanguagePack } from '@/i18n';
import { LANGUAGE_KEY } from '@/i18n/languages';
import ko from '@/i18n/locales/ko.json';
import { ExtensionPanelProvider } from './ExtensionPanelProvider';

jest.mock('@/components/dashboard/extensions/usePanelModule', () => ({
    ...jest.requireActual('@/components/dashboard/extensions/usePanelModule'),
    usePanelModule: jest.fn(),
}));

const change = async (code: string) => act(async () => { await i18n.changeLanguage(code); });

afterEach(async () => {
    await change('en');
    localStorage.clear();
});

test('the SDK exposes exactly twelve read-only or existing APIs and starts in English', () => {
    expect(Object.keys(sdk).sort()).toEqual([
        'Dialog', 'getLanguage', 'notify', 'onLanguageChange', 'openBoard', 'useBoardActive',
        'useBoardRefresh', 'useBoardTime', 'useLanguage', 'usePanel', 'usePanelMenu', 'usePanelTime',
    ]);
    expect(getLanguage()).toBe('en');
});

test('the active code is already current inside each listener and duplicate events do nothing', async () => {
    const seen = jest.fn((code: string) => [code, getLanguage()]);
    const stop = onLanguageChange(seen);
    await change('en');
    await change('ko');
    await change('ko');
    await change('en');
    stop();
    stop();
    await change('ko');
    expect(getLanguage()).toBe('ko');
    expect(seen.mock.results.map(result => result.value)).toEqual([['ko', 'ko'], ['en', 'en']]);
});

test('subscriptions are independent and removing a listener during delivery skips it immediately', async () => {
    const seen = jest.fn();
    const stopFirst = onLanguageChange(() => { stopSecond(); });
    const stopSecond = onLanguageChange(seen);
    const stopThird = onLanguageChange(seen);
    await change('ko');
    stopFirst();
    stopThird();
    await change('en');
    expect(seen.mock.calls).toEqual([['ko']]);
});

test('bad subscriptions, thrown values and rejected promises show toasts without breaking other listeners or i18n', async () => {
    function Messages() {
        return <>{useToasterStore().toasts.map(toast => <div key={toast.id}>{String(toast.message)}</div>)}</>;
    }
    render(<Messages />);
    act(() => {
        const cleanup = onLanguageChange(null as never);
        cleanup();
    });
    expect(screen.getByText('onLanguageChange requires a function.')).toBeVisible();
    const seen = jest.fn();
    const cleanups = [
        onLanguageChange(() => { throw new Error('broken listener'); }),
        onLanguageChange(() => { throw Object.create(null); }),
        onLanguageChange(async () => { throw new Error('rejected listener'); }),
        onLanguageChange(seen),
    ];
    await change('ko');
    cleanups.forEach(stop => stop());
    expect(screen.getByText('Error: broken listener')).toBeVisible();
    expect(screen.getByText('Language change listener failed.')).toBeVisible();
    expect(screen.getByText('Error: rejected listener')).toBeVisible();
    expect(seen.mock.calls).toEqual([['ko']]);
    expect(document.documentElement.lang).toBe('ko');
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe('ko');
});

function Read() {
    return <output>{useLanguage()}</output>;
}

test('a storage event for an installed pack updates the SDK, a detached React component and a dialog without writing back', async () => {
    await installLanguagePack('ko', async () => ko);
    render(<StrictMode><Read /><Dialog open onClose={jest.fn()}><Read /></Dialog></StrictMode>);
    const seen = jest.fn();
    const stop = onLanguageChange(seen);
    const write = jest.spyOn(Storage.prototype, 'setItem');
    try {
        for (const code of ['ko', 'ko', 'en']) {
            localStorage.setItem(LANGUAGE_KEY, code);
            write.mockClear();
            await act(async () => {
                window.dispatchEvent(new StorageEvent('storage', { key: LANGUAGE_KEY, newValue: code, storageArea: localStorage }));
            });
            await waitFor(() => expect(screen.getAllByText(code)).toHaveLength(2));
            expect(getLanguage()).toBe(code);
            expect(write).not.toHaveBeenCalled();
        }
    } finally { write.mockRestore(); stop(); }
    expect(seen.mock.calls).toEqual([['ko'], ['en']]);
});

test.each(['main', 'standalone', 'public', 'preview'] as const)('%s View updates under StrictMode with no passive sibling renders', async surface => {
    const passive = jest.fn();
    const active = jest.fn();
    function Active() {
        const code = useLanguage();
        active(code);
        return <output>{usePanel().surface}/{code}</output>;
    }
    function Passive() { passive(usePanel().surface); return null; }
    jest.mocked(usePanelModule).mockImplementation((_surface, _name, type) => ({
        state: { status: 'loaded', definition: { View: type === 'active' ? Active : Passive }, url: '/panel.js' },
        ownerKey: 'owner', retry: undefined,
    }));
    const view = render(<StrictMode>{['active', 'passive'].map(id =>
        <ExtensionPanel key={id} surface={surface} board={{}} panel={{ id, extension: { installName: 'sample', typeId: id } }} />
    )}</StrictMode>);
    expect(screen.getByText(surface + '/en')).toBeVisible();
    expect(passive).toHaveBeenCalledWith(surface);
    const passiveBefore = passive.mock.calls.length;
    await change('ko');
    expect(screen.getByText(surface + '/ko')).toBeVisible();
    const activeBefore = active.mock.calls.length;
    await change('ko');
    expect(active).toHaveBeenCalledTimes(activeBefore);
    await change('en');
    expect(screen.getByText(surface + '/en')).toBeVisible();
    expect(passive).toHaveBeenCalledTimes(passiveBefore);
    view.unmount();
    active.mockClear();
    await change('ko');
    expect(active).not.toHaveBeenCalled();
});

test.each(['Editor', 'Options'])('%s observes switches without writing draft settings', async name => {
    const onChange = jest.fn();
    const settings = Object.freeze({ note: 'unchanged' });
    const definition = { Editor: Read, Options: Read };
    render(<StrictMode><ExtensionPanelProvider board={{}} panel={{ id: name }} surface="main">
        <ExtensionSlot Component={definition[name as keyof typeof definition]} settings={settings} errors={{}} onChange={onChange} />
    </ExtensionPanelProvider></StrictMode>);
    expect(screen.getByText('en')).toBeVisible();
    await change('ko');
    expect(screen.getByText('ko')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    expect(settings.note).toBe('unchanged');
});

test('a fresh host reads the installed startup preference without a change event', async () => {
    await installLanguagePack('ko', async () => ko);
    localStorage.setItem(LANGUAGE_KEY, 'ko');
    jest.isolateModules(() => {
        const host = jest.requireActual<typeof import('./language')>('./language');
        expect(host.getLanguage()).toBe('en');
        jest.requireActual('@/i18n');
        expect(host.getLanguage()).toBe('ko');
    });
});
