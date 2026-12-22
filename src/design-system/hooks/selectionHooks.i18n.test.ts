
import i18n from '@/i18n';
import { act, renderHook } from '@testing-library/react';
import { useCombobox } from './useCombobox';
import { useDropdown } from './useDropdown';
import { useModal } from './useModal';

it('translates default hook labels and preserves caller-provided text and values', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const combo = renderHook(() => useCombobox({ options: [{ value: 'SQL', label: 'User SQL' }], value: 'SQL' }));
        const dropdown = renderHook(() => useDropdown({ options: [], placeholder: '사용자 SQL' }));
        const modal = renderHook(() => useModal({ isOpen: false, onClose: jest.fn() }));
        expect(combo.result.current.getInputProps().placeholder).toBe('옵션을 선택하세요');
        expect(combo.result.current.getInputProps().value).toBe('User SQL');
        expect(combo.result.current.getTriggerProps()['aria-label']).toBe('선택 목록 열기');
        expect(dropdown.result.current.placeholder).toBe('사용자 SQL');
        expect(modal.result.current.getCloseButtonProps()['aria-label']).toBe('대화상자 닫기');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
