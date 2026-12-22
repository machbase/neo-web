import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { AppIcon } from './AppIcon';

jest.mock('./GroupItemIcon', () => ({ GroupItemIcon: () => null }));
jest.mock('./TimerSwitch', () => ({ TimerSwitch: () => null }));

test('translates the shortcut tooltip while keeping the file name and path', async () => {
    const open = jest.fn();
    render(<AppIcon pItem={{ kind: 'file', ref: '/Plant A/query.sql', label: 'query.sql' }} pActive pOnOpen={open} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('open')).toHaveAttribute('title', 'query.sql 열기\n/Plant A/query.sql');
        fireEvent.click(screen.getByText('query.sql'));
        expect(open).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
