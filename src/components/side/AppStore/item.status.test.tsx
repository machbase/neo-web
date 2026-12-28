import { PkgDetailActions } from './PkgDetailChecks';
// issue #1587 — what a card says about its package against the server range and the
// packages it needs: the reason in the description's place, a dot on the icon for the
// serious ones, and the fix as a button that opens the plan window.

import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { type MutableSnapshot } from 'recoil';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { AppList } from './item';
import { PkgPlanDialog } from './PkgPlanDialog';
import type { PlanRequest } from './pkgPlan';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';

jest.mock('@/api/repository/appStore', () => ({}));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }) }));
jest.mock('./pkgLifecycle/usePkgCommand', () => ({ usePkgCommand: () => jest.fn(), usePkgPlanRunner: () => jest.fn() }));
jest.mock('./pkgLifecycle/useStrayRemove', () => ({ useStrayRemove: () => jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));

const hub = (version: string, extra: object = {}) => ({ version, minServer: '', origin: { from: 'hub', ref: version }, ...extra });
const GITHUB = { organization: 'machbase', description: 'its own description' };

const MEDIA = { name: 'neo-pkg-media', github: GITHUB, latest_version: '3.3.2', versions: [hub('3.3.2'), hub('3.2.0')], installed_frontend: true, installed_version: '3.2.0' };
const VIDEO = {
    name: 'neo-pkg-dashboard-video',
    github: GITHUB,
    latest_version: '1.2.0',
    versions: [hub('1.2.0', { neoDependencies: { 'neo-pkg-media': '^3.3.0' } })],
};
const VIDEO_INSTALLED = { ...VIDEO, installed_frontend: true, installed_version: '1.2.0', installed_neoDependencies: { 'neo-pkg-media': '^3.3.0' } };
const REPLICATION = {
    name: 'neo-pkg-replication',
    github: GITHUB,
    latest_version: '1.5.0',
    versions: [hub('1.5.0'), hub('1.4.0', { maxServer: '8.7.2' })],
    installed_frontend: true,
    installed_version: '1.4.0',
    installed_maxServer: '8.7.2',
};

/** The cards and the window their buttons open — the panel holds it, not the list. */
const Cards = ({ list, status }: { list: any[]; status: any }) => {
    const [plan, setPlan] = useState<{ request: PlanRequest; card: any } | null>(null);
    return (
        <>
            <AppList pList={list} pStatus={status} onPlan={(request, card) => setPlan({ request, card })} />
            {plan && <PkgPlanDialog request={plan.request} card={plan.card} onClose={() => setPlan(null)} />}
        </>
    );
};

const renderCards = (cards: any[]) => {
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, cards);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    return render(
        <TabsTestRoot initializeState={init}>
            <Cards list={cards} status="POSSIBLE" />
        </TabsTestRoot>
    );
};
const card = (name: string) => screen.getByTestId(`package-item-${encodeURIComponent(name)}`);

test('a needed package out of range: red dot, the reason instead of the description, and the fix', async () => {
    renderCards([MEDIA, VIDEO_INSTALLED]);
    const video = within(card('neo-pkg-dashboard-video'));
    expect(video.getByTestId('package-status').textContent).toBe('Needs media ^3.3.0');
    expect(video.getByTestId('package-status')).toHaveAttribute('title', 'Needs neo-pkg-media ^3.3.0 — v3.2.0 is installed.');
    expect(video.getByTestId('package-status-dot')).toHaveClass('app-store-item-status-dot--err');
    expect(video.queryByText('its own description')).not.toBeInTheDocument();
    // one button, with the way to the versions and Uninstall beside it (#1610)
    expect(video.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['', 'Needs media ^3.3.0', 'Repair', 'Select version']);

    await act(async () => {
        fireEvent.click(video.getByRole('button', { name: 'Repair' }));
    });
    // the window is about the card's package: it on top, the package it needs under it
    expect(screen.getByText('Repair neo-pkg-dashboard-video')).toBeInTheDocument();
    expect(document.querySelector('.pkg-plan-lead')?.textContent).toBe(
        'neo-pkg-dashboard-video needs neo-pkg-media ^3.3.0 — v3.2.0 is installed. Updating it makes neo-pkg-dashboard-video work again.'
    );
    const rows = [...document.querySelectorAll('.pkg-plan-row')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent));
    expect(rows[0]).toEqual(['neo-pkg-dashboard-video', 'v1.2.0', 'v1.2.0', 'Works again']);
    expect(rows[1]).toEqual(['neo-pkg-media', 'v3.2.0', 'v3.3.2', 'Will be updated']);
    expect(within(screen.getByTestId('pkg-plan-dialog')).getByRole('button', { name: 'Update media 3.3.2' })).toBeEnabled();
});

test('an installed version past the server ceiling: amber dot and the reason', () => {
    renderCards([REPLICATION]);
    const repl = within(card('neo-pkg-replication'));
    expect(repl.getByTestId('package-status').textContent).toBe('Not supported on 8.7.3');
    expect(repl.getByTestId('package-status-dot')).toHaveClass('app-store-item-status-dot--warn');
    // the update that fixes it is the card's ordinary Update button
    expect(repl.getByRole('button', { name: 'Update' })).toBeInTheDocument();
});

