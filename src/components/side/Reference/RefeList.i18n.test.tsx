import { act, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { getReferenceList } from '@/api/repository/api';
import { fetchReferences, isQuickInstallable } from './referenceActions';
import RefList from './RefeList';

jest.mock('@/api/repository/api', () => ({ getReferenceList: jest.fn() }));

test('only the added education link changes label and its allowlist title stays stable', async () => {
    const server = { title: 'Education', address: 'https://example.org/education', type: 'url' };
    (getReferenceList as jest.Mock).mockResolvedValue({ success: true, data: { refs: [{ label: 'REFERENCES', items: [server] }] } });
    const [group] = await fetchReferences();
    const local = group.items[1];
    render(<RecoilRoot><RefList pValue={group} /></RecoilRoot>);
    for (const lang of ['en', 'ko', 'en']) {
        await act(async () => { await i18n.changeLanguage(lang); });
        expect(screen.getByTestId('reference-item-' + encodeURIComponent(local.address))).toHaveTextContent(lang === 'ko' ? '교육' : 'Education');
        expect(screen.getByTestId('reference-item-' + encodeURIComponent(server.address))).toHaveTextContent('Education');
        expect(local.title).toBe('Education');
        expect(isQuickInstallable(local.title)).toBe(true);
        expect(screen.getByTestId('quick-install-' + encodeURIComponent(local.address))).toBeInTheDocument();
    }
});
