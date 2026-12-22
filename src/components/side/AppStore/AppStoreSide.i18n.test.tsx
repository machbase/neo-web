import { act, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { gActivePkgView, gOpenPkgViews } from '@/recoil/appStore';
import { AppStoreSide } from './index';

jest.mock('./pkgLifecycle/manifest', () => ({ ...jest.requireActual('./pkgLifecycle/manifest'), getInstalledVersion: jest.fn().mockResolvedValue('1.2.3') }));
jest.mock('@/hooks/useDebounce', () => ({ __esModule: true, default: () => {} }));
jest.mock('@/components/appView/useAppFrameHealth', () => ({ useAppFrameHealth: () => ({ status: 'ok' }) }));
jest.mock('@/components/appView/AppFrameStatus', () => ({ AppFrameStatus: () => null }));

test('changes the side frame title without replacing the frame or its address', async () => {
    await act(async () => { await i18n.changeLanguage('en'); });
    try {
        render(<RecoilRoot initializeState={({ set }) => { set(gOpenPkgViews, ['neo-SQL']); set(gActivePkgView, 'neo-SQL'); }}><AppStoreSide /></RecoilRoot>);
        const frame = await screen.findByTitle('App Side: neo-SQL');
        expect(frame).toHaveAttribute('src', '/public/neo-SQL/side.html?v=1.2.3');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTitle('앱 사이드: neo-SQL')).toBe(frame);
        expect(frame).toHaveAttribute('src', '/public/neo-SQL/side.html?v=1.2.3');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
