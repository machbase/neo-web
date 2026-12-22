import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { VirtuosoMockContext } from 'react-virtuoso';
import i18n from '@/i18n';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import CommonTable from './CommonTable';

jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));
jest.mock('@/components/buttons/IconButton', () => ({ IconButton: ({ pToolTipFooter, onClick }: any) => <button onClick={onClick}>{pToolTipFooter}</button> }));

// Supply only the dimensions missing in jsdom. Virtuoso must mount the actual table and rows.
const viewport = { viewportHeight: 300, itemHeight: 30 };
const changeLanguage = (code: string) => act(async () => { await i18n.changeLanguage(code); });

afterEach(async () => {
    window.getSelection()?.removeAllRanges();
    await changeLanguage('en');
    jest.clearAllMocks();
});

it.each([false, 1])('translates the query copy hint (virtualize=%s) without changing SQL', async (virtualize) => {
    const query = 'SELECT * FROM SYS.TAG WHERE NAME = \'sensor_1\'';
    render(
        <VirtuosoMockContext.Provider value={viewport}>
            <CommonTable data={{ columns: ['NAME'], rows: [['sensor_1']] }} showRowNumber helpText={query} virtualize={virtualize} />
        </VirtuosoMockContext.Provider>
    );
    await changeLanguage('ko');
    fireEvent.click(screen.getByRole('button', { name: '쿼리를 복사하려면 클릭하세요' }));
    expect(ClipboardCopy).toHaveBeenCalledWith(query);
});

describe.each([49, 50])('language changes with %i result rows', (count) => {
    const data = { columns: ['CITY'], rows: Array.from({ length: count }, (_, i) => ['Seoul ' + i]) };
    const renderResult = async () => {
        render(
            <VirtuosoMockContext.Provider value={viewport}>
                <CommonTable data={data} showCopyButton />
            </VirtuosoMockContext.Provider>
        );
        return screen.findByText('Seoul 0');
    };

    it('keeps the selected text in the same cell', async () => {
        const cell = await renderResult();
        const range = document.createRange();
        range.selectNodeContents(cell);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        expect(selection.toString()).toBe('Seoul 0');

        await changeLanguage('ko');
        expect(selection.toString()).toBe('Seoul 0');
        expect(screen.getByText('Seoul 0')).toBe(cell);
    });

    it('keeps keyboard focus and copies the original value once', async () => {
        const cell = await renderResult();
        const copy = within(cell.closest('td')!).getByRole('button');
        copy.focus();
        expect(copy).toHaveFocus();

        await changeLanguage('ja');
        expect(copy).toHaveFocus();
        expect(ClipboardCopy).not.toHaveBeenCalled();
        fireEvent.click(copy);
        expect(ClipboardCopy).toHaveBeenCalledTimes(1);
        expect(ClipboardCopy).toHaveBeenCalledWith('Seoul 0');
    });
});

it('keeps virtual rows mounted while applying the latest widths and selection handler', async () => {
    const data = { columns: ['CITY'], rows: [['Seoul'], ['Busan']] };
    const first = jest.fn();
    const next = jest.fn();
    const table = (scrollX: boolean, onRowSelect: (row: string[]) => void) => (
        <VirtuosoMockContext.Provider value={viewport}>
            <CommonTable data={data} virtualize={1} activeRow scrollX={scrollX} onRowSelect={onRowSelect} getRowTestId={row => row[0]} />
        </VirtuosoMockContext.Provider>
    );
    const { rerender } = render(table(true, first));
    const row = await screen.findByTestId('Busan');
    expect(row).toHaveClass('dark-odd');
    expect(row.closest('table')).toHaveStyle({ width: 'auto' });
    await changeLanguage('zh');
    rerender(table(false, next));
    expect(screen.getByTestId('Busan')).toBe(row);
    expect(row.closest('table')).toHaveStyle({ tableLayout: 'fixed', width: '100%' });
    fireEvent.click(row);
    expect(row).toHaveClass('active-row');
    expect(first).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(data.rows[1]);
});
