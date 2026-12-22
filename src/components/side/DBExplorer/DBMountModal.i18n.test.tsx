import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { mountDB } from '@/api/repository/api';
import { DBMountModal } from './DBMountModal';

jest.mock('@/api/repository/api', () => ({ mountDB: jest.fn() }));

it('keeps the database name, path and server error unchanged in Korean', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    (mountDB as jest.Mock).mockResolvedValue({ success: false, data: { reason: 'MACHCLI-ERR-2840' } });
    render(<DBMountModal setIsOpen={jest.fn()} pRefresh={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: 'FACTORY_1' } });
    fireEvent.change(screen.getByLabelText('경로'), { target: { value: '/backup/A 1' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '확인' })); });
    expect(mountDB).toHaveBeenCalledWith('FACTORY_1', '/backup/A 1');
    expect(screen.getByText('MACHCLI-ERR-2840')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});
