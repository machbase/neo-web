import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { ShellCards } from './ShellCards';

test('translates shell controls and preserves the shell name and command', async () => {
    render(<ShellCards pShells={[{ id: 'custom:test', label: 'Plant Shell', command: 'echo Plant' }]} pRenderIcon={() => <span />} pOnOpen={jest.fn()} pOnCreate={jest.fn()} />);
    expect(screen.getByText('New shell')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('새 셸')).toBeInTheDocument();
        expect(screen.getByText('Plant Shell')).toBeInTheDocument();
        expect(screen.getByText(/echo Plant/)).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
