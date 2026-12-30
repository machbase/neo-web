import i18n from '@/i18n';
// #1610 — a card has ONE button, and Uninstall is in the window behind it: at the left of the
// version window's last row. Whatever state an installed package is in, that way must exist.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { RecoilRoot, useSetRecoilState, type MutableSnapshot } from 'recoil';
import { AppItem } from './item';
import { gCatalogAll, gCatalogStatus, gPkgBusy, gServerVersion, type CatalogMode, type PkgCommand } from '@/recoil/appStore';
import { isCurUserEqualAdmin } from '@/utils';

let mockExperiment = false;
jest.mock('@/api/repository/appStore', () => ({}));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => mockExperiment }) }));
jest.mock('./pkgLifecycle/usePkgCommand', () => ({ usePkgCommand: () => jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));
const mockIsAdmin = isCurUserEqualAdmin as jest.MockedFunction<typeof isCurUserEqualAdmin>;

const from = (source: 'hub' | 'local') => (version: string, extra: object = {}) => ({ version, minServer: '', origin: { from: source, ref: version }, ...extra });
const hub = from('hub');
const local = from('local');
const GITHUB = { organization: 'machbase', description: 'demo package' };
const pkg = (extra: object): any => ({ name: 'neo-pkg-demo', github: GITHUB, latest_version: '', versions: [], ...extra });
const installed = (extra: object = {}) => pkg({ installed_frontend: true, installed_version: '1.0.0', ...extra });
const dependent = { name: 'neo-pkg-user', github: GITHUB, versions: [], installed_frontend: true, installed_version: '1.0.0', installed_neoDependencies: { 'neo-pkg-demo': '^1.0.0' } } as any;
const media = { name: 'neo-pkg-media', github: GITHUB, versions: [hub('3.0.0')] } as any;
const NEEDS_MEDIA = { installed_neoDependencies: { 'neo-pkg-media': '^3.0.0' } };

type Options = { mode?: CatalogMode; others?: any[]; busy?: PkgCommand };
const renderItem = (app: any, { mode = 'online', others = [], busy }: Options = {}) => {
    const onPlan = jest.fn();
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, [app, ...others]);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode });
        if (busy) set(gPkgBusy, { [app.name]: { command: busy, owner: Symbol() } });
    };
    const { container } = render(
        <RecoilRoot initializeState={init}>
            <AppItem pItem={app} onPlan={onPlan} />
        </RecoilRoot>
    );
    const actions = container.querySelector('.app-store-item-actions') as HTMLElement;
    return { onPlan, actions };
};
/** The buttons' names; one that cannot be pressed in brackets. */
const buttons = (el: HTMLElement) =>
    within(el)
        .queryAllByRole('button')
        .map((b) => {
            const name = b.getAttribute('title') === 'More' ? '⋯' : b.getAttribute('aria-label') === 'Select version' ? '⌄' : b.textContent;
            return (b as HTMLButtonElement).disabled ? `(${name})` : name;
        })
        .join(' ');
const openMenu = (el: HTMLElement) => {
    fireEvent.click(within(el).getByRole('button', { name: 'Select version' }));
    return within(screen.getByTestId('pkg-version-menu'));
};

beforeEach(() => {
    mockExperiment = false;
    mockIsAdmin.mockReturnValue(true);
});

