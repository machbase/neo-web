import { act, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { ServerPage } from './serverPage';

it('translates server labels while preserving the alias and address', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<RecoilRoot><ServerPage pCode={{ alias: 'SQL Camera', ip: '192.0.2.1', port: 8123 }} /></RecoilRoot>);
        expect(screen.getByText('서버 정보')).toBeInTheDocument();
        expect(screen.getByLabelText('별칭')).toHaveValue('SQL Camera');
        expect(screen.getByLabelText('IP 주소')).toHaveValue('192.0.2.1');
        expect(screen.getByText(/http:\/\/192\.0\.2\.1:8123/)).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
