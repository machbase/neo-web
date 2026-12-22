import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { ConfirmCommandModal } from './ConfirmCommandModal';

it('retains the exact directory path in the translated delete confirmation', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const onConfirm = jest.fn();
    const path = '/public/neo-pkg-Foo 2/';
    render(<ConfirmCommandModal pendingCmd="removeDirectory" pkgName="neo-pkg-Foo" path={path} onConfirm={onConfirm} onCancel={jest.fn()} />);
    expect(screen.getByText(path)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '제거' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => { await i18n.changeLanguage('en'); });
});

it('keeps the package and version in the translated install confirmation', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    render(<ConfirmCommandModal pendingCmd="install" pkgName="neo-pkg-Foo" version="v1.0.6-dev" onConfirm={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByText('neo-pkg-Foo')).toBeInTheDocument();
    expect(screen.getByText('v1.0.6-dev')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '설치' })).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});

it('preserves literal placeholder tokens in package names and versions in EN and KO', async () => {
    const pkgName = 'neo-pkg-Plant{{version}}';
    const version = 'v1.2-{{name}}';
    try {
        const { rerender } = render(
            <ConfirmCommandModal pendingCmd="install" pkgName={pkgName} version={version} onConfirm={jest.fn()} onCancel={jest.fn()} />
        );
        expect(screen.getByText(pkgName)).toBeInTheDocument();
        expect(screen.getByText(version)).toBeInTheDocument();

        await act(async () => { await i18n.changeLanguage('ko'); });
        rerender(
            <ConfirmCommandModal pendingCmd="install" pkgName={pkgName} version={version} onConfirm={jest.fn()} onCancel={jest.fn()} />
        );
        expect(screen.getByText(pkgName)).toBeInTheDocument();
        expect(screen.getByText(version)).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