test('not installed, bringing another package along: the description stays, the Install button says what else changes', () => {
    renderCards([MEDIA, VIDEO]);
    const video = within(card('neo-pkg-dashboard-video'));
    expect(video.queryByTestId('package-status')).not.toBeInTheDocument();
    expect(video.getByText('its own description')).toBeInTheDocument();
    expect(video.getByRole('button', { name: 'Install' })).toHaveAttribute('title', 'Installing this also updates neo-pkg-media.');
    expect(video.queryByTestId('package-status-dot')).not.toBeInTheDocument();
});

test('a healthy package shows its description and no status', () => {
    renderCards([MEDIA]);
    const media = within(card('neo-pkg-media'));
    expect(media.getByText('its own description')).toBeInTheDocument();
    expect(media.queryByTestId('package-status')).not.toBeInTheDocument();
});

test('an update that can only be refused: no Update button, and the reason opens the window that says why', async () => {
    const AUTH = { name: 'neo-pkg-auth-core', github: GITHUB, latest_version: '3.0.0', versions: [hub('3.0.0'), hub('2.0.0')], installed_frontend: true, installed_version: '2.0.0' };
    const PORTAL = {
        name: 'neo-pkg-portal',
        github: GITHUB,
        latest_version: '1.0.0',
        versions: [hub('1.0.0')],
        installed_frontend: true,
        installed_version: '1.0.0',
        installed_neoDependencies: { 'neo-pkg-auth-core': '^2.0.0' },
    };
    renderCards([AUTH, PORTAL]);
    const auth = within(card('neo-pkg-auth-core'));
    expect(auth.queryByRole('button', { name: 'Update' })).not.toBeInTheDocument();
    const reason = auth.getByTestId('package-status');
    expect(reason.textContent).toBe('v3.0.0 would break portal');
    expect(reason).toHaveAttribute('role', 'button');
    await act(async () => {
        fireEvent.click(reason);
    });
    const dialog = within(screen.getByTestId('pkg-plan-dialog'));
    expect(dialog.getByText('Update neo-pkg-auth-core to v3.0.0')).toBeInTheDocument();
    expect(dialog.getByRole('alert').textContent).toBe('v3.0.0 would break neo-pkg-portal v1.0.0 (needs ^2.0.0).Update neo-pkg-portal first.');
    expect(dialog.getByRole('button', { name: 'Update' })).toBeDisabled();
});

test('a pending repair target keeps its dependency status and one set of manual recovery actions', () => {
    renderCards([MEDIA, { ...VIDEO_INSTALLED, pendingJob: { action: 'uninstall', outcome: 'pending_verification', stage: 'running-uninstall' } }]);
    const video = within(card(VIDEO.name));
    expect(video.getByTestId('package-status').textContent).toBe('Needs media ^3.3.0');
    for (const name of ['Re-check status', 'Reset job', 'Complete uninstall']) {
        expect(video.getByRole('button', { name })).toBeEnabled();
    }
    expect(video.queryByRole('button', { name: /^(Repair|Uninstall|Update)$/ })).not.toBeInTheDocument();
});

test('a detail tab opened during recovery follows the current catalog when the journal clears', () => {
    const oldCard = { ...MEDIA, pendingJob: { action: 'update', outcome: 'pending_verification' } } as any;
    render(
        <TabsTestRoot initializeState={({ set }) => { set(gCatalogAll, [MEDIA] as any); set(gServerVersion, '8.7.3'); }}>
            <PkgDetailActions app={oldCard} onPick={jest.fn()} />
        </TabsTestRoot>
    );
    expect(screen.getByRole('button', { name: 'Uninstall' })).toBeEnabled();
});

test('the published version stays protected while retry of a withdrawn version asks first', async () => {
    const notes = { ...MEDIA, name: 'notes', installed_version: '3.3.2', installed_unpublished: true };
    renderCards([notes, { ...MEDIA, installed_version: '3.3.2' }]);
    expect(within(card(MEDIA.name)).queryByRole('button', { name: /Retry/ })).toBeNull();
    fireEvent.click(within(card('notes')).getByRole('button', { name: /Retry/ }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    expect(document.querySelector('.pkg-plan-row')?.textContent).toContain('3.3.2');
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled();
});

test('a different build of the installed version cannot be retried', () => {
    renderCards([{ ...MEDIA, installed_version: '3.3.2+linux', installed_unpublished: true, versions: [hub('3.3.2+windows')] }]);
    expect(within(card(MEDIA.name)).queryByRole('button', { name: /Retry/ })).toBeNull();
});

test('retry requires an actual source for the installed version', () => {
    renderCards([{ ...MEDIA, installed_version: '3.3.2', installed_unpublished: true, versions: [] }]);
    expect(within(card(MEDIA.name)).queryByRole('button', { name: /Retry/ })).toBeNull();
    fireEvent.click(within(card(MEDIA.name)).getByRole('button', { name: 'Select version' }));
    expect(within(screen.getByTestId('pkg-version-menu')).getByRole('button', { name: 'Uninstall' })).toBeEnabled();
});
