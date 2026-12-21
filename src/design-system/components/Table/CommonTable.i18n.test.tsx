import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import CommonTable from './CommonTable';

jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));
jest.mock('@/components/buttons/IconButton', () => ({ IconButton: ({ pToolTipFooter, onClick }: any) => <button onClick={onClick}>{pToolTipFooter}</button> }));
jest.mock('react-virtuoso', () => ({ TableVirtuoso: ({ fixedHeaderContent }: any) => <table><thead>{fixedHeaderContent()}</thead></table> }));

it.each([false, 1])('translates the query copy hint (virtualize=%s) without changing SQL', async (virtualize) => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const query = 'SELECT * FROM SYS.TAG WHERE NAME = \'sensor_1\'';
        render(<CommonTable data={{ columns: ['NAME'], rows: [['sensor_1']] }} showRowNumber helpText={query} virtualize={virtualize} />);
        fireEvent.click(screen.getByRole('button', { name: '쿼리를 복사하려면 클릭하세요' }));
        expect(ClipboardCopy).toHaveBeenCalledWith(query);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