describe('an installed package: one button, no Uninstall on the card, and Uninstall behind it', () => {
    test.each<[string, any, Options, string]>([
        ['up to date', installed({ versions: [hub('1.0.0')] }), {}, '⋯'],
        ['no version in any catalog', installed(), {}, '⋯'],
        ['no version, hub out of reach', installed(), { mode: 'offline' }, '⋯'],
        ['no version, hub not heard yet', installed(), { mode: 'waiting' }, '⋯'],
        ['its own version cannot be read', installed({ installed_version: '' }), {}, '⋯'],
        ['an update', installed({ versions: [hub('1.1.0'), hub('1.0.0')] }), {}, 'Update ⌄'],
        ['an update only the hub has, out of reach', installed({ versions: [hub('1.1.0')] }), { mode: 'offline' }, '⋯'],
        ['an update in the archive, hub out of reach', installed({ versions: [local('1.1.0')] }), { mode: 'offline' }, 'Update ⌄'],
        ['an update for a newer server', installed({ versions: [hub('1.1.0', { minServer: '9.0.0' })] }), {}, '⋯'],
        ['an update that would break another package', installed({ versions: [hub('2.0.0'), hub('1.0.0')] }), { others: [dependent] }, '⋯'],
        ['something to repair', installed({ ...NEEDS_MEDIA, versions: [hub('1.0.0')] }), { others: [media] }, 'Repair ⌄'],
        ['something to repair, no version of its own', installed(NEEDS_MEDIA), { others: [media] }, 'Repair ⌄'],
        ['something to repair and an update', installed({ ...NEEDS_MEDIA, versions: [hub('1.1.0'), hub('1.0.0')] }), { others: [media] }, 'Repair ⌄'],
        ['broken and nothing can repair it', installed(NEEDS_MEDIA), {}, '⋯'],
        ['broken and nothing can repair it, hub out of reach', installed(NEEDS_MEDIA), { mode: 'offline', others: [media] }, '⋯'],
    ])('%s', (_, app, options, expected) => {
        const { actions, onPlan } = renderItem(app, options);
        expect(buttons(actions)).toBe(expected);
        expect(screen.queryByRole('button', { name: 'Uninstall' })).not.toBeInTheDocument();

        fireEvent.click(openMenu(actions).getByRole('button', { name: 'Uninstall' }));
        expect(onPlan).toHaveBeenCalledTimes(1);
        expect(onPlan).toHaveBeenCalledWith({ kind: 'uninstall', name: 'neo-pkg-demo' });
        expect(screen.queryByTestId('pkg-version-menu')).not.toBeInTheDocument();
    });

    test('with no version to pick, the window says what is installed and offers nothing but Uninstall', () => {
        const { actions } = renderItem(installed(), { others: [dependent] });
        const menu = openMenu(actions);
        expect(menu.getAllByRole('button').map((b) => b.textContent)).toEqual(['Uninstall']);
        expect(menu.getByText('v1.0.0 · installed')).toBeInTheDocument();
        expect(menu.getByText('neo-pkg-user v1.0.0 (needs ^1.0.0)')).toBeInTheDocument();
        // reachable from the keyboard: there is no version row to take the focus
        expect(menu.getByRole('button', { name: 'Uninstall' })).toHaveFocus();
    });

    test('the installed version itself: the bottom button says so and does nothing', () => {
        const { actions } = renderItem(installed({ versions: [hub('1.0.0')] }));
        expect(openMenu(actions).getByRole('button', { name: 'Installed' })).toBeDisabled();
    });

    test('Repair runs the repair; the ⌄ beside it opens the versions', () => {
        const { actions, onPlan } = renderItem(installed({ ...NEEDS_MEDIA, versions: [hub('1.1.0'), hub('1.0.0')] }), { others: [media] });
        fireEvent.click(within(actions).getByRole('button', { name: 'Repair' }));
        expect(onPlan).toHaveBeenCalledWith({ kind: 'repair', name: 'neo-pkg-demo' });

        fireEvent.click(openMenu(actions).getByRole('button', { name: 'Update to 1.1.0' }));
        expect(onPlan).toHaveBeenLastCalledWith({ kind: 'update', name: 'neo-pkg-demo', version: '1.1.0' });
    });

    test.each<[PkgCommand]>([['install'], ['update'], ['uninstall'], ['start'], ['stop']])('while %s works on it the window cannot be opened', (busy) => {
        const { actions } = renderItem(installed({ versions: [hub('1.0.0')] }), { busy });
        const more = within(actions).getByRole('button', { name: 'Select version' });
        expect(more).toBeDisabled();
        fireEvent.click(more);
        expect(screen.queryByTestId('pkg-version-menu')).not.toBeInTheDocument();
    });

    test('a command that starts while the window is open locks Uninstall', async () => {
        let setBusy!: (busy: Record<string, { command: PkgCommand; owner: symbol } | null>) => void;
        const Busy = () => {
            setBusy = useSetRecoilState(gPkgBusy);
            return null;
        };
        const app = installed({ versions: [hub('1.0.0')] });
        const { container } = render(
            <RecoilRoot
                initializeState={({ set }: MutableSnapshot) => {
                    set(gCatalogAll, [app]);
                    set(gCatalogStatus, { mode: 'online' });
                }}
            >
                <Busy />
                <AppItem pItem={app} onPlan={jest.fn()} />
            </RecoilRoot>
        );
        const menu = openMenu(container);
        expect(menu.getByRole('button', { name: 'Uninstall' })).toBeEnabled();
        await act(async () => setBusy({ 'neo-pkg-demo': { command: 'update', owner: Symbol() } }));
        expect(menu.getByRole('button', { name: 'Uninstall' })).toBeDisabled();
    });

    test('a user who is not an admin gets no button', () => {
        mockIsAdmin.mockReturnValue(false);
        const { actions } = renderItem(installed({ versions: [hub('1.1.0'), hub('1.0.0')] }));
        expect(buttons(actions)).toBe('');
    });
});

describe('a package that is not installed', () => {
    test.each<[string, any, Options & { experiment?: boolean }, string]>([
        ['a version to install', pkg({ versions: [hub('1.0.0')] }), {}, 'Install ⌄'],
        ['only versions for a newer server', pkg({ versions: [hub('1.0.0', { minServer: '9.0.0' })] }), {}, '(Install) ⌄'],
        ['only on the hub, out of reach', pkg({ versions: [hub('1.0.0')] }), { mode: 'offline' }, '(Install) ⌄'],
        ['no version', pkg({}), {}, '(Install)'],
        ['no version, experiment mode', pkg({}), { experiment: true }, '(Install) ⌄'],
    ])('%s', (_, app, { experiment = false, ...options }, expected) => {
        mockExperiment = experiment;
        const { actions } = renderItem(app, options);
        expect(buttons(actions)).toBe(expected);
        if (!expected.includes('⌄')) return;
        expect(openMenu(actions).queryByRole('button', { name: 'Uninstall' })).not.toBeInTheDocument();
    });
});

test('the More title and version button translate while the package name stays unchanged', async () => {
    const { actions } = renderItem(installed());
    const more = within(actions).getByTitle('More');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(more).toHaveAttribute('title', '더보기');
        expect(more).toHaveAccessibleName('버전 선택');
        expect(screen.getByTitle('neo-pkg-demo')).toHaveTextContent('neo-pkg-demo');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
