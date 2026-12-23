import { testFile } from './import/testFile';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { insertRows, readStageBytes, readStageRows } from '@/api/repository/importData';
import { listCatalogTables, readSchema } from '@/api/repository/catalog';
import { countStageRows, listStageEntries, listStageFiles, readStageHead } from '@/api/repository/stages';
import { NoAnswerError, runStatement, StatementError } from '@/api/repository/sysTable';
import i18n from '@/i18n';
import { gImportStageFiles } from '@/recoil/stages';
import { useSetRecoilState } from 'recoil';
import { getImport, resetImport, setReading, type LoadState } from './import/importStore';
import { LoadStep } from './import/LoadStep';
import { ImportScreen } from './ImportScreen';

jest.mock('@/api/repository/importData');
jest.mock('@/api/repository/catalog');
jest.mock('@/api/repository/stages', () => ({
    ...jest.requireActual('@/api/repository/stages'),
    listStageFiles: jest.fn(),
    listStageEntries: jest.fn(),
    readStageHead: jest.fn(),
    countStageRows: jest.fn(),
}));
jest.mock('@/api/repository/sysTable', () => ({ ...jest.requireActual('@/api/repository/sysTable'), runStatement: jest.fn() }));
jest.mock('@/api/repository/currentDatabase', () => ({
    ensureCurrentDatabase: jest.fn(async () => {}),
    refreshDatabases: jest.fn(async () => {}),
    verifyDatabases: jest.fn(async () => {}),
    getCurrentDatabaseName: () => 'MACHBASEDB',
    isDatabaseWritable: () => true,
}));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: () => 'sys' }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: ({ text }: any) => <pre data-testid="sql">{text}</pre> }));

const mock = (aFunction: unknown) => aFunction as jest.Mock;
const TABLE = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'CODES', id: '7', kind: 'LOOKUP', readable: true };
const COLUMNS = [
    { name: 'CODE', type: 'LONG', flag: 0x00400000, role: 'Primary key', numeric: true, meta: false },
    { name: 'LABEL', type: 'VARCHAR(4)', flag: 0, role: '', numeric: false, meta: false },
];
const click = async (aId: string) => {
    await act(async () => {
        fireEvent.click(screen.getByTestId(aId));
    });
};
const message = () => screen.getByTestId('import-message').textContent;
const enabled = (aId: string) => waitFor(() => expect(screen.getByTestId(aId)).toBeEnabled());
const choose = async (...aFiles: File[]) => {
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: aFiles } });
    await enabled('import-next');
};
const pickTable = async (aName = /CODES/) => {
    await click('import-next');
    const sPick = screen.getByTestId('import-table-pick');
    fireEvent.click(sPick);
    if (sPick instanceof HTMLInputElement) fireEvent.focus(sPick);
    fireEvent.click(await screen.findByRole('option', { name: aName }));
    await enabled('import-next');
};
const checkCodes = async (...aFiles: File[]) => {
    await choose(...aFiles);
    await pickTable();
    await click('import-next');
    await enabled('import-load');
};

const hand: { over: (aFiles: { stage: string; path: string }[]) => void } = { over: () => {} };
/** Another screen, handing files over. */
const Hand = () => {
    hand.over = useSetRecoilState(gImportStageFiles);
    return null;
};

const CODES = 'code,label\n1,one\n2,too long\n3,\n,x\n4,four\n';
const VALID_CODES = 'code,label\n1,one\n2,two\n';

// ---------- a stage ----------

const stageFile = (path: string, aText: string, stage = 'SYS.PLC') => ({
    stage,
    path,
    size: aText.length,
    modified: 5,
    format: path.endsWith('parquet') ? 'Parquet' : 'CSV',
    text: aText,
});
const listStage = (...aFiles: ReturnType<typeof stageFile>[]) => {
    mock(listStageFiles).mockResolvedValue({ ok: true, data: { files: aFiles, unread: [], cut: [] } });
    mock(listStageEntries).mockResolvedValue({ ok: true, data: { files: aFiles, isCut: false } });
    mock(readStageBytes).mockImplementation(async function* ({ path }: { path: string }) {
        const sText = aFiles.find((aFile) => aFile.path === path)!.text;
        yield { data: new TextEncoder().encode(sText), end: sText.length, size: sText.length };
    });
};
const pickStage = async (...aPaths: string[]) => {
    await click('import-choose-stage');
    for (const sPath of aPaths) fireEvent.click(await screen.findByTestId(`import-stage-list-SYS.PLC/${sPath}`));
    await click('import-stage-confirm');
};

