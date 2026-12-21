import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import { getDetects, getCameraDetectObjects, updateEventRule } from '@/api/repository/mediaSvr';
import { EventsModal } from './eventsModal';

jest.mock('@/api/repository/mediaSvr', () => ({ getDetects: jest.fn(), getCameraDetectObjects: jest.fn(), createEventRule: jest.fn(), updateEventRule: jest.fn(), updateCameraDetectObjects: jest.fn() }));

it('translates rule controls while retaining the expression, name and record mode sent to the server', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
        jest.mocked(getCameraDetectObjects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
        jest.mocked(updateEventRule).mockResolvedValue({ success: true } as never);
        const success = jest.fn();
        render(<EventsModal isOpen onClose={jest.fn()} selectedCamera="CAM_01" baseUrl="http://server" onSuccess={success} editRule={{ id: 'RULE_ID', name: 'SQL 사용자', expression: 'person > 2', recordMode: 'ALL', enabled: true }} />);
        expect(screen.getByText('이벤트 규칙 편집')).toBeInTheDocument();
        expect(screen.getByDisplayValue('person > 2')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '이벤트 규칙 수정' }));
        await waitFor(() => expect(success).toHaveBeenCalled());
        expect(updateEventRule).toHaveBeenCalledWith('CAM_01', 'RULE_ID', { name: 'SQL 사용자', expression_text: 'person > 2', record_mode: 'ALL_MATCHES', enabled: true }, 'http://server');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates expression length validation on language change without changing the expression', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.clearAllMocks();
        jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
        jest.mocked(getCameraDetectObjects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
        render(<EventsModal isOpen onClose={jest.fn()} selectedCamera="CAM_01" />);
        const expression = 'x'.repeat(201);
        const input = screen.getAllByRole('textbox').at(-1)!;
        fireEvent.change(input, { target: { value: expression } });
        expect(screen.getByText(i18n.t('camera-event-rule.expression-length.error', { max: 200, current: 201 }))).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText(i18n.t('camera-event-rule.expression-length.error', { max: 200, current: 201 }))).toBeInTheDocument();
        expect(input).toHaveValue(expression);
        expect(updateEventRule).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('uses the active language for post-await toasts after a mid-request language switch', async () => {
    jest.clearAllMocks();
    jest.mocked(getDetects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
    jest.mocked(getCameraDetectObjects).mockResolvedValue({ success: true, data: { detect_objects: [] } } as never);
    let resolveUpdate!: (value: { success: boolean }) => void;
    jest.mocked(updateEventRule).mockImplementation(() => new Promise((resolve) => { resolveUpdate = resolve; }) as never);
    const toastSpy = jest.spyOn(Toast, 'success').mockImplementation(() => undefined as never);
    try {
        render(
            <EventsModal
                isOpen
                onClose={jest.fn()}
                selectedCamera="CAM_01"
                baseUrl="http://server"
                onSuccess={jest.fn()}
                editRule={{ id: 'RULE_ID', name: 'GateRule', expression: 'person > 2', recordMode: 'ALL', enabled: true }}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Update Event Rule' }));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { resolveUpdate({ success: true }); });
        await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(i18n.t('camera-event-rule.updated.success', { name: 'GateRule', lng: 'ko' }), { content: expect.anything() }));
    } finally {
        toastSpy.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
