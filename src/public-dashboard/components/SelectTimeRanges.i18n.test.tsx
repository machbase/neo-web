import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { SelectTimeRanges } from './SelectTimeRanges';
import { TIME_RANGE } from '../utils/constants';

test('translates preset labels while passing the unchanged time range to the caller', async () => {
    const onClick = jest.fn();
    render(<SelectTimeRanges onClick={onClick} />);
    expect(screen.getByText('Last 5 seconds')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByText('최근 5초'));
        expect(onClick).toHaveBeenCalledWith(TIME_RANGE[0][0]);
        expect(onClick.mock.calls[0][0].value).toEqual(TIME_RANGE[0][0].value);
        fireEvent.click(screen.getByText('데이터의 최근 5초'));
        expect(onClick).toHaveBeenLastCalledWith(TIME_RANGE[1][0]);
        for (const option of TIME_RANGE.flat()) expect(screen.queryByText(option.name)).toBeNull();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
