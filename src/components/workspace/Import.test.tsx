import { fireEvent, render, screen, within } from '@testing-library/react';
import { Import } from './Import';
import request from '@/api/core';
import { workspaceApi } from './api';

jest.mock('@/api/core', () => jest.fn());
jest.mock('./api', () => ({ workspaceApi: jest.fn() }));
jest.mock('@/utils', () => ({ getUserName: () => 'SYS', getId: () => 'board-id' }));
jest.mock('./workspace', () => ({ useWorkspace: () => ({ page: jest.fn(), open: jest.fn() }) }));
jest.mock('../newBoard/openFileContent', () => ({ IMPORT_FILE_ACCEPT: '.csv' }));
jest.mock('../chart', () => () => null);
jest.mock('@/design-system/components', () => ({ Toast: { error: jest.fn() } }));
jest.mock('./catalog', () => ({
    useTables: () => ({ tables: [], key: '', busy: false, error: '' }),
    useGrid: () => ({}),
    parseColumns: () => [],
}));
const start = async () => {
    const file = Object.assign(new File([], '2026-stations.csv'), { text: async () => 'id,site\nA1,West\nA2,East' });
    render(<Import info={{ page: 'import', file }} active />);
    fireEvent.click(await screen.findByRole('button', { name: 'Map and import' }));
    return screen.getByRole('combobox', { name: 'Destination' });
};
const load = () => screen.getByRole('button', { name: 'Load data' });
const choose = (to: string) =>
    fireEvent.change(screen.getByRole('combobox', { name: 'Destination' }), { target: { value: to } });

beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
        configurable: true,
        value: function (this: HTMLDialogElement) {
            this.open = true;
        },
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', {
        configurable: true,
        value: function (this: HTMLDialogElement) {
            this.open = false;
        },
    });
});
afterEach(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

test('mapping offers all five table types and Load data is shown before and after validation', async () => {
    const destination = await start();
    const options = within(destination)
        .getAllByRole('option')
        .map((el) => el.textContent);
    expect(options).toEqual([
        'New TAG table',
        'New LOG table',
        'New VOLATILE table',
        'New LOOKUP table',
        'New TRANSACTION table',
        'Append to a table',
    ]);
    choose('TRANSACTION');
    expect(load()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Validate rows' }));
    expect(screen.getByTestId('import-actions')).toHaveTextContent('2 valid · 0 invalid');
    expect(load()).toBeEnabled();
    fireEvent.click(load());
    expect(screen.getByRole('dialog')).toHaveTextContent('Create TRANSACTION table');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(request).not.toHaveBeenCalled();
    expect(workspaceApi).not.toHaveBeenCalled();
});
test('direct load only writes after confirmation and submits each mapped column once', async () => {
    await start();
    choose('LOOKUP');
    fireEvent.change(screen.getByLabelText('Role of ID'), { target: { value: 'data' } });
    expect(load()).toBeDisabled();
    expect(screen.getByTestId('import-actions')).toHaveTextContent('primary key');
    fireEvent.click(screen.getByLabelText('Generate ID automatically'));
    fireEvent.click(load());
    expect(request).not.toHaveBeenCalled();
    expect(workspaceApi).not.toHaveBeenCalled();
    (request as unknown as jest.Mock).mockResolvedValue({ success: true });
    jest.mocked(workspaceApi).mockResolvedValue({ errors: ['', ''] });
    fireEvent.click(screen.getByRole('button', { name: 'Load 2 rows' }));
    expect(await screen.findByText(/Import report/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    expect(workspaceApi).toHaveBeenCalledTimes(1);
    const { fields, rows } = JSON.parse(jest.mocked(workspaceApi).mock.calls[0][2] as string);
    expect(fields).toEqual(['ID', 'SITE']);
    expect(rows).toEqual([
        ['A1', 'West'],
        ['A2', 'East'],
    ]);
});
