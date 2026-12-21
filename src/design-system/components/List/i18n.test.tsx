import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import List from './index';

it('translates defaults and keeps caller messages and item identifiers unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onItemClick = jest.fn();
        const view = render(<List items={[]} onItemClick={onItemClick} isLoading />);
        expect(screen.getByText('불러오는 중...')).toBeInTheDocument();
        view.rerender(<List items={[]} onItemClick={onItemClick} />);
        expect(screen.getByText('데이터가 없습니다')).toBeInTheDocument();
        view.rerender(<List items={[]} onItemClick={onItemClick} emptyMessage="SQL: no-data" />);
        expect(screen.getByText('SQL: no-data')).toBeInTheDocument();
        view.rerender(<List items={[]} onItemClick={onItemClick} emptyMessage={null} />);
        expect(screen.queryByText('데이터가 없습니다')).not.toBeInTheDocument();
        view.rerender(<List items={[{ id: 'SQL_Tag', label: 'SQL_Tag' }]} onItemClick={onItemClick} />);
        fireEvent.click(screen.getByRole('button', { name: 'SQL_Tag' }));
        expect(onItemClick).toHaveBeenCalledWith('SQL_Tag');
        await act(async () => { await i18n.changeLanguage('en'); });
        view.rerender(<List items={[]} onItemClick={onItemClick} />);
        expect(screen.getByText('no-data')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
