// issue #1587 — the version menu's last row holds the button; in experiment mode the
// list ends with "Other version…", which turns the right pane into a field for a tag.

import { fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import { gCatalogAll, gCatalogStatus, gServerVersion, type CatalogMode } from '@/recoil/appStore';
import { computeEligibility } from '@/utils/version/utils';
import { PkgVersionMenu } from './PkgVersionMenu';

let mockExperiment = true;
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => mockExperiment }) }));

const hub = (version: string, extra: object = {}) => ({ version, minServer: '', origin: { from: 'hub' as const, ref: version }, ...extra });
const LEGACY: any = {
    name: 'neo-pkg-legacy',
    github: { description: '', full_name: 'machbase/neo-pkg-legacy' },
    versions: [hub('1.0.0'), hub('0.9.0')],
    installed_frontend: true,
    installed_version: '0.9.0',
};

const renderMenu = (card = LEGACY, mode: CatalogMode = 'online') => {
    const onPick = jest.fn();
    const onClose = jest.fn();
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, [card]);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode });
    };
    render(
        <RecoilRoot initializeState={init}>
            <PkgVersionMenu
                isOpen
                position={{ x: 0, y: 0 }}
                mode="update"
                serverVersion="8.7.3"
                card={card}
                rows={computeEligibility(card.versions, '8.7.3', '0.9.0').rows}
                onPick={onPick}
                onClose={onClose}
            />
        </RecoilRoot>
    );
    return { onPick, onClose };
};

const foot = () => document.querySelector('.pkg-version-menu-foot') as HTMLElement;
const hintText = () => document.querySelector('.pkg-version-menu-hint')?.textContent;

beforeEach(() => {
    mockExperiment = true;
});

test('the button is in the last row, with what it will do beside it', () => {
    const { onPick } = renderMenu();
    expect(hintText()).toBe('Only this package changes.');
    expect(foot().textContent).toBe('Update to 1.0.0');
    fireEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0' }));
    expect(onPick).toHaveBeenCalledWith({ kind: 'update', name: 'neo-pkg-legacy', version: '1.0.0' });
});

test('"Other version…" turns the right pane into a field; Enter acts like the button, once', () => {
    const { onPick, onClose } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Other version/ }));
    expect(screen.getByText('Not in the catalog — server range and dependencies unknown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled();

    const field = screen.getByPlaceholderText('e.g. 1.0.6-dev');
    fireEvent.change(field, { target: { value: ' 1.0.6-dev ' } });
    expect(hintText()).toBe('Downloads this tag from GitHub after you confirm in the next step.');
    expect(foot().textContent).toBe('Update to 1.0.6-dev');

    // The Enter is consumed here: left alone, it would also press the confirm button
    // the next window focuses as it opens.
    const enter = fireEvent.keyDown(field, { key: 'Enter' });
    expect(enter).toBe(false); // preventDefault was called
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith({ kind: 'update', name: 'neo-pkg-legacy', tag: '1.0.6-dev' });
    expect(onClose).toHaveBeenCalled();
});

// issue #1587 — a typed tag is judged like a listed version: one the catalog has IS that version.
test.each([
    ['v0.9.0', 'neo-pkg-legacy v0.9.0 is already installed.', false],
    ['v1.0.0', 'Only this package changes.', true],
])('a typed tag the catalog lists (%s) is told apart from an unknown one', (tag, hint, canRun) => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Other version/ }));
    fireEvent.change(screen.getByPlaceholderText('e.g. 1.0.6-dev'), { target: { value: tag } });
    expect(hintText()).toBe(hint);
    expect(foot().textContent).toBe(`Update to ${tag}`);
    expect((screen.getByRole('button', { name: `Update to ${tag}` }) as HTMLButtonElement).disabled).toBe(!canRun);
    expect(screen.queryByText(/Not in the catalog/)).not.toBeInTheDocument();
});

test('outside experiment mode there is no "Other version…" row', () => {
    mockExperiment = false;
    renderMenu();
    expect(screen.queryByRole('button', { name: /Other version/ })).not.toBeInTheDocument();
});

test('a version that needs something only the hub could have is neither fit nor unfit until the hub answers', () => {
    const needs = { ...LEGACY, versions: [{ ...hub('1.0.0', { neoDependencies: { 'neo-pkg-core': '^1.0.0' } }), origin: { from: 'local' as const, ref: '1.0.0' } }, hub('0.9.0')] };
    renderMenu(needs, 'waiting');
    const row = document.querySelector('.pkg-version-menu-row') as HTMLElement;
    expect(row).toHaveTextContent('1.0.0defaultlocal');
    expect(row.querySelector('.pkg-version-menu-dot')).toHaveClass('pkg-version-menu-dot--waiting');
    expect(screen.getByText('neo-pkg-core ^1.0.0 — looking on the hub…')).toBeInTheDocument();
    expect(hintText()).toBe('Looking for neo-pkg-core on the hub… neo-pkg-legacy needs ^1.0.0.');
    expect(foot().textContent).toBe('Update to 1.0.0');
    expect(screen.getByRole('button', { name: 'Update to 1.0.0' })).toBeDisabled();
});