beforeEach(async () => {
    jest.resetAllMocks();
    act(resetImport);
    mock(listCatalogTables).mockResolvedValue([TABLE]);
    mock(readSchema).mockResolvedValue({ columns: COLUMNS, indexes: [] });
    mock(insertRows).mockResolvedValue([]);
    mock(runStatement).mockResolvedValue(undefined);
    listStage(stageFile('b/codes.csv', CODES), stageFile('b/more.csv', CODES), stageFile('b/press.parquet', 'PAR1'));
    render(
        <TabsTestRoot initialBoards={[]}>
            <Hand />
            <ImportScreen />
        </TabsTestRoot>,
    );
});

it('checks a file against a table, loads the good rows, and says which are left out', async () => {
    await choose(testFile('codes.csv', CODES));
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    expect(screen.getByTestId('import-load')).toHaveTextContent('Load 3 rows into CODES');
    expect(screen.getByTestId('import-problems')).toHaveTextContent('Longer than 4 bytes');
    expect(screen.getByTestId('import-problems')).toHaveTextContent('Empty, but it is the primary key');
    expect(insertRows).not.toHaveBeenCalled();
    mock(insertRows).mockResolvedValue([[2, 'The key already exists']]);
    await click('import-load');
    await enabled('import-open-table');
    expect(mock(insertRows).mock.calls).toEqual([
        [
            {
                path: 'MACHBASEDB.SYS.CODES',
                columns: [
                    { sql: 'CODE', isTime: false },
                    { sql: 'LABEL', isTime: false },
                ],
            },
            [
                ['1', 'one'],
                ['3', null],
                ['4', 'four'],
            ],
        ],
    ]);
    expect(message()).toBe('Saved 2 rows to CODES.');
    expect(screen.getByTestId('import-problems')).toHaveTextContent('Left out: 3 rows');
});

it('follows the language with what is already found, and leaves the words of the server alone', async () => {
    await choose(testFile('language.csv', CODES));
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    mock(insertRows).mockResolvedValue([[2, 'The key already exists']]);
    try {
        await act(async () => void (await i18n.changeLanguage('ko')));
        expect(screen.getByTestId('import-load')).toHaveTextContent('CODES에 3행 적재');
        expect(screen.getByTestId('import-problems')).toHaveTextContent('4바이트를 넘음');
        expect(screen.getByTestId('import-problems')).toHaveTextContent('비어 있음 (필수 값: 기본 키)');
        await click('import-load');
        await enabled('import-open-table');
        expect(message()).toBe('CODES 테이블에 2행을 저장했습니다.');
        expect(screen.getByTestId('import-problems')).toHaveTextContent('The key already exists');
    } finally {
        await act(async () => void (await i18n.changeLanguage('en')));
    }
});

it('asks about duplicate rows only when appending the same file to the same table', async () => {
    const load = async () => {
        await choose(testFile('again.csv', CODES));
        await pickTable();
        await click('import-next');
        await screen.findByTestId('import-load');
    };
    await load();
    await click('import-load');
    await enabled('import-another');
    await click('import-another');
    await load();
    expect(screen.getByTestId('import-loaded-before')).toHaveTextContent('again.csv was loaded into CODES');
    expect(screen.getByTestId('import-load')).toBeDisabled();
    await click('import-write-mode-replace');
    expect(screen.queryByTestId('import-loaded-before')).toBeNull();
    expect(screen.getByTestId('import-load')).toBeDisabled();
    await click('import-replace-confirm');
    expect(screen.getByTestId('import-load')).toBeEnabled();
    await click('import-write-mode-append');
    expect(screen.getByTestId('import-load')).toBeDisabled();
    await click('import-load-again');
    expect(screen.getByTestId('import-load')).toBeEnabled();
});

it('uses the selected zone for a custom time pattern without repeating the picker on the check step', async () => {
    mock(readSchema).mockResolvedValue({ columns: [COLUMNS[0], { ...COLUMNS[1], type: 'DATETIME' }], indexes: [] });
    await choose(testFile('times.csv', 'code,label\n1,12/21/2026 10:00:00\n'));
    act(() => setReading({ timeFormat: 'custom', customTimePattern: 'MM/DD/YYYY HH:mm:ss', timeZone: 'America/New_York' }));
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    expect(screen.queryByTestId('import-time-reading')).toBeNull();
    expect(screen.queryByTestId('import-time-change')).toBeNull();
    await click('import-load');
    await enabled('import-open-table');
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['1', '1797865200000000000']]);
});

