import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { createBuiltinEducationReference, fetchReferences, openReferenceUrl } from '@/components/side/Reference/referenceActions';
import { ReferencesWidget } from './ReferencesWidget';

const mockInstall = jest.fn();
jest.mock('@/components/side/Reference/referenceActions', () => {
    const actual = jest.requireActual('@/components/side/Reference/referenceActions');
    return {
        ...actual,
        fetchReferences: jest.fn(),
        openReferenceUrl: jest.fn(),
        isQuickInstallable: (title: string) => ['Tutorials', 'Education'].includes(title),
        useQuickInstall: () => ({ install: mockInstall, isInstalling: () => false, prompt: null }),
    };
});

it('translates controls and only app-injected Education while preserving server titles even with spoofed fields', async () => {
    const entry = { title: 'Tutorials', type: 'url', address: 'https://github.com/Example/SQL.git', target: '_blank' };
    const server = { ...entry, title: 'Education', address: 'https://example.org/education' };
    const spoofed = { title: 'SQL manual', titleKey: 'reference-widget.education.label', type: 'url', address: 'https://example.org/sql-manual' };
    const education = createBuiltinEducationReference();
    (fetchReferences as jest.Mock).mockResolvedValue([{ label: 'REFERENCES', items: [entry, server, spoofed, education] }]);
    try {
        render(<ReferencesWidget pLabel="REFERENCES" />);
        expect(await screen.findByText('Tutorials')).toBeInTheDocument();
        expect(screen.getByText('SQL manual')).toBeInTheDocument();
        expect(screen.getAllByText('Education')).toHaveLength(2);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('SQL manual')).toBeInTheDocument();
        fireEvent.click(screen.getByText('교육'));
        expect(openReferenceUrl).toHaveBeenLastCalledWith(education);
        fireEvent.click(screen.getByText('Education'));
        expect(openReferenceUrl).toHaveBeenLastCalledWith(server);
        fireEvent.click(screen.getByRole('button', { name: 'Education 빠른 설치' }));
        expect(mockInstall).toHaveBeenLastCalledWith(server);
        fireEvent.click(screen.getByRole('button', { name: '교육 빠른 설치' }));
        expect(mockInstall).toHaveBeenLastCalledWith(education);
        expect(server.title).toBe('Education');
        expect(education.title).toBe('Education');
        fireEvent.click(screen.getByTitle('https://github.com/Example/SQL.git 열기'));
        expect(openReferenceUrl).toHaveBeenCalledWith(entry);
        fireEvent.click(screen.getByRole('button', { name: 'Tutorials 빠른 설치' }));
        expect(mockInstall).toHaveBeenCalledWith(entry);
        expect(entry.address).toBe('https://github.com/Example/SQL.git');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('SQL manual')).toBeInTheDocument();
        expect(screen.getAllByText('Education')).toHaveLength(2);
        expect(fetchReferences).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
