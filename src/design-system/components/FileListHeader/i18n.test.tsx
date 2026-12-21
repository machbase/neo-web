import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import FileListHeader from './index';

test('translates default headings but preserves caller-supplied paths', async () => {
    const { rerender } = render(<FileListHeader />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('이름')).toBeInTheDocument();
        expect(screen.getByText('크기')).toBeInTheDocument();
        rerender(<FileListHeader columns={['/Plant/Name']} />);
        expect(screen.getByText('/Plant/Name')).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
