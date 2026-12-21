// issue #1587 — the detail page's version picker and checks. The tab keeps the card it was
// opened with; the catalog moves on without it (the hub answers, an archive is removed, a
// package is installed elsewhere), and the page has to say what holds now.

import { render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { gCatalogAll, gCatalogStatus, gServerVersion, type CatalogMode } from '@/recoil/appStore';
import type { PkgSource } from '@/utils/version/utils';
import { PkgDetailActions, PkgDetailChecks } from './PkgDetailChecks';
import { useCardNow } from './usePlanState';

jest.mock('./pkgLifecycle/usePkgCommand', () => ({ usePkgPlanRunner: () => jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));

const row = (version: string, from: PkgSource, ref = version, extra: object = {}) => ({ version, minServer: '', origin: { from, ref }, ...extra });
const card = (versions: object[], extra: object = {}): any => ({ name: 'neo-pkg-a', github: { description: '' }, versions, ...extra });

const renderDetail = (tab: any, catalog: any[], mode: CatalogMode) =>
    render(
        <RecoilRoot
            initializeState={({ set }) => {
                set(gCatalogAll, catalog);
                set(gServerVersion, '8.7.3');
                set(gCatalogStatus, { mode });
            }}
        >
            <PkgDetailActions app={tab} onPick={jest.fn()} />
            <PkgDetailChecks app={tab} />
        </RecoilRoot>,
    );

test('opened before the hub answered: the versions the hub has since listed are there', () => {
    renderDetail(card([row('1.0.0', 'local')]), [card([row('1.2.0', 'hub', 'v1.2.0'), row('1.0.0', 'local')])], 'online');
    expect(screen.getByTestId('package-version-picker')).toHaveTextContent('v1.2.0');
    expect(screen.getByText('Checks for v1.2.0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
});

test('no catalog lists it any more: nothing is offered', () => {
    renderDetail(card([row('1.0.0', 'local')]), [], 'online');
    expect(screen.queryByTestId('package-version-picker')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
});

test('before any catalog has been read, the tab goes by its own card', () => {
    renderDetail(card([row('1.0.0', 'local')]), [], 'waiting');
    expect(screen.getByTestId('package-version-picker')).toHaveTextContent('v1.0.0 · local');
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled();
});

test('the installed version is itself, however its package.json spells it', () => {
    const installed = card([row('1.0.0', 'hub', 'v1.0.0')], { installed_frontend: true, installed_version: 'v1.0.0' });
    renderDetail(installed, [installed], 'online');
    expect(screen.getByTestId('package-version-picker')).toHaveTextContent('v1.0.0 · installed');
    expect(screen.getByRole('button', { name: 'Uninstall' })).toBeInTheDocument();
});

test('what it needs is being looked for while the hub has not answered', () => {
    const needs = card([row('1.0.0', 'local', '1.0.0', { neoDependencies: { 'neo-pkg-core': '^1.0.0' } })]);
    renderDetail(needs, [needs], 'waiting');
    expect(screen.getByText('neo-pkg-core ^1.0.0 — looking on the hub…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Install' })).toBeDisabled();
});

// issue #1587 — its package.json cannot be read: that is said, and it can still be removed.
test('installed at a version that cannot be read', () => {
    const lost = card([row('1.0.0', 'hub')], { installed_frontend: true, installed_version: '', installed_invalid: 'there is none, or it is not JSON' });
    renderDetail(lost, [lost], 'online');
    expect(screen.getByText('installed · version unknown · server 8.7.3')).toBeInTheDocument();
    expect(screen.getByTestId('package-checks-status')).toHaveTextContent('The installed package.json cannot be read: there is none, or it is not JSON.');
    expect(screen.getByRole('button', { name: 'Uninstall' })).toBeEnabled();
    expect(screen.queryByText('No version in the catalog can be installed here.')).not.toBeInTheDocument();
});

describe('the tab as the catalog moves on', () => {
    const Now = ({ tab }: { tab: any }) => {
        const now = useCardNow(tab);
        return <pre data-testid="now">{JSON.stringify({ v: now?.versions?.map((x) => x.version), in: now?.installed_frontend, at: now?.installed_version, repo: now?.github?.full_name, docs: now?.docs })}</pre>;
    };
    const now = (tab: any, catalog: any[], mode: CatalogMode) => {
        const view = render(
            <RecoilRoot
                initializeState={({ set }) => {
                    set(gCatalogAll, catalog);
                    set(gCatalogStatus, { mode });
                }}
            >
                <Now tab={tab} />
            </RecoilRoot>,
        );
        const read = JSON.parse(screen.getByTestId('now').textContent as string);
        view.unmount();
        return read;
    };
    const tab = card([row('2.0.0', 'hub'), row('1.0.0', 'local')], { installed_frontend: true, installed_version: '1.0.0', github: { full_name: 'machbase/neo-pkg-a' }, docs: 'https://x' });
    const other = { ...card([]), name: 'neo-pkg-other' };

    test('it left the catalog: not installed, no archive; the hub versions stand until the hub answers without them', () => {
        expect(now(tab, [other], 'offline')).toMatchObject({ v: ['2.0.0'], in: false, at: '' });
        expect(now(tab, [other], 'online')).toMatchObject({ v: [], in: false, at: '' });
    });

    test('the hub went out of reach: who published it and its docs are still known', () => {
        const bare = card([], { installed_frontend: true, installed_version: '1.0.0', github: { full_name: '', description: '' } });
        expect(now(tab, [bare], 'offline')).toMatchObject({ in: true, repo: 'machbase/neo-pkg-a', docs: 'https://x' });
    });
});
