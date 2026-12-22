import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import ArrayElementPickerModal from './ArrayElementPickerModal';

test('translates the picker and preserves selected array indexes and values', async () => {
    const confirm = jest.fn();
    render(<ArrayElementPickerModal tagName="Plant A" baseLabel="123" valueColumn="VALUE" metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} preview={[10, 20, 30]} initialSelected={[1]} onViewChange={jest.fn()} onConfirm={confirm} onClose={jest.fn()} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('배열 요소 선택')).toBeInTheDocument();
        expect(screen.getByText('20')).toBeInTheDocument();
        expect(screen.getAllByText('VALUE[1]')).toHaveLength(2);
        fireEvent.click(screen.getByText('자세히 보기'));
        expect(confirm).toHaveBeenCalledWith([1]);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