it('blocks loading invalid rows on abort and allows the good rows on skip', async () => {
    await checkCodes(testFile('invalid.csv', CODES));
    expect(screen.getByTestId('import-error-policy-skip')).toHaveAttribute('aria-pressed', 'true');
    await click('import-error-policy-abort');
    expect(screen.getByTestId('import-load')).toBeDisabled();
    expect(message()).toBe(i18n.t('workspace.import.result.abort-blocked.message', { rows: '2 rows' }));
    await click('import-error-policy-skip');
    expect(screen.getByTestId('import-load')).toBeEnabled();
    expect(message()).toBe(i18n.t('workspace.import.result.undo.message'));
    expect(insertRows).not.toHaveBeenCalled();
    expect(runStatement).not.toHaveBeenCalled();
});

it('stops on a single refused row under abort, reports the saved row and leaves the next file unsent', async () => {
    await checkCodes(testFile('first.csv', VALID_CODES), testFile('second.csv', 'code,label\n3,more\n'));
    await click('import-error-policy-abort');
    mock(insertRows).mockResolvedValueOnce([[1, 'The key already exists']]);
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.aborted.body'));
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.refused.body'));
    expect(sOutcome).toHaveTextContent('1 row is saved in CODES.');
    expect(sOutcome).toHaveTextContent('The key already exists');
    expect(insertRows).toHaveBeenCalledTimes(1);
    expect(mock(insertRows).mock.calls[0][1]).toEqual([
        ['1', 'one'],
        ['2', 'two'],
    ]);
    expect(runStatement).not.toHaveBeenCalled();
});

const replaceCodes = async (aFile: string) => {
    await checkCodes(testFile(aFile, VALID_CODES));
    await click('import-write-mode-replace');
    await click('import-replace-confirm');
    await enabled('import-load');
};

it('requires fresh confirmation for replace and waits for DELETE FROM to finish before sending rows', async () => {
    await checkCodes(testFile('replace.csv', VALID_CODES));
    expect(screen.getByTestId('import-write-mode-append')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(i18n.t('workspace.import.result.table.hint', { table: 'CODES' }))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('workspace.import.result.replace-table.hint', { table: 'CODES' }))).toBeNull();
    expect(screen.queryByTestId('import-replace-warning')).toBeNull();
    await click('import-write-mode-replace');
    expect(screen.getByText(i18n.t('workspace.import.result.replace-table.hint', { table: 'CODES' }))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('workspace.import.result.table.hint', { table: 'CODES' }))).toBeNull();
    const sWarning = screen.getByTestId('import-replace-warning');
    expect(sWarning).toHaveAttribute('role', 'alert');
    expect(sWarning).toHaveTextContent(i18n.t('workspace.import.replace.warning.body', { table: 'CODES' }));
    expect(sWarning).toHaveTextContent('DELETE FROM CODES');
    expect(screen.getByTestId('import-replace-confirm')).toHaveAccessibleName(i18n.t('workspace.import.replace.confirm.label', { table: 'CODES' }));
    expect(message()).toBe(i18n.t('workspace.import.result.replace-confirm.message', { table: 'CODES' }));
    expect(screen.getByTestId('import-load')).toBeDisabled();
    await click('import-replace-confirm');
    expect(screen.getByTestId('import-load')).toBeEnabled();
    await click('import-write-mode-append');
    expect(screen.getByText(i18n.t('workspace.import.result.table.hint', { table: 'CODES' }))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('workspace.import.result.replace-table.hint', { table: 'CODES' }))).toBeNull();
    expect(screen.queryByTestId('import-replace-confirm')).toBeNull();
    await click('import-write-mode-replace');
    expect(screen.getByText(i18n.t('workspace.import.result.replace-table.hint', { table: 'CODES' }))).toBeInTheDocument();
    expect(screen.getByTestId('import-replace-confirm')).not.toBeChecked();
    expect(screen.getByTestId('import-load')).toBeDisabled();
    await click('import-replace-confirm');
    expect(runStatement).not.toHaveBeenCalled();

    let finishClear!: () => void;
    const sClearing = new Promise<void>((aResolve) => {
        finishClear = aResolve;
    });
    mock(runStatement).mockReturnValueOnce(sClearing);
    await click('import-load');
    expect(runStatement).toHaveBeenCalledWith('DELETE FROM MACHBASEDB.SYS.CODES');
    expect(screen.getByTestId('import-result')).toHaveAttribute('data-status', 'clearing');
    expect(message()).toBe(i18n.t('workspace.import.load.clearing.message', { table: 'CODES' }));
    expect(screen.getByTestId('import-stop')).toBeDisabled();
    expect(screen.queryByTestId('import-continue')).toBeNull();
    expect(screen.queryByTestId('import-another')).toBeNull();
    expect(insertRows).not.toHaveBeenCalled();
    await act(async () => finishClear());
    await waitFor(() => expect(message()).toBe('Saved 2 rows to CODES.'));
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).toHaveBeenCalledTimes(1);
});

