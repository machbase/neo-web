
import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { AppView } from './AppView';

jest.mock('./useInstalledReadme', () => ({ useInstalledReadme: () => ({ readme: 'SQL SELECT', version: '1' }) }));
jest.mock('./useAppFrameHealth', () => ({ useAppFrameHealth: () => ({ status: 'ok' }) }));
jest.mock('./AppFrameStatus', () => ({ AppFrameStatus: () => null }));
jest.mock('./AppReadmePanel', () => ({ AppReadmePanel: ({ pReadme }: { pReadme: string }) => <div>{pReadme}</div> }));

it('translates the README toggle while keeping the app name and README', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<RecoilRoot><AppView pAppName="neo-SQL" pIsActiveTab /></RecoilRoot>);
        fireEvent.click(screen.getByTitle('README 보기'));
        expect(screen.getByTitle('README 숨기기')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('SQL SELECT')).toBeInTheDocument();
        const frame = screen.getByTitle('앱: neo-SQL');
        expect(frame).toHaveAttribute('src', expect.stringContaining('/public/neo-SQL/main.html'));
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByTitle('App: neo-SQL')).toBe(frame);
        expect(screen.getByText('SQL SELECT')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
