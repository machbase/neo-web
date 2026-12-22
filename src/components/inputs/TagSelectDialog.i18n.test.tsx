import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { fetchTableName, getTagPagination, getTagTotal } from '@/api/repository/machiot';
import TagSelectDialog from './TagSelectDialog';

jest.mock('@/api/repository/machiot', () => ({ fetchTableName: jest.fn(), getTagPagination: jest.fn(), getTagTotal: jest.fn() }));

it('translates tag selection while returning the original tag', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(fetchTableName).mockResolvedValue({ success: true, data: { rows: [['NAME'], ['TIME'], ['VALUE']] } } as never);
        jest.mocked(getTagTotal).mockResolvedValue({ success: true, data: { rows: [[1]] } } as never);
        jest.mocked(getTagPagination).mockResolvedValue({ success: true, data: { rows: [[0, 'SQL_TAG']] } } as never);
        const selected = jest.fn(); const close = jest.fn();
        render(<RecoilRoot><TagSelectDialog pTable="TAG" pCallback={selected} pCloseModal={close} pBlockOption={{ userName: 'SYS', tableInfo: [['NAME']] }} pIsOpen /></RecoilRoot>);
        expect(await screen.findByText('SQL_TAG')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('태그 검색...')).toBeInTheDocument();
        fireEvent.click(screen.getByText('SQL_TAG'));
        expect(selected).toHaveBeenCalledWith('SQL_TAG');
        expect(close).toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