it.each([
    { database: 'MACHBASEDB', name: 'CODES', display: 'OPS.CODES', sql: 'DELETE FROM MACHBASEDB.OPS.CODES' },
    { database: 'FACTORY', name: 'ORDER', display: 'FACTORY.OPS.ORDER', sql: 'DELETE FROM FACTORY.OPS."ORDER"' },
])('identifies $display in the replace warning, confirmation and load result', async ({ database, name, display, sql }) => {
    mock(listCatalogTables).mockResolvedValue([{ ...TABLE, database, user: 'OPS', name }]);
    await choose(testFile('other-owner.csv', VALID_CODES));
    await pickTable(new RegExp(name));
    await click('import-next');
    await enabled('import-load');
    await click('import-write-mode-replace');
    const sWarning = screen.getByTestId('import-replace-warning');
    expect(sWarning).toHaveTextContent(i18n.t('workspace.import.replace.warning.body', { table: display }));
    expect(sWarning.querySelector('code')?.textContent).toBe(sql);
    expect(screen.getByTestId('import-replace-confirm')).toHaveAccessibleName(i18n.t('workspace.import.replace.confirm.label', { table: display }));
    expect(message()).toBe(i18n.t('workspace.import.result.replace-confirm.message', { table: display }));
    expect(screen.getByTestId('import-load')).toHaveTextContent(`Load 2 rows into ${display}`);
    await click('import-replace-confirm');
    await click('import-load');
    await enabled('import-open-table');
    expect(runStatement).toHaveBeenCalledWith(sql);
    expect(screen.getByText(display, { selector: 'dd' })).toBeInTheDocument();
    expect(message()).toBe(i18n.t('workspace.import.load.done.message', { rows: '2 rows', table: display }));
});

it('offers back and retry after a refused clear and inserts only after the retry succeeds', async () => {
    await replaceCodes('retry-clear.csv');
    mock(runStatement).mockRejectedValueOnce(new StatementError('no delete privilege'));
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.not-cleared.body', { table: 'CODES' }));
    expect(sOutcome).toHaveTextContent('no delete privilege');
    expect(message()).toBe(i18n.t('workspace.import.load.not-cleared.message'));
    expect(screen.getByTestId('import-back')).toBeEnabled();
    expect(screen.getByTestId('import-continue')).toHaveTextContent('Try again');
    expect(insertRows).not.toHaveBeenCalled();
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 2 rows to CODES.'));
    expect(mock(runStatement).mock.calls).toEqual([['DELETE FROM MACHBASEDB.SYS.CODES'], ['DELETE FROM MACHBASEDB.SYS.CODES']]);
    expect(insertRows).toHaveBeenCalledTimes(1);
});

it('hides back and reports uncertainty when the server does not answer the clear', async () => {
    await replaceCodes('unknown-clear.csv');
    mock(runStatement).mockRejectedValueOnce(new NoAnswerError('Network Error'));
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.unknown-clear.body', { table: 'CODES' }));
    expect(sOutcome).toHaveTextContent('Network Error');
    expect(message()).toBe(i18n.t('workspace.import.load.unknown-clear.message'));
    expect(screen.queryByTestId('import-back')).toBeNull();
    expect(screen.getByTestId('import-continue')).toHaveTextContent('Continue');
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).not.toHaveBeenCalled();
});

const replaceStageCodes = async (path: string) => {
    mock(listCatalogTables).mockResolvedValue([{ ...TABLE, user: 'OPS' }]);
    listStage(stageFile(path, VALID_CODES));
    await pickStage(path);
    await enabled('import-next');
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    await click('import-write-mode-replace');
    await click('import-replace-confirm');
};

it('warns that retry will clear the table when stage verification fails before the delete', async () => {
    await replaceStageCodes('b/before-delete.csv');
    mock(listStageEntries).mockResolvedValueOnce({ ok: false, reason: 'stage offline' });
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent('stage offline');
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.not-cleared.body', { table: 'OPS.CODES' }));
    expect(runStatement).not.toHaveBeenCalled();
    expect(insertRows).not.toHaveBeenCalled();
    expect(message()).toBe(i18n.t('workspace.import.load.not-cleared.message'));
    expect(screen.getByTestId('import-continue')).toHaveTextContent(i18n.t('new-board.try-again.label'));
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 2 rows to OPS.CODES.'));
    expect(runStatement).toHaveBeenCalledWith('DELETE FROM MACHBASEDB.OPS.CODES');
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).toHaveBeenCalledTimes(1);
});

