import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { MetaTablePage } from './metaTablePage';

jest.mock('./statzTableModal', () => ({ StatzTableModal: () => null }));
jest.mock('@/components/tagHierarchy/TagHierarchyPage', () => ({ TagHierarchyPage: () => null }));

it('translates metadata search controls without changing the typed tag', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<RecoilRoot><MetaTablePage pIsActiveTab={false} pMTableInfo={['MACHBASEDB', 'SYS', 1, 'TAG', 6, 0, 1]} pMColInfo={{ rows: [['NAME', 'VARCHAR']] }} pRefresh={{ state: 0, set: jest.fn() }} /></RecoilRoot>);
        expect(screen.getByText('메타 테이블')).toBeInTheDocument();
        const search = screen.getByTestId('search');
        expect(search).toHaveAttribute('placeholder', '검색');
        fireEvent.change(search, { target: { value: 'SQL_TAG' } });
        expect(search).toHaveValue('SQL_TAG');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
