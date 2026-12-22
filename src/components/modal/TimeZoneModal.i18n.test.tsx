import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { TimeZoneModal } from './TimeZoneModal';

it('changes labels without changing the selected time format and timezone', async () => {
    await act(async () => { await i18n.changeLanguage('en'); });
    const onClose = jest.fn();
    render(<TimeZoneModal isOpen onClose={onClose} formatInitValue="2006-01-02" zoneInitValue="Asia/Seoul" />);
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('형식 및 시간대')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(onClose).toHaveBeenCalledWith({ timeFormat: '2006-01-02', timeZone: 'Asia/Seoul' });
    await act(async () => { await i18n.changeLanguage('en'); });
});