it('keeps the unanswered delete warning when a retry cannot read the stage', async () => {
    await replaceStageCodes('b/retry.csv');
    mock(runStatement).mockRejectedValueOnce(new NoAnswerError('Network Error'));
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('Network Error');

    mock(listStageEntries).mockResolvedValueOnce({ ok: false, reason: 'stage offline' });
    await click('import-continue');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent('stage offline');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.unknown-clear.body', { table: 'OPS.CODES' }));
    expect(message()).toBe(i18n.t('workspace.import.load.unknown-clear.message'));
    expect(screen.queryByTestId('import-back')).toBeNull();
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).not.toHaveBeenCalled();
});

const renderTableFailure = (cause: 'table-check' | 'table-changed', cleared: LoadState['cleared'], hasUnknownRows = false) => {
    const table = TABLE.name;
    const file = testFile('codes.csv', VALID_CODES);
    const load: LoadState = {
        job: 'replace',
        status: 'failed',
        cause,
        reason: cause === 'table-changed' ? (t) => t('workspace.import.table.changed.error', { table }) : 'Network Error',
        path: 'MACHBASEDB.SYS.CODES',
        table,
        total: 2,
        files: [{ name: file.name, rows: 2, saved: 0, left: 0, refused: 0, unknown: hasUnknownRows ? 2 : 0, status: hasUnknownRows ? 'run' : 'wait' }],
        cleared,
        errorPolicy: 'skip',
        writeMode: 'replace',
        ms: 0,
        problems: [],
        unknownRows: hasUnknownRows ? [{ file: 0, from: 2, to: 3 }] : [],
    };
    const files = [{ id: 1, file, status: 'ready' as const, read: file.size, rows: 2, columns: ['code', 'label'], bytes: [1, 3] }];
    render(<LoadStep state={{ ...getImport(), step: 3, files, load }} onOpenTable={jest.fn()} />);
    return screen.getByTestId('import-outcome');
};

it('reports a failed table check before clearing and allows going back or retrying', () => {
    const table = TABLE.name;
    const sOutcome = renderTableFailure('table-check', 'no');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.table-check.body', { table }));
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.none.body', { table }));
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.not-cleared.body', { table }));
    expect(message()).toBe(i18n.t('workspace.import.load.not-cleared.message'));
    expect(screen.getByTestId('import-back')).toBeVisible();
    expect(screen.getByTestId('import-continue')).toBeVisible();
});

it('reports a failed table check after clearing without claiming that an insert was refused', () => {
    const table = TABLE.name;
    const sOutcome = renderTableFailure('table-check', 'yes');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.table-check.body', { table }));
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.cleared-none.body', { table }));
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.unasked.body'));
});

it('keeps the warning about an unanswered delete when a later table check fails', () => {
    const table = TABLE.name;
    const sOutcome = renderTableFailure('table-check', 'unknown');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.unknown-clear.body', { table }));
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.table-check.body', { table }));
    expect(message()).toBe(i18n.t('workspace.import.load.unknown-clear.message'));
    expect(screen.queryByTestId('import-back')).toBeNull();
});

it('asks the user to check uncertain lines without offering Continue when the table changed', () => {
    const sOutcome = renderTableFailure('table-changed', 'yes', true);
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.lines-check.body', { from: '2', to: '3', file: 'codes.csv' }));
    expect(sOutcome).not.toHaveTextContent('Continue goes on after them');
    expect(screen.queryByTestId('import-continue')).toBeNull();
});

it.each(['no', 'unknown', 'yes'] as const)('blocks retry when the checked table changed and the clear status is %s', (cleared) => {
    const table = TABLE.name;
    const sOutcome = renderTableFailure('table-changed', cleared);
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.table.changed.error', { table }));
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.not-cleared.body', { table }));
    if (cleared === 'no') {
        expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.none.body', { table }));
        expect(message()).toBe(i18n.t('workspace.import.load.table-changed-back.message'));
        expect(screen.getByTestId('import-back')).toBeEnabled();
    } else {
        expect(sOutcome).toHaveTextContent(
            cleared === 'unknown' ? i18n.t('workspace.import.outcome.unknown-clear.body', { table }) : i18n.t('workspace.import.outcome.cleared-none.body', { table }),
        );
        expect(message()).toBe(i18n.t('workspace.import.load.table-changed.message'));
        expect(screen.queryByTestId('import-back')).toBeNull();
    }
    expect(screen.queryByTestId('import-continue')).toBeNull();
    expect(screen.getByTestId('import-another')).toBeEnabled();
});

