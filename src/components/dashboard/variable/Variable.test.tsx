// Variable editor (EDIT): a saved name is always wrapped as {{name}}, whatever else the edit changed.
// Covers: dsh-variable-edit-normalize-name, dsh-var-table-no-raw-json, dsh-var-table-row-edit-delete.
jest.mock('@/api/repository/api', () => ({ postFileList: jest.fn() }));
jest.mock('@/api/repository/workspaceDocs', () => ({ ...jest.requireActual('@/api/repository/workspaceDocs'), saveWorkspaceDoc: jest.fn() }));

import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTabById } from '@/features/tabs/runtime';
import { saveWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { Variable } from './index';

const BOARD_ID = 'board-1';

const OTHER_VARIABLE = {
    id: 'v2',
    label: 'UnitLabel',
    type: 'SELECT',
    key: '{{unit}}',
    use: { id: 'c', type: 'CSV', value: 'c' },
    valueList: [
        { id: 'c', type: 'CSV', value: 'c' },
        { id: 'f', type: 'CSV', value: 'f' },
    ],
};

const makeBoard = (aExtraVariables: any[] = []) => ({
    id: BOARD_ID,
    type: 'dsh',
    name: 'var.dsh',
    path: '',
    savedCode: false,
    dashboard: {
        title: 'var',
        timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' },
        distanceRange: { start: '', end: '' },
        panels: [],
        variables: [
            {
                id: 'v1',
                label: 'TagLabel',
                type: 'SELECT',
                key: '{{tag}}',
                use: { id: 'a', type: 'CSV', value: 'A' },
                valueList: [
                    { id: 'a', type: 'CSV', value: 'A' },
                    { id: 'b', type: 'CSV', value: 'B' },
                ],
            },
            ...aExtraVariables,
        ],
    },
});

const BoardVariable = () => {
    const board = useTabById(BOARD_ID);
    return <Variable pBoardInfo={board} pSetModal={jest.fn()} />;
};

const renderEditor = (aExtraVariables: any[] = []) => {
    render(
        <TabsTestRoot initialBoards={[makeBoard(aExtraVariables) as any]}>
            <BoardVariable />
        </TabsTestRoot>
    );
};

const openVariable = () => fireEvent.click(screen.getByText('TagLabel'));

const renameTo = (aName: string) => fireEvent.change(screen.getByDisplayValue('{{tag}}'), { target: { value: aName } });

const deleteValueRow = (aValue: string) => {
    const sRow = screen.getByDisplayValue(aValue).closest('div:has(button)') as HTMLElement;
    fireEvent.click(within(sRow).getAllByRole('button')[0]);
};

describe('variable editor saves a normalized name', () => {
    it('wraps a renamed variable as {{name}}', () => {
        renderEditor();
        openVariable();
        renameTo('tag2');
        fireEvent.click(screen.getByText('Save'));

        expect(screen.getByText('{{tag2}}')).toBeInTheDocument();
    });

    it('wraps a renamed variable as {{name}} after its selected value is deleted', () => {
        renderEditor();
        openVariable();
        deleteValueRow('A');
        renameTo('tag2');
        fireEvent.click(screen.getByText('Save'));

        expect(screen.getByText('{{tag2}}')).toBeInTheDocument();
        expect(screen.queryByText('tag2')).not.toBeInTheDocument();
    });
});

it.each([
    ['is saved with the document of My workspace it is in', { templateKey: 'workspace:d1@4' }, 1],
    ['is kept in a dashboard that is not saved anywhere yet', {}, 0],
])('a variable %s', async (_name, aBoard, aTimes) => {
    jest.mocked(saveWorkspaceDoc).mockClear().mockResolvedValue({ ok: false, cause: 'failed', reason: '' });
    render(
        <TabsTestRoot initialBoards={[{ ...makeBoard(), ...aBoard } as any]}>
            <BoardVariable />
        </TabsTestRoot>
    );
    openVariable();
    renameTo('tag2');
    await act(async () => void fireEvent.click(screen.getByText('Save')));
    expect(saveWorkspaceDoc).toHaveBeenCalledTimes(aTimes);
    if (aTimes) expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 4 }), expect.stringContaining('{{tag2}}'));
});

describe('variable table', () => {
    it('shows label, name, and values only', () => {
        renderEditor();
        const sRow = screen.getByTestId('variable-v1');

        const sDataCells = Array.from(sRow.querySelectorAll('td')).filter((aCell) => !aCell.classList.contains('action'));
        expect(sDataCells.map((aCell) => aCell.textContent)).toEqual(['TagLabel', '{{tag}}', 'A, B']);
        expect(sRow).not.toHaveTextContent('valueList');
    });

    it('opens the variable of the clicked row', () => {
        renderEditor([OTHER_VARIABLE]);
        fireEvent.click(screen.getByText('UnitLabel'));

        expect(screen.getByDisplayValue('{{unit}}')).toBeInTheDocument();
        expect(screen.getByDisplayValue('f')).toBeInTheDocument();
    });

    it('deletes only the variable of its row', () => {
        renderEditor([OTHER_VARIABLE]);
        fireEvent.click(within(screen.getByTestId('variable-v2')).getByTestId('delete'));

        expect(screen.queryByTestId('variable-v2')).not.toBeInTheDocument();
        expect(screen.getByTestId('variable-v1')).toHaveTextContent('{{tag}}');
    });
});

