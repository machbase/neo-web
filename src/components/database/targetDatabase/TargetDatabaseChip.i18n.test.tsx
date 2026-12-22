import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { TargetDatabaseChip } from './TargetDatabaseChip';

it('keeps the database name and filter unchanged when changing language', async () => {
    const onChange = jest.fn();
    render(<TargetDatabaseChip sessionDatabase="MACHBASEDB" databases={[{ name: 'Factory_1', kind: 'ACTIVE', accessMode: 'READ_WRITE', mounted: false, readOnly: false, canUse: true, hasPrivilege: true }]} value={null} onChange={onChange} onOpen={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'MACHBASEDB' }));
    fireEvent.change(screen.getByPlaceholderText('Filter databases'), { target: { value: 'Factory' } });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByPlaceholderText('데이터베이스 검색')).toHaveValue('Factory');
        fireEvent.click(screen.getByText('Factory_1'));
        expect(onChange).toHaveBeenCalledWith('Factory_1');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('does not select an unavailable database after translation', async () => {
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        const onChange = jest.fn();
        render(<TargetDatabaseChip sessionDatabase="MACHBASEDB" databases={[{ name: 'ARCHIVE', kind: 'MOUNTED', accessMode: 'READ_ONLY', mounted: true, readOnly: true, canUse: false, hasPrivilege: true }]} value={null} onChange={onChange} onOpen={jest.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'MACHBASEDB' }));
        expect(screen.getByText('마운트됨 · 아직 대상으로 사용할 수 없음')).toBeInTheDocument();
        fireEvent.click(screen.getByText('ARCHIVE'));
        expect(onChange).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