it('reports the confirmed delete and uncertain lines when the first insert goes unanswered', async () => {
    const file = 'unanswered.csv';
    await replaceCodes(file);
    mock(insertRows).mockRejectedValueOnce(new NoAnswerError('Network Error'));
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(runStatement).toHaveBeenCalledWith('DELETE FROM MACHBASEDB.SYS.CODES');
    expect(insertRows).toHaveBeenCalledTimes(1);
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.unanswered.body'));
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.lines.body', { from: '2', to: '3', file }));
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.cleared-unknown.body', { table: 'CODES' }));
    expect(sOutcome).not.toHaveTextContent(i18n.t('workspace.import.outcome.cleared-none.body', { table: 'CODES' }));
    expect(screen.queryByTestId('import-back')).toBeNull();
    await click('import-continue');
    await waitFor(() => expect(screen.getByTestId('import-result')).toHaveAttribute('data-status', 'done'));
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).toHaveBeenCalledTimes(1);
});

it('says existing rows were deleted when the first insert fails, then retries only the insert', async () => {
    mock(listCatalogTables).mockResolvedValue([{ ...TABLE, user: 'OPS' }]);
    await replaceCodes('empty-after-delete.csv');
    mock(insertRows).mockRejectedValueOnce(new StatementError('expired'));
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(runStatement).toHaveBeenCalledWith('DELETE FROM MACHBASEDB.OPS.CODES');
    expect(sOutcome).toHaveTextContent('expired');
    expect(sOutcome).toHaveTextContent(i18n.t('workspace.import.outcome.cleared-none.body', { table: 'OPS.CODES' }));
    expect(screen.getByTestId('import-saved')).toHaveTextContent('0');
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 2 rows to OPS.CODES.'));
    expect(runStatement).toHaveBeenCalledTimes(1);
    expect(insertRows).toHaveBeenCalledTimes(2);
});

it('warns about TRUNCATE TABLE for LOG and does not clear it twice when retrying an insert', async () => {
    mock(listCatalogTables).mockResolvedValue([{ ...TABLE, kind: 'LOG' }]);
    mock(readSchema).mockResolvedValue({ columns: [{ ...COLUMNS[0], flag: 0, role: '' }, COLUMNS[1]], indexes: [] });
    await replaceCodes('log.csv');
    expect(screen.getByTestId('import-replace-warning')).toHaveTextContent('TRUNCATE TABLE CODES');
    mock(insertRows).mockRejectedValueOnce(new StatementError('expired'));
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('expired');
    expect(screen.queryByTestId('import-back')).toBeNull();
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 2 rows to CODES.'));
    expect(mock(runStatement).mock.calls).toEqual([['TRUNCATE TABLE MACHBASEDB.SYS.CODES']]);
    expect(insertRows).toHaveBeenCalledTimes(2);
});

const newTable = async () => {
    await choose(testFile('codes.csv', CODES));
    await click('import-next');
    await click('import-table-new');
    fireEvent.change(screen.getByTestId('import-new-name'), { target: { value: 'line' } });
};
const kindLog = async () => {
    fireEvent.click(screen.getByTestId('import-new-kind'));
    fireEvent.click(await screen.findByRole('option', { name: 'LOG' }));
    await click('import-next');
    await enabled('import-load');
};

it('offers the error policy but no write mode for a new table', async () => {
    await newTable();
    await kindLog();
    expect(screen.getByTestId('import-error-policy-abort')).toBeEnabled();
    expect(screen.queryByTestId('import-write-mode-append')).toBeNull();
    expect(screen.queryByTestId('import-write-mode-replace')).toBeNull();
    expect(screen.queryByTestId('import-replace-confirm')).toBeNull();
});

it('makes the table when loading starts, and says so when that fails', async () => {
    await newTable();
    await kindLog();
    expect(runStatement).not.toHaveBeenCalled();
    mock(runStatement).mockRejectedValueOnce(new StatementError('no privilege'));
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('The table LINE could not be created. No row is saved.no privilege');
    expect(insertRows).not.toHaveBeenCalled();
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 5 rows to LINE.'));
    expect(runStatement).toHaveBeenLastCalledWith('CREATE LOG TABLE LINE (\n    CODE LONG,\n    LABEL VARCHAR(20)\n)');
});

it('does not send rows again after an answer is lost', async () => {
    await newTable();
    await kindLog();
    mock(insertRows).mockRejectedValueOnce(new NoAnswerError('Network Error'));
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent('The table LINE was created. No row is saved in LINE.');
    expect(sOutcome).toHaveTextContent('It is not known whether lines 2 to 6 of codes.csv are saved.');
    // the table may hold rows now
    expect(screen.queryByTestId('import-back')).toBeNull();
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 0 rows to LINE.'));
    expect(insertRows).toHaveBeenCalledTimes(1);
    expect(runStatement).toHaveBeenCalledTimes(1);
});

