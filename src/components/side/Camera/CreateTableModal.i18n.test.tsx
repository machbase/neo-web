import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { createTable } from '@/api/repository/mediaSvr';
import { CreateTableModal } from './CreateTableModal';

jest.mock('@/api/repository/mediaSvr', () => ({ createTable: jest.fn() }));

it('translates the form while sending the unchanged table name and server address', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(createTable).mockResolvedValue({ success: true, data: { created: true } } as never);
        const created = jest.fn(); const close = jest.fn();
        render(<CreateTableModal isOpen onClose={close} onCreated={created} baseUrl="http://server" />);
        fireEvent.change(screen.getByLabelText('테이블 이름'), { target: { value: '  CAM_SQL  ' } });
        fireEvent.click(screen.getByRole('button', { name: '만들기' }));
        await waitFor(() => expect(created).toHaveBeenCalledWith('CAM_SQL'));
        expect(createTable).toHaveBeenCalledWith({ table_name: 'CAM_SQL' }, 'http://server');
        expect(close).toHaveBeenCalledWith(true);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('shows the server error unchanged in Korean', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(createTable).mockResolvedValue({ success: false, reason: 'Server: SQL ERROR' } as never);
        render(<CreateTableModal isOpen onClose={jest.fn()} onCreated={jest.fn()} />);
        fireEvent.change(screen.getByLabelText('테이블 이름'), { target: { value: 'CAM' } });
        fireEvent.click(screen.getByRole('button', { name: '만들기' }));
        expect(await screen.findByText('Server: SQL ERROR')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates a local error on language change without translating a server error', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(createTable).mockResolvedValueOnce({ success: false } as never);
        jest.mocked(createTable).mockResolvedValueOnce({ success: false, reason: 'Failed to create table' } as never);
        render(<CreateTableModal isOpen onClose={jest.fn()} onCreated={jest.fn()} />);
        fireEvent.change(screen.getByLabelText('테이블 이름'), { target: { value: 'CAM_SQL' } });
        fireEvent.click(screen.getByRole('button', { name: '만들기' }));
        expect(await screen.findByText(i18n.t('camera-controls.failed.error'))).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText(i18n.t('camera-controls.failed.error'))).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Create' }));
        expect(await screen.findByText('Failed to create table')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('Failed to create table')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
