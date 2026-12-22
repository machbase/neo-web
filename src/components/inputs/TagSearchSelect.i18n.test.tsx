import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { getTagPagination, getTagTotal } from '@/api/repository/machiot';
import { TagSearchSelect } from './TagSearchSelect';

jest.mock('@/api/repository/machiot', () => ({ getTagPagination: jest.fn(), getTagTotal: jest.fn() }));

beforeEach(() => {
    jest.clearAllMocks();
    (getTagTotal as jest.Mock).mockResolvedValue({ success: true, data: { rows: [[1]] } });
});

it('translates the empty result without changing the table or request', async () => {
    (getTagPagination as jest.Mock).mockResolvedValue({ success: true, data: { rows: [] } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const callback = jest.fn();
        const { container } = render(<TagSearchSelect pTable="my_table" pBlockOption={{ userName: 'SYS', tableInfo: [['NAME']] }} pCallback={callback} />);
        fireEvent.click(container.querySelector('.tag-search-select-open-btn-wrapper')!);
        expect(screen.getByText('데이터가 없습니다')).toBeInTheDocument();
        await waitFor(() => expect(getTagPagination).toHaveBeenCalledWith('SYS.my_table', '', 1, 'NAME'));
        expect(callback).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps returned tag names and passes the selected value unchanged', async () => {
    (getTagPagination as jest.Mock).mockResolvedValue({ success: true, data: { rows: [[0, 'SQL_Tag_A']] } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const callback = jest.fn();
        const { container } = render(<TagSearchSelect pTable="SYS.my_table" pBlockOption={{ userName: 'SYS', tableInfo: [['NAME']] }} pCallback={callback} />);
        fireEvent.click(container.querySelector('.tag-search-select-open-btn-wrapper')!);
        fireEvent.click(await screen.findByText('SQL_Tag_A'));
        expect(callback).toHaveBeenCalledWith('SQL_Tag_A');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