it('sends the batch again when none of it was tried', async () => {
    await newTable();
    await kindLog();
    mock(insertRows).mockRejectedValueOnce(new StatementError('expired'));
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('before it tried any of its rows');
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 5 rows to LINE.'));
});

it('does not reopen the stop dialog on continue after an insert fails with the dialog open', async () => {
    mock(listCatalogTables).mockResolvedValue([{ ...TABLE, user: 'OPS' }]);
    await checkCodes(testFile('stop-dialog.csv', VALID_CODES));
    let fail!: (aError: Error) => void;
    let finish!: () => void;
    const sFirst = new Promise<never>((_, aReject) => {
        fail = aReject;
    });
    const sRetry = new Promise<[]>((aResolve) => {
        finish = () => aResolve([]);
    });
    mock(insertRows).mockReturnValueOnce(sFirst).mockReturnValueOnce(sRetry);
    await click('import-load');
    await waitFor(() => expect(insertRows).toHaveBeenCalledTimes(1));
    await click('import-stop');
    expect(screen.getByTestId('import-stop-dialog')).toHaveTextContent(i18n.t('workspace.import.stop.body', { table: 'OPS.CODES' }));
    await act(async () => fail(new StatementError('expired')));
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('expired');
    expect(screen.queryByTestId('import-stop-dialog')).toBeNull();
    await click('import-continue');
    await waitFor(() => expect(insertRows).toHaveBeenCalledTimes(2));
    try {
        expect(screen.getByTestId('import-result')).toHaveAttribute('data-status', 'running');
        expect(screen.queryByTestId('import-stop-dialog')).toBeNull();
    } finally {
        await act(async () => finish());
    }
    await waitFor(() => expect(message()).toBe('Saved 2 rows to OPS.CODES.'));
});

it('keeps a failed load and its original rows available for retry after an unsupported file is dropped', async () => {
    await checkCodes(testFile('recover.csv', VALID_CODES));
    mock(insertRows).mockRejectedValueOnce(new StatementError('expired'));
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('expired');
    const sTarget = screen.getByTestId('screen-import');
    const dataTransfer = { types: ['Files'], files: [testFile('image.PNG', 'x')] };
    fireEvent.dragEnter(sTarget, { dataTransfer });
    expect(screen.getByTestId('import-drop-overlay')).toBeInTheDocument();
    fireEvent.drop(sTarget, { dataTransfer });
    expect(screen.queryByTestId('import-drop-overlay')).toBeNull();
    expect(screen.getByTestId('import-outcome')).toHaveTextContent('expired');
    await click('import-continue');
    await waitFor(() => expect(message()).toBe('Saved 2 rows to CODES.'));
    expect(mock(insertRows).mock.calls[1]).toEqual(mock(insertRows).mock.calls[0]);
});

it('holds back files that cannot go into one table', async () => {
    fireEvent.change(screen.getByTestId('import-file-input'), {
        target: { files: [testFile('a.csv', 'a,b\n1,2\n'), testFile('b.csv', 'x,y\n1,2\n'), testFile('c.png', 'x')] },
    });
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('Its columns differ from those of a.csv'));
    expect(screen.getByTestId('import-files')).not.toHaveTextContent('c.png');
    expect(screen.getByTestId('import-next')).toBeDisabled();
});

it('shows a file without asking the server anything', async () => {
    await choose(testFile('codes.csv', CODES));
    await click('import-view');
    await click('import-view-statistics');
    expect(await screen.findByTestId('column-stats')).toHaveTextContent('code');
    expect(listCatalogTables).not.toHaveBeenCalled();
    await click('import-view-back');
    expect(screen.getByTestId('import-files')).toBeInTheDocument();
});

it('loads files of one stage and one format, as it does those of this computer', async () => {
    await click('import-choose-stage');
    fireEvent.click(await screen.findByTestId('import-stage-list-SYS.PLC/b/codes.csv'));
    expect(screen.getByTestId('import-stage-list-SYS.PLC/b/press.parquet')).toBeDisabled();
    expect(screen.getByTestId('import-stage-list-SYS.PLC/b/press.parquet')).toHaveTextContent('Another format');
    // what is picked stays in sight
    fireEvent.change(screen.getByTestId('import-stage-search'), { target: { value: 'more' } });
    expect(screen.getByTestId('import-stage-list-SYS.PLC/b/codes.csv')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('import-stage-list-SYS.PLC/b/more.csv'));
    expect(screen.getByTestId('import-stage-confirm')).toHaveTextContent('Choose 2 files');
    await click('import-stage-confirm');
    await enabled('import-next');
    expect(screen.getByTestId('import-files')).toHaveTextContent('From stage PLC');
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    expect(screen.getByTestId('import-load')).toHaveTextContent('Load 6 rows into CODES');
    await click('import-load');
    await enabled('import-open-table');
    expect(message()).toBe('Saved 6 rows to CODES.');
    // with nothing recorded, nothing is said of it
    expect(screen.queryByTestId('import-open-history')).toBeNull();
    expect(screen.queryByTestId('import-unrecorded')).toBeNull();
});