// #1566 (F-112): Import asks first, reports what it left out, and leaves saving to the board's Save.
describe('variable CSV import', () => {
    const { postFileList } = jest.requireMock('@/api/repository/api');
    const importCsv = (aText: string) => {
        const sFile = new File([aText], 'vars.csv', { type: 'text/csv' });
        fireEvent.change(screen.getByTestId('import-input'), { target: { files: [sFile] } });
    };
    const CSV = 'LABEL,VARIABLE NAME,VALUES\nCity,{{city}},"""Seoul, Korea"",Busan"\nEmpty,{{empty}},\n';

    beforeEach(() => postFileList.mockClear());

    it('keeps a pending import and its raw CSV contents across language changes', async () => {
        renderEditor([OTHER_VARIABLE]);
        importCsv(CSV);
        const dialog = await screen.findByTestId('variable-import-dialog');
        try {
            for (const language of ['en', 'ko', 'en']) {
                await act(async () => { await i18n.changeLanguage(language); });
                const ko = language === 'ko';
                expect(dialog).toHaveTextContent(ko ? '변수 가져오기' : 'Import variables');
                expect(dialog).toHaveTextContent('City {{city}}: "Seoul, Korea", "Busan"');
                expect(within(dialog).getByTestId('skipped')).toHaveTextContent(ko ? '3행 (Empty)' : 'row 3 (Empty)');
                expect(within(dialog).getByTestId('replace')).toHaveTextContent(ko ? '교체' : 'Replace');
                expect(within(dialog).getByTestId('merge')).toHaveTextContent(ko ? '병합' : 'Merge');
                expect(within(dialog).getByTestId('cancel')).toHaveTextContent(ko ? '취소' : 'Cancel');
                expect(screen.getByTestId('variable-v1')).toHaveTextContent('{{tag}}');
            }
            fireEvent.click(within(dialog).getByTestId('merge'));
            expect(screen.getByText('{{city}}')).toBeInTheDocument();
            expect(screen.getByTestId('variable-v2')).toHaveTextContent('{{unit}}');
            expect(postFileList).not.toHaveBeenCalled();
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    it.each([
        ['label,variable name,values\n', '첫 행은 내보낸 파일과 같이 LABEL,VARIABLE NAME,VALUES여야 합니다.'],
        ['LABEL,VARIABLE NAME,VALUES\n', '파일에 가져올 변수가 없습니다.'],
        ['LABEL,VARIABLE NAME,VALUES\n\nEmpty,{{empty}},\n', '3행 (Empty)'],
    ])('reports an unusable CSV in Korean without replacing data (%s)', async (csv, reason) => {
        const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            renderEditor();
            importCsv(csv);
            await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining(reason), { content: expect.anything(), testId: 'variable-import-toast' }));
            expect(screen.queryByTestId('variable-import-dialog')).not.toBeInTheDocument();
            expect(screen.getByTestId('variable-v1')).toHaveTextContent('{{tag}}');
            expect(postFileList).not.toHaveBeenCalled();
        } finally {
            error.mockRestore();
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    it('changes nothing until Replace or Merge is chosen, and Cancel keeps the board', async () => {
        renderEditor([OTHER_VARIABLE]);
        importCsv(CSV);
        const sDialog = await screen.findByTestId('variable-import-dialog');
        expect(sDialog).toHaveTextContent('"Seoul, Korea", "Busan"');
        expect(within(sDialog).getByTestId('skipped')).toHaveTextContent('row 3 (Empty)');
        expect(screen.getByTestId('variable-v1')).toBeInTheDocument();
        fireEvent.click(within(sDialog).getByTestId('cancel'));
        expect(screen.queryByTestId('variable-import-dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('variable-v1')).toBeInTheDocument();
        expect(screen.getByTestId('variable-v2')).toBeInTheDocument();
    });

    it('Replace swaps the variables without writing the file', async () => {
        renderEditor([OTHER_VARIABLE]);
        importCsv(CSV);
        fireEvent.click(within(await screen.findByTestId('variable-import-dialog')).getByTestId('replace'));
        expect(screen.queryByTestId('variable-v1')).not.toBeInTheDocument();
        expect(screen.getByText('{{city}}')).toBeInTheDocument();
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('Merge keeps the board variables and adds the new ones', async () => {
        renderEditor([OTHER_VARIABLE]);
        importCsv(CSV);
        fireEvent.click(within(await screen.findByTestId('variable-import-dialog')).getByTestId('merge'));
        expect(screen.getByTestId('variable-v1')).toBeInTheDocument();
        expect(screen.getByTestId('variable-v2')).toBeInTheDocument();
        expect(screen.getByText('{{city}}')).toBeInTheDocument();
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('a file with another header opens no dialog and changes nothing', async () => {
        renderEditor();
        importCsv('label,variable name,values\nCity,{{city}},"Seoul"\n');
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByTestId('variable-import-dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('variable-v1')).toBeInTheDocument();
    });
});

it('translates table headings without changing variable data', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        renderEditor();
        expect(screen.getByRole('columnheader', { name: '표시 이름' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: '변수 이름' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: '값' })).toBeInTheDocument();
        expect(screen.getByTestId('variable-v1')).toHaveTextContent('{{tag}}');
        expect(screen.getByTestId('variable-v1')).toHaveTextContent('A, B');
        openVariable();
        renameTo('tag2');
        fireEvent.click(screen.getByTestId('save'));
        expect(screen.getByTestId('variable-v1')).toHaveTextContent('{{tag2}}');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates the example caption while retaining variable syntax and editable data', async () => {
    renderEditor();
    try {
        openVariable();
        expect(screen.getByText('ex) {{VARIABLE_NAME}}')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('예: {{VARIABLE_NAME}}')).toBeInTheDocument();
        expect(screen.getByDisplayValue('{{tag}}')).toBeInTheDocument();
        expect(screen.getByDisplayValue('TagLabel')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('ex) {{VARIABLE_NAME}}')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
