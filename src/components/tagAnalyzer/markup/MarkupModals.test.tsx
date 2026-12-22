import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { EditAnnotationModal, EditHighlightModal } from './MarkupModals';

it('translates annotation controls while keeping the series key, text and axis value', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onChange = jest.fn();
        render(<EditAnnotationModal session={{ kind: 'create', position: { x: 0, y: 0 }, timestamp: 42, seriesKey: 'TAG_A' }} annotations={[]} annotationSeriesList={[{ key: 'TAG_A', label: '사용자 TAG' }]} onChange={onChange} onClose={jest.fn()} isNumericXAxis />);
        expect(screen.getByText('주석 편집')).toBeInTheDocument();
        expect(screen.getByLabelText('축 값')).toHaveValue('42');
        fireEvent.change(screen.getByLabelText('텍스트'), { target: { value: 'SQL note' } });
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ seriesKey: 'TAG_A', text: 'SQL note', timeRange: { start: 42, end: 42 }, clip: true })]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates highlight validation without applying invalid or equal bounds', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onChange = jest.fn();
        render(<EditHighlightModal session={{ kind: 'create', position: { x: 0, y: 0 }, initialHighlight: { text: '사용자 이름', timeRange: { start: 1, end: 2 }, fillColor: '#fdb532', textColor: '#fdb532' } }} highlights={[]} onChange={onChange} onClose={jest.fn()} isNumericXAxis />);
        expect(screen.getByText('강조 영역 만들기')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('끝 값'), { target: { value: '1' } });
        expect(screen.getByText('시작 값과 끝 값은 달라야 합니다.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '적용' })).toBeDisabled();
        expect(onChange).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