it('does not go on with a file that has changed since it was read', async () => {
    listStage(stageFile('b/other.csv', CODES));
    await pickStage('b/other.csv');
    await enabled('import-next');
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    listStage({ ...stageFile('b/other.csv', CODES), modified: 6 });
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('other.csv has changed since it was chosen.');
    expect(insertRows).not.toHaveBeenCalled();
});

it('takes the files another screen hands over', async () => {
    await act(async () => hand.over([{ stage: 'SYS.PLC', path: 'b/more.csv' }]));
    await enabled('import-next');
    expect(screen.getByTestId('import-files')).toHaveTextContent('more.csv');
});

const parquet = (...aTypes: [string, string][]) => {
    mock(readStageHead).mockResolvedValue({ ok: true, data: { columns: aTypes.map(([name, type]) => ({ name, type })), rows: [] } });
    mock(countStageRows).mockResolvedValue({ ok: true, data: 1 });
};

it('asks a zone only for the Parquet times that have none, and leaves the others as they are', async () => {
    parquet(['utc', 'datetime'], ['wall', 'TIMESTAMP WITHOUT TIME ZONE'], ['n', 'int64']);
    mock(readStageRows).mockImplementation(async function* () {
        yield [['2026-12-20T00:00:00.000000001Z', '2026-12-20 00:00:00.000000000', '9007199254740993']];
    });
    await pickStage('b/press.parquet');
    await enabled('import-next');
    const sInfo = screen.getByTestId('import-file-info');
    expect(sInfo).toHaveTextContent('Parquet · 1 row');
    expect(sInfo).toHaveTextContent('utcDATETIMEStored in UTC');
    expect(sInfo).toHaveTextContent('wallDATETIMEStored without a time zone');
    fireEvent.click(screen.getByTestId('import-time-zone'));
    const sZoneInput = screen.queryByTestId('import-time-zone-search') ?? screen.getByTestId('import-time-zone');
    fireEvent.change(sZoneInput, { target: { value: 'America/New_York' } });
    fireEvent.click(await screen.findByRole('option', { name: /New_York/ }));
    await click('import-next');
    await click('import-table-new');
    fireEvent.change(screen.getByTestId('import-new-name'), { target: { value: 'line' } });
    await kindLog();
    expect(screen.queryAllByTestId('import-time-reading')).toHaveLength(0);
    expect(screen.queryByTestId('import-time-change')).toBeNull();
    await click('import-load');
    await waitFor(() => expect(message()).toBe('Saved 1 row to LINE.'));
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['1797724800000000001', '1797742800000000000', '9007199254740993']]);
});

it('has nothing to ask of a Parquet file whose times are all in UTC, and finds one that breaks off', async () => {
    parquet(['utc', 'datetime']);
    mock(countStageRows).mockResolvedValue({ ok: true, data: 2 });
    mock(readStageRows).mockImplementation(async function* () {
        yield [['2026-12-20T00:00:00Z']];
    });
    await pickStage('b/press.parquet');
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('The server stopped before the end of the file.'));
    expect(screen.queryByTestId('import-time-zone')).toBeNull();
    expect(screen.getByTestId('import-next')).toBeDisabled();
});

it('says that a Parquet file of this computer goes through a stage, and takes the others', async () => {
    const add = (...aFiles: File[]) => fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: aFiles } });
    add(testFile('a.parquet', 'PAR1'), testFile('b.parquet', 'PAR1'));
    expect(screen.getByTestId('import-parquet-notice')).toHaveTextContent('a.parquet and 1 more cannot be imported from this computer.');
    // the drop zone under it has the button
    expect(screen.queryByTestId('import-notice-stage')).toBeNull();
    await click('import-notice-close');
    expect(screen.queryByTestId('import-parquet-notice')).toBeNull();
    await choose(testFile('a.parquet', 'PAR1'), testFile('codes.csv', CODES));
    expect(screen.getByTestId('import-notice-stage')).toBeInTheDocument();
    expect(screen.getByTestId('import-files')).not.toHaveTextContent('a.parquet');
    await choose(testFile('more.csv', CODES));
    expect(screen.queryByTestId('import-parquet-notice')).toBeNull();
});
