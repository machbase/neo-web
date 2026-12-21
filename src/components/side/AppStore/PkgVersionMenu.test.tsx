// issue #1587 — the version menu's last row holds the button; in experiment mode the
// list ends with "Other version…", which turns the right pane into a field for a tag.

import { fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { computeEligibility } from '@/utils/version/utils';
import { PkgVersionMenu } from './PkgVersionMenu';

let mockExperiment = true;
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => mockExperiment }) }));

const hub = (version: string, extra: object = {}) => ({ version, minServer: '', source: 'hub' as const, ...extra });
const LEGACY: any = {
    name: 'neo-pkg-legacy',
    github: { description: '' },
    versions: [hub('1.0.0'), hub('0.9.0')],
    installed_frontend: true,
    installed_version: '0.9.0',
};

const renderMenu = () => {
    const onPick = jest.fn();
    const onClose = jest.fn();
    const init = ({ set }: MutableSnapshot) => {
        set(gCatalogAll, [LEGACY]);
        set(gServerVersion, '8.7.3');
        set(gCatalogStatus, { mode: 'online' });
    };
    render(
        <RecoilRoot initializeState={init}>
            <PkgVersionMenu
                isOpen
                position={{ x: 0, y: 0 }}
                mode="update"
                serverVersion="8.7.3"
                card={LEGACY}
                rows={computeEligibility(LEGACY.versions, '8.7.3', '0.9.0').rows}
                onPick={onPick}
                onClose={onClose}
            />
        </RecoilRoot>
    );
    return { onPick, onClose };
};

const foot = () => document.querySelector('.pkg-version-menu-foot') as HTMLElement;

beforeEach(() => {
    mockExperiment = true;
});

test('the button is in the last row, with what it will do beside it', () => {
    const { onPick } = renderMenu();
    expect(foot().textContent).toBe('Only this package changes.Update to 1.0.0');
    fireEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0' }));
    expect(onPick).toHaveBeenCalledWith('1.0.0', expect.objectContaining({ steps: [expect.objectContaining({ name: 'neo-pkg-legacy', to: '1.0.0' })] }));
});

test('"Other version…" turns the right pane into a field; Enter acts like the button, once', () => {
    const { onPick, onClose } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Other version/ }));
    expect(screen.getByText('Not in the catalog — server range and dependencies unknown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled();

    const field = screen.getByPlaceholderText('e.g. 1.0.6-dev');
    fireEvent.change(field, { target: { value: ' 1.0.6-dev ' } });
    expect(foot().textContent).toBe('Downloads this tag from GitHub after you confirm in the next step.Update to 1.0.6-dev');

    // The Enter is consumed here: left alone, it would also press the confirm button
    // the next window focuses as it opens.
    const enter = fireEvent.keyDown(field, { key: 'Enter' });
    expect(enter).toBe(false); // preventDefault was called
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toBe('1.0.6-dev');
    expect(onClose).toHaveBeenCalled();
});

test('outside experiment mode there is no "Other version…" row', () => {
    mockExperiment = false;
    renderMenu();
    expect(screen.queryByRole('button', { name: /Other version/ })).not.toBeInTheDocument();
});
