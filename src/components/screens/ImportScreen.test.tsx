import { testFile } from './import/testFile';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { insertRows, readStageBytes, readStageRows } from '@/api/repository/importData';
import { listCatalogTables, readSchema } from '@/api/repository/catalog';
import { countStageRows, listStageEntries, listStageFiles, readStageHead } from '@/api/repository/stages';
import { NoAnswerError, runStatement, StatementError } from '@/api/repository/sysTable';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import { gImportStageFiles } from '@/recoil/stages';
import { useSetRecoilState } from 'recoil';
import { getImport, importAgain, resetImport, setReading, type LoadState } from './import/importStore';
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
// what is kept of a load: see importJobs.test
jest.mock('@/api/repository/importJobs', () => ({ ...jest.requireActual('@/api/repository/importJobs'), addImportJob: jest.fn(), updateImportJob: jest.fn() }));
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
    // the row the server refused is no longer waited for
    expect(screen.getByTestId('import-result')).toHaveTextContent('2/ 2 rows100%');
});

it.each([
    ['of another kind', ['photo.png', 'notes.md'], 'photo.png, notes.md'],
    ['in Parquet', ['a.parquet'], undefined],
    ['in Parquet and of another kind', ['a.parquet', 'photo.png'], 'photo.png'],
] as const)('keeps what came of a load when only files it cannot take are dropped: %s', async (_, aNames, aTold) => {
    const sToast = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    const drop = (...aFiles: File[]) => fireEvent.drop(screen.getByTestId('screen-import'), { dataTransfer: { types: ['Files'], files: aFiles } });
    // a name of its own: a file loaded before is asked about
    await choose(testFile(`${aNames.join()}.csv`, CODES));
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    mock(insertRows).mockResolvedValue([]);
    await click('import-load');
    await enabled('import-open-table');
    const sResult = screen.getByTestId('import-result').textContent;
    await act(async () => void drop(...aNames.map((aName) => testFile(aName, 'x'))));
    expect(message()).toBe('Saved 3 rows to CODES.');
    expect(screen.getByTestId('import-result').textContent).toBe(sResult);
    // it is told of all the same: a file in Parquet over the result, any other in a toast
    expect(sToast).toHaveBeenCalledTimes(aTold ? 1 : 0);
    if (aTold) {
        const { container } = render(<>{sToast.mock.calls[0][0]}</>);
        expect(container).toHaveTextContent(aTold);
        expect(container).not.toHaveTextContent('a.parquet');
    }
    expect(screen.queryAllByTestId('import-parquet-notice')).toHaveLength(aNames.some((aName) => aName.endsWith('.parquet')) ? 1 : 0);
    // one it can take starts over, as before
    await act(async () => void drop(testFile('more.csv', CODES)));
    await enabled('import-next');
    expect(screen.queryByTestId('import-result')).toBeNull();
    expect(screen.getByTestId('import-files')).toHaveTextContent('more.csv');
    expect(screen.getByTestId('import-files')).not.toHaveTextContent(aNames[0]);
    sToast.mockRestore();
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
        expect(screen.getByTestId('import-problems')).toHaveTextContent('제외할 행 2개');
        await click('import-load');
        await enabled('import-open-table');
        expect(message()).toBe('CODES 테이블에 2행을 저장했습니다.');
        expect(screen.getByTestId('import-problems')).toHaveTextContent('The key already exists');
        expect(screen.getByTestId('import-problems')).toHaveTextContent('제외한 행 3개');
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

it('uses the selected zone for a custom time pattern, and tells it on the check step', async () => {
    mock(readSchema).mockResolvedValue({ columns: [COLUMNS[0], { ...COLUMNS[1], type: 'DATETIME' }], indexes: [] });
    await choose(testFile('times.csv', 'code,label\n1,12/21/2026 10:00:00\n'));
    act(() => setReading({ timeFormat: 'custom', customTimePattern: 'MM/DD/YYYY HH:mm:ss', timeZone: 'America/New_York' }));
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    expect(screen.getByTestId('import-time-reading')).toHaveTextContent('Times are read as America/New_York time.');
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
    expect(sOutcome).not.toHaveTextContent('Network Error');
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
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent(i18n.t('workspace.import.outcome.unknown-clear.body', { table: 'OPS.CODES' }));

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
    render(<LoadStep state={{ ...getImport(), step: 3, files, load }} onOpenTable={jest.fn()} onOpenHistory={jest.fn()} />);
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
    mock(insertRows).mockRejectedValueOnce(new NoAnswerError());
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

it('says once, in its own words, that no answer came to the making of the table', async () => {
    await newTable();
    await kindLog();
    mock(runStatement).mockRejectedValueOnce(new NoAnswerError('Network Error'));
    await click('import-load');
    expect((await screen.findByTestId('import-outcome')).textContent).toBe(
        'The server did not answer, so it is not known whether LINE was created. No row is saved.',
    );
});

it('does not send rows again after an answer is lost', async () => {
    await newTable();
    await kindLog();
    mock(insertRows).mockRejectedValueOnce(new NoAnswerError());
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    // said once
    expect(sOutcome).not.toHaveTextContent('The server did not answer');
    expect(sOutcome).toHaveTextContent('The table LINE was created.');
    expect(sOutcome).toHaveTextContent('It is not known whether lines 2 to 6 of codes.csv are saved.');
    // none is known to be, which is not that none is
    expect(sOutcome).not.toHaveTextContent('No row is saved');
    // the table may hold rows now
    expect(screen.queryByTestId('import-back')).toBeNull();
    await click('import-continue');
    // that none is saved is not known either
    await waitFor(() => expect(message()).toBe(''));
    expect(insertRows).toHaveBeenCalledTimes(1);
    expect(runStatement).toHaveBeenCalledTimes(1);
    // none is left out: how many are in the table is what is not known
    expect(screen.getByTestId('import-result')).toHaveTextContent('Needs review0/ 5 rows0%');
    expect(screen.getByTestId('import-result').parentElement).toHaveTextContent('Not confirmed5 rows');
    expect(sOutcome).not.toHaveTextContent('Continue');
});

it('does not call it a lost connection when the server says what went wrong', async () => {
    await newTable();
    await kindLog();
    mock(insertRows).mockRejectedValueOnce(new NoAnswerError('LINE is locked'));
    await click('import-load');
    const sOutcome = await screen.findByTestId('import-outcome');
    expect(sOutcome).toHaveTextContent('The server failed while rows were being saved.');
    expect(sOutcome).toHaveTextContent('LINE is locked');
    expect(sOutcome).not.toHaveTextContent('connection');
});

it('sends the batch again when none of it was tried', async () => {
    await newTable();
    await kindLog();
    mock(insertRows).mockRejectedValueOnce(new StatementError('expired'));
    await click('import-load');
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('before it tried any of its rows');
    expect(message()).toContain('sends the refused rows again');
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
    expect(screen.getByTestId('import-open-history')).toBeInTheDocument();
    expect(screen.queryByTestId('import-unrecorded')).toBeNull();
});

it('says that a file of a load done again is gone from the stage, and leaves another refusal in its own words', async () => {
    const again = (aPath: string) =>
        importAgain({ database: 'MACHBASEDB', user: 'SYS', table: 'CODES', stage: 'SYS.PLC', files: [{ name: aPath, path: aPath, size: 9 }] } as any);
    listStage(stageFile('b/other.csv', CODES));
    mock(readStageBytes).mockImplementation(() => {
        throw new StatementError('cannot access local file');
    });
    act(() => void again('b/gone.csv'));
    expect(await screen.findByText('gone.csv is not in the stage any more.')).toBeInTheDocument();
    act(() => void again('b/other.csv'));
    expect(await screen.findByText('cannot access local file')).toBeInTheDocument();
    mock(listStageEntries).mockResolvedValue({ ok: false, reason: 'READ ACCESS_DENIED' });
    act(() => void again('b/gone.csv'));
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('gone.csv'));
    expect(await screen.findByText('cannot access local file')).toBeInTheDocument();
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
    const [sUtc, sWall] = screen.getAllByTestId('import-time-reading');
    expect(sUtc).toHaveTextContent('Times stored in UTC are shown in Asia/Seoul time.');
    expect(sWall).toHaveTextContent('Times without a time zone are read as America/New_York time.');
    expect(screen.getAllByTestId('import-time-change')).toHaveLength(1);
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

// ---------- how the text is read ----------

const checkTimes = async (aText: string, aName = 'times.csv') => {
    await choose(testFile(aName, aText));
    await newLog();
    return screen.queryAllByTestId('import-time-reading').map(({ textContent }) => textContent);
};
const newLog = async () => {
    await click('import-next');
    await click('import-table-new');
    fireEvent.change(screen.getByTestId('import-new-name'), { target: { value: 'line' } });
    await kindLog();
};

it('says that a time takes the zone only when none is written with it', async () => {
    const sZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [sUtc] = await checkTimes('time,v\n2026-12-21T00:00:00Z,1\n');
    expect(sUtc).toContain('stored in UTC');
    expect(screen.queryByTestId('import-time-change')).toBeNull();
    act(resetImport);
    const [sOffset] = await checkTimes('time,v\n2026-12-21T00:00:00+09:00,1\n');
    expect(sOffset).toContain('Times are read as YYYY-MM-DD HH:mm:ss.');
    act(resetImport);
    const [sLocal] = await checkTimes('time,v\n2026-12-21 00:00:00,1\n');
    expect(sLocal).toContain(`Times are read as ${sZone} time.`);
    expect(screen.getByTestId('import-time-change')).toBeInTheDocument();
});

it('reads each column of times as it is written, until a format is picked', async () => {
    const sText = 'time,created_at\n2026-12-21T00:00:00Z,1797811200000\n';
    const sLines = await checkTimes(sText);
    expect(sLines).toHaveLength(2);
    expect(sLines[1]).toContain('1797811200000 → ');
    await click('import-load');
    await waitFor(() => expect(message()).toBe('Saved 1 row to LINE.'));
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['1797811200000000000', '1797811200000000000']]);
    await click('import-another');
    await choose(testFile('picked.csv', sText));
    fireEvent.click(screen.getByTestId('import-time-format'));
    fireEvent.click(await screen.findByRole('option', { name: /millisecond/i }));
    await click('import-next');
    await click('import-table-new');
    fireEvent.change(screen.getByTestId('import-new-name'), { target: { value: 'line' } });
    fireEvent.click(screen.getByTestId('import-new-kind'));
    fireEvent.click(await screen.findByRole('option', { name: 'LOG' }));
    await click('import-next');
    await waitFor(() => expect(screen.getByTestId('import-problems')).toHaveTextContent('time'));
});

it('reads a number that goes to a time column as one, whatever its name is', async () => {
    mock(readSchema).mockResolvedValue({
        columns: [
            { name: 'TIME', type: 'DATETIME', flag: 0, role: '', numeric: false, meta: false },
            { name: 'CREATED', type: 'DATETIME', flag: 0, role: '', numeric: false, meta: false },
        ],
        indexes: [],
    });
    await choose(testFile('made.csv', 'time,created\n2026-12-21T00:00:00Z,1797811200000\n'));
    await pickTable();
    await click('import-next');
    await enabled('import-load');
    await click('import-load');
    await waitFor(() => expect(message()).toBe('Saved 1 row to CODES.'));
    expect(mock(insertRows).mock.calls[0][1]).toEqual([['1797811200000000000', '1797811200000000000']]);
});

it('shows each column of times in the format it is written in, without a table too', async () => {
    await choose(testFile('view.csv', 'time,created_at\n2026-12-21 00:00:00,1797811200000\n2026-12-21 00:00:01,1797811201000\n'));
    await click('import-view');
    await click('import-view-statistics');
    const sRows = (await screen.findByTestId('column-stats')).querySelectorAll('tbody tr');
    // empty, distinct
    expect([...sRows].map((aRow) => [...aRow.querySelectorAll('td')].slice(1, 3).map(({ textContent }) => textContent))).toEqual([
        ['0', '2'],
        ['0', '2'],
    ]);
});

it('reads the times as they are written again once the format of the column looked at is set back', async () => {
    await choose(testFile('back.csv', 'time,created_at\n2026-12-21 00:00:00,1797811200000\n'));
    await click('import-view');
    const pick = async (aId: string, aName: RegExp) => {
        fireEvent.click(screen.getByTestId(aId));
        fireEvent.click(await screen.findByRole('option', { name: aName }));
    };
    await pick('import-view-time', /created_at/);
    await pick('import-view-time-format', /nanosecond/i);
    await pick('import-view-time-format', /millisecond/i);
    await click('import-view-back');
    expect(screen.getByTestId('import-time-format')).toHaveTextContent('YYYY-MM-DD');
    await newLog();
    expect(screen.getByTestId('import-load')).toHaveTextContent('Load 1 row into LINE');
});

it('asks the zone where any column has clock times', async () => {
    await choose(testFile('unix.csv', 'ts,created\n1797811200000,2026-12-21 00:00:00\n'));
    expect(screen.getByTestId('import-time-format')).toHaveTextContent(/millisecond/i);
    expect(screen.getByTestId('import-time-zone')).toBeInTheDocument();
    act(resetImport);
    await choose(testFile('unix.csv', 'ts,v\n1797811200000,1\n'));
    expect(screen.queryByTestId('import-time-zone')).toBeNull();
});

const add = (...aFiles: File[]) => fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: aFiles } });
const remove = async (aAt: number) => {
    await act(async () => {
        fireEvent.click(screen.getAllByTestId('import-file-remove')[aAt]);
    });
};
const heads = () => [...screen.getByTestId('import-preview').querySelectorAll('[role="columnheader"], th')].map(({ textContent }) => textContent);
// 이름 in CP949
const KOREAN = new Uint8Array([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0x61, 0x0a, 0x31, 0x2c, 0x32, 0x0a]);

it('tells the separator and the encoding of the file that comes to be the first', async () => {
    add(testFile('comma.csv', 'a,b\n1,2\n'), testFile('semi.csv', 'x;y\n1;2\n'), testFile('korean.csv', KOREAN));
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('differ from those of comma.csv'));
    await remove(0);
    await waitFor(() => expect(screen.getByTestId('import-separator')).toHaveTextContent('Semicolon (detected)'));
    await waitFor(() => expect(heads().join()).toMatch(/x.*y/));
    await remove(0);
    await enabled('import-next');
    expect(screen.getByTestId('import-separator')).toHaveTextContent('Comma (detected)');
    expect(screen.getByTestId('import-encoding')).toHaveTextContent('EUC-KR');
    expect(heads().join()).toContain('이름');
    // what the user picks stays for the next file
    fireEvent.click(screen.getByTestId('import-separator'));
    fireEvent.click(await screen.findByRole('option', { name: /Semicolon/ }));
    add(testFile('more.csv', 'p,q\n1,2\n'));
    await waitFor(() => expect(screen.getAllByTestId('import-file-remove')).toHaveLength(2));
    await remove(0);
    await waitFor(() => expect(heads().join()).toContain('p,q'));
    expect(screen.getByTestId('import-separator')).toHaveTextContent('Semicolon');
    expect(screen.getByTestId('import-separator')).not.toHaveTextContent('detected');
});

it('shows no row of a file before it for one that has none, and does not hold the others to it', async () => {
    add(testFile('good.csv', 'a,b\n1,2\n'), testFile('header.csv', 'a,b\n'));
    await waitFor(() => expect(screen.getByTestId('import-preview')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('There are no rows in this file.'));
    await remove(0);
    await waitFor(() => expect(screen.queryByTestId('import-preview')).toBeNull());
    act(resetImport);
    add(testFile('empty.csv', ''), testFile('good.csv', 'a;b\n1;2\n'));
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('Ready'));
    expect(screen.getByTestId('import-files')).not.toHaveTextContent('differ');
    await remove(0);
    await enabled('import-next');
    expect(heads().join()).toMatch(/a.*b/);
});

it('says that the table of a load done again is gone', async () => {
    const sToast = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    act(() => void importAgain({ database: 'MACHBASEDB', user: 'SYS', table: 'GONE', files: [{ name: 'codes.csv' }], spec: { columns: ['x'] } } as any));
    add(testFile('codes.csv', CODES));
    await waitFor(() => expect(sToast).toHaveBeenCalledTimes(1));
    render(<>{sToast.mock.calls[0][0]}</>);
    expect(screen.getByText('The table is not there any more.')).toBeInTheDocument();
    expect(screen.getByTestId('import-table-pick')).toHaveValue('');
});

it('says that the separator picked splits nothing, and still goes on with it', async () => {
    await choose(testFile('codes.csv', 'code,"label"\n1,"one"\n2,"two"\n'));
    const pick = async (aName: RegExp) => {
        fireEvent.click(screen.getByTestId('import-separator'));
        fireEvent.click(await screen.findByRole('option', { name: aName }));
    };
    await pick(/Semicolon/);
    expect(await screen.findByTestId('import-unsplit')).toHaveTextContent('This separator leaves one column. Change it to a comma.');
    // the lines may be one column
    await enabled('import-next');
    expect(screen.getByTestId('import-view')).toBeEnabled();
    expect(message()).toBe('Nothing is written to a table yet.');
    fireEvent.click(screen.getByTestId('import-first-row'));
    fireEvent.click(await screen.findByRole('option', { name: /Data/ }));
    await waitFor(() => expect(heads().join()).toContain('Column 1'));
    expect(screen.getByTestId('import-unsplit')).toBeInTheDocument();
    await pick(/Comma/);
    await enabled('import-next');
    expect(screen.queryByTestId('import-unsplit')).toBeNull();
    // one column it is, whose words have commas
    for (const sText of ['note\nstopped\nstopped, then started\n', 'over heat, slowed, stopped\nstarted\nslowed, started\ncalled\n']) {
        act(resetImport);
        await choose(testFile('notes.csv', sText));
        await pick(/Semicolon/);
        await enabled('import-next');
        expect(screen.queryByTestId('import-unsplit')).toBeNull();
    }
    // what is wrong with it is another thing
    act(resetImport);
    await choose(testFile('decimal.csv', '1,5;2,5;"a"\n2,5;3,5;"b\n3,5;4,5;"c"\n'));
    await pick(/Semicolon/);
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('The quote opened on line 2'));
    expect(screen.queryByTestId('import-unsplit')).toBeNull();
    // the quote of its first name takes all the rows
    act(resetImport);
    await choose(testFile('quoted.csv', '"sensor name",time,value\nM01,1797811200000,1\nM01,1797811201000,2\n'));
    await pick(/Semicolon/);
    expect(await screen.findByTestId('import-unsplit')).toBeInTheDocument();
});

const again = (aOptions: object, aSpec: object = {}) =>
    act(
        () =>
            void importAgain({
                database: 'MACHBASEDB',
                user: 'SYS',
                table: 'CODES',
                files: [{ name: 'codes.csv' }],
                spec: { options: { separator: ',', header: true, encoding: 'utf-8', timeZone: 'UTC', ...aOptions }, ...aSpec },
            } as any),
    );

it('keeps the time format that was picked, for a load done again and while another separator is tried', async () => {
    const sText = 'time,v\n1234567890,1\n';
    again({ timeFormat: 'ms' }, { picked: { timeFormat: true } });
    add(testFile('codes.csv', sText));
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await click('import-back');
    expect(screen.getByTestId('import-time-format')).toHaveTextContent(/millisecond/i);
    const separate = async (aName: RegExp) => {
        fireEvent.click(screen.getByTestId('import-separator'));
        fireEvent.click(await screen.findByRole('option', { name: aName }));
    };
    await separate(/Semicolon/);
    await screen.findByTestId('import-unsplit');
    await separate(/Comma/);
    await enabled('import-next');
    expect(screen.getByTestId('import-time-format')).toHaveTextContent(/millisecond/i);
});

it('tells how the next file is written when the one of a load done again is taken away', async () => {
    again({ timeFormat: 'iso' });
    add(testFile('codes.csv', CODES));
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await click('import-back');
    // tried another, and set back
    for (const sName of [/Semicolon/, /Comma/]) {
        fireEvent.click(screen.getByTestId('import-separator'));
        fireEvent.click(await screen.findByRole('option', { name: sName }));
        await waitFor(() => expect(heads()).toHaveLength(sName.test('Comma') ? 3 : 2));
    }
    await enabled('import-next');
    add(testFile('semi.csv', 'x;y\n1;2\n'));
    await waitFor(() => expect(screen.getByTestId('import-files')).toHaveTextContent('differ from those of codes.csv'));
    await remove(0);
    await enabled('import-next');
    expect(screen.getByTestId('import-separator')).toHaveTextContent('Semicolon (detected)');
    expect(heads().join()).toMatch(/x.*y/);
});

it('still tells the separator when another option is changed while the file is read', async () => {
    const sText = 'x;y\n1;2\n';
    listStage(stageFile('b/semi.csv', sText));
    let answer = () => {};
    mock(readStageBytes).mockImplementationOnce(async function* () {
        await new Promise<void>((aDone) => (answer = aDone));
        yield { data: new TextEncoder().encode(sText), end: sText.length, size: sText.length };
    });
    await pickStage('b/semi.csv');
    fireEvent.click(screen.getByTestId('import-first-row'));
    fireEvent.click(await screen.findByRole('option', { name: /Data/ }));
    await act(async () => answer());
    await enabled('import-next');
    expect(screen.getByTestId('import-separator')).toHaveTextContent('Semicolon (detected)');
    expect(heads().join()).toContain('Column 2');
});

const SECOND = '1797811200000000000';
const timeTable = () =>
    mock(readSchema).mockResolvedValue({
        columns: [
            { name: 'TIME', type: 'DATETIME', flag: 0, role: '', numeric: false, meta: false },
            { name: 'NAME', type: 'VARCHAR(20)', flag: 0, role: '', numeric: false, meta: false },
        ],
        indexes: [],
    });
const sentRows = () => mock(insertRows).mock.calls.flatMap(([, aRows]) => aRows);
/** Checks what is chosen, and loads it. Answers what is said of its times. */
const loadAll = async () => {
    await click('import-next');
    await screen.findByTestId('import-load');
    // a test before it had a file of this name and size
    if (screen.queryByTestId('import-load-again')) await click('import-load-again');
    const sLines = screen.queryAllByTestId('import-time-reading').map(({ textContent }) => textContent);
    await click('import-load');
    await enabled('import-another');
    return sLines;
};

it.each([
    ['text, where it was Unix time', { timeFormat: 'ms' }, '2026-12-21T00:00:00Z'],
    ['Unix time, where it was text', { timeFormat: 'iso' }, '1797811200000'],
    ['seconds, where they were milliseconds', { timeFormat: 'ms' }, '1797811200'],
    ['milliseconds, where they were microseconds', { timeFormat: 'us' }, '1797811200000'],
])('reads the times of a load done again as they are written now: %s', async (_, aOptions, aTime) => {
    timeTable();
    again(aOptions, { picked: {} });
    add(testFile('codes.csv', `time,name\n${aTime},a\n`));
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await enabled('import-next');
    await loadAll();
    expect(sentRows()).toEqual([[SECOND, 'a']]);
});

it('tells the separator of a load done again from the file, unless it was picked', async () => {
    const sText = 'time;name\n1797811200000;a\n';
    timeTable();
    again({ separator: ',', timeFormat: 'ms' });
    add(testFile('codes.csv', sText));
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await enabled('import-next');
    await loadAll();
    expect(sentRows()).toEqual([[SECOND, 'a']]);
    act(resetImport);
    again({ separator: '|', timeFormat: 'ms' }, { picked: { separator: true } });
    add(testFile('codes.csv', sText));
    await waitFor(() => expect(screen.getByTestId('import-separator')).toHaveTextContent('Vertical bar'));
    expect(await screen.findByTestId('import-unsplit')).toBeInTheDocument();
});

it('stays at the files with a load done again whose separator splits nothing, and goes on as it was', async () => {
    timeTable();
    again({ separator: '|', timeFormat: 'ms' }, { picked: { separator: true } });
    add(testFile('codes.csv', 'time;name\n1797811200000;a\n'));
    expect(await screen.findByTestId('import-unsplit')).toHaveTextContent('a semicolon');
    fireEvent.click(screen.getByTestId('import-separator'));
    fireEvent.click(await screen.findByRole('option', { name: /Semicolon/ }));
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await enabled('import-next');
    await loadAll();
    expect(sentRows()).toEqual([[SECOND, 'a']]);
    // a log that is one column, as it was the last time
    act(resetImport);
    again({ separator: ';' }, { picked: { separator: true }, mapping: { 'event, at': 'NAME' } });
    add(testFile('codes.csv', 'event, at\n10:00:01,123 started\n10:00:02,456 stopped\n'));
    expect(await screen.findByTestId('import-unsplit')).toBeInTheDocument();
    await enabled('import-next');
    await click('import-next');
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await enabled('import-next');
    mock(insertRows).mockClear();
    await loadAll();
    expect(sentRows()).toEqual([['10:00:01,123 started'], ['10:00:02,456 stopped']]);
});

const TIMES = { iso: '2026-12-21T00:00:00Z', ms: '1797811200000', sec: '1797811200' };
it.each([
    ['iso', 'ms'],
    ['ms', 'iso'],
    ['ms', 'sec'],
    ['sec', 'ms'],
] as const)('reads the times of each file as they are written: %s, then %s', async (aFirst, aSecond) => {
    timeTable();
    // the second has its columns the other way round
    await choose(testFile('first.csv', `time,name\n${TIMES[aFirst]},a\n`), testFile('second.csv', `name,time\nb,${TIMES[aSecond]}\n`));
    await pickTable();
    expect(await loadAll()).toHaveLength(2);
    expect(sentRows()).toEqual([
        [SECOND, 'a'],
        [SECOND, 'b'],
    ]);
});

it('reads the times of every file in the format that is picked', async () => {
    timeTable();
    await choose(testFile('ms.csv', `time,name\n${TIMES.ms},a\n`), testFile('sec.csv', `time,name\n${TIMES.sec},b\n`));
    fireEvent.click(screen.getByTestId('import-time-format'));
    fireEvent.click(await screen.findByRole('option', { name: /Unix.*microsecond/i }));
    await pickTable();
    await loadAll();
    expect(sentRows()).toEqual([
        ['1797811200000000', 'a'],
        ['1797811200000', 'b'],
    ]);
});

const PARQUET = {
    ms: ['int64', '1797811200000'],
    sec: ['int64', '1797811200'],
    utc: ['datetime', '2026-12-21T00:00:00Z'],
    wall: ['TIMESTAMP WITHOUT TIME ZONE', '2026-12-21 00:00:00.000000000'],
} as const;
const pickParquet = async (...aKinds: (keyof typeof PARQUET)[]) => {
    listStage(...aKinds.map((aKind) => stageFile(`b/${aKind}.parquet`, 'PAR1')));
    const kindOf = ({ path }: { path: string }) => PARQUET[path.slice(2, -8) as keyof typeof PARQUET];
    mock(countStageRows).mockResolvedValue({ ok: true, data: 1 });
    mock(readStageHead).mockImplementation(async (aFile) => ({
        ok: true,
        data: {
            columns: [
                { name: 'time', type: kindOf(aFile)[0] },
                { name: 'name', type: 'string' },
            ],
            rows: [],
        },
    }));
    mock(readStageRows).mockImplementation(async function* (aFile) {
        yield [[kindOf(aFile)[1], 'a']];
    });
    await pickStage(...aKinds.map((aKind) => `b/${aKind}.parquet`));
    await enabled('import-next');
};
it.each([
    ['ms', 'sec'],
    ['sec', 'ms'],
    ['utc', 'ms'],
    ['ms', 'utc'],
] as const)('reads the times of each Parquet file as that one has them: %s, then %s', async (aFirst, aSecond) => {
    timeTable();
    await pickParquet(aFirst, aSecond);
    expect(screen.queryByTestId('import-time-zone')).toBeNull();
    await pickTable();
    expect(await loadAll()).toHaveLength(2);
    expect(sentRows()).toEqual([
        [SECOND, 'a'],
        [SECOND, 'a'],
    ]);
});

it('asks the zone where one of the Parquet files has times without one', async () => {
    timeTable();
    await pickParquet('utc', 'wall');
    expect(screen.getByTestId('import-time-zone')).toBeInTheDocument();
    await pickTable();
    const sLines = await loadAll();
    expect(sLines[0]).toContain('UTC');
    expect(sLines[1]).toContain('Change');
});

it.each([
    ['UTC, and a word that is no time', ['2026-12-21T00:00:00Z', 'N/A', ...Array(20).fill('2026-12-21T00:00:00Z')], false],
    ['UTC, and one without a zone', ['2026-12-21T00:00:00Z', '2026-12-21 00:00:00'], true],
    ['digits that take a zone', ['20261221000000'], true],
])('asks the zone of a Parquet file whose times are text only where it is needed: %s', async (_, aTimes, isAsked) => {
    parquet([isAsked && aTimes.length === 1 ? 'v' : 'time', 'string']);
    mock(countStageRows).mockResolvedValue({ ok: true, data: aTimes.length });
    mock(readStageRows).mockImplementation(async function* () {
        yield aTimes.map((aTime) => [aTime]);
    });
    await pickStage('b/press.parquet');
    await enabled('import-next');
    expect(screen.queryAllByTestId('import-time-zone')).toHaveLength(isAsked ? 1 : 0);
});

it('leaves out times no unit is told of, where that of another file does not suit them, until it is picked', async () => {
    timeTable();
    const pickMs = async () => {
        fireEvent.click(screen.getByTestId('import-time-format'));
        fireEvent.click(await screen.findByRole('option', { name: /millisecond/i }));
    };
    const rowsOf = (aTimes: string[]) => `time,name\n${aTimes.map((aTime, i) => `${aTime},${i}\n`).join('')}`;
    const sTimes = (aTime: string) => [aTime, 'N/A', aTime, 'N/A'];
    const sFirst = testFile('ms.csv', rowsOf([TIMES.ms]));
    const checked = async () => {
        await click('import-next');
        return (await screen.findByTestId('import-load')).textContent;
    };
    // seconds are not milliseconds of 1970; the same unit goes in
    for (const [aTime, aCount] of [
        [TIMES.sec, 1],
        [TIMES.ms, 3],
    ] as const) {
        await choose(sFirst, testFile('second.csv', rowsOf(sTimes(aTime))));
        await pickTable();
        expect(await checked()).toContain(`Load ${aCount} row`);
        act(resetImport);
    }
    // of 1999, in the unit of the first one: it is so when the user says it
    await choose(sFirst, testFile('second.csv', rowsOf(['946598400000', '946598401000'])));
    await pickMs();
    await pickTable();
    await loadAll();
    expect(sentRows().map(([aTime]) => aTime)).toEqual([SECOND, '946598400000000000', '946598401000000000']);
    act(resetImport);
    // nor is the unit of the last time taken over without a word
    for (const [aPicked, aCount] of [
        [{}, 0],
        [{ timeFormat: false }, 0],
        [{ timeFormat: true }, 1],
    ] as const) {
        const spec = {
            options: { separator: ',', header: true, encoding: 'utf-8', timeFormat: 'ms', timeZone: 'UTC' },
            picked: aPicked,
            mapping: { time: 'TIME' },
        };
        act(() => void importAgain({ database: 'MACHBASEDB', user: 'SYS', table: 'CODES', files: [{ name: 'a.csv' }], spec } as any));
        fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [testFile('a.csv', rowsOf(['946598400000']))] } });
        await screen.findByTestId('import-map-time');
        await enabled('import-next');
        expect(await checked()).toContain(`Load ${aCount} row`);
        act(resetImport);
    }
});

it('takes the format of the first file for one whose times are empty at its start', async () => {
    timeTable();
    await choose(testFile('ms.csv', `time,name\n${TIMES.ms},a\n`), testFile('late.csv', `time,name\n${',\n'.repeat(200)}${TIMES.ms},b\n`));
    await pickTable();
    await loadAll();
    expect(sentRows().filter(([aTime]) => aTime)).toEqual([
        [SECOND, 'a'],
        [SECOND, 'b'],
    ]);
});

it('asks the zone where any of the files has clock times', async () => {
    await choose(testFile('ms.csv', `time,name\n${TIMES.ms},a\n`), testFile('iso.csv', 'time,name\n2026-12-21 00:00:00,b\n'));
    expect(screen.getByTestId('import-time-zone')).toBeInTheDocument();
});

const utf16 = (aText: string) => Uint8Array.from([0xff, 0xfe, ...[...aText].flatMap((aChar) => [aChar.charCodeAt(0) & 0xff, aChar.charCodeAt(0) >> 8])]);
// time,name and a row whose name is 정상, in CP949
const CP949 = Uint8Array.from([...new TextEncoder().encode(`time,name\n${TIMES.ms},`), 0xc1, 0xa4, 0xbb, 0xf3, 0x0a]);

it('reads each file in its own encoding, unless one is picked', async () => {
    timeTable();
    const sFiles = {
        utf16: utf16(`time,name\n${TIMES.ms},이름\n`),
        utf8: `time,name\n${TIMES.ms},상태\n`,
        korean: CP949,
        english: `time,name\n${TIMES.ms},ok\n`,
    };
    for (const [aFirst, aSecond, aNames] of [
        ['utf16', 'utf8', ['이름', '상태']],
        ['utf8', 'utf16', ['상태', '이름']],
        ['english', 'korean', ['ok', '정상']],
        ['korean', 'english', ['정상', 'ok']],
    ] as const) {
        await choose(testFile(`${aFirst}.csv`, sFiles[aFirst]), testFile(`${aSecond}.csv`, sFiles[aSecond]));
        await pickTable();
        await loadAll();
        expect(sentRows().map(([, aName]) => aName)).toEqual(aNames);
        mock(insertRows).mockClear();
        act(resetImport);
    }
    await choose(testFile('korean.csv', CP949), testFile('utf8.csv', sFiles.utf8));
    fireEvent.click(screen.getByTestId('import-encoding'));
    fireEvent.click(await screen.findByRole('option', { name: 'UTF-8' }));
    await enabled('import-next');
    await pickTable();
    await loadAll();
    expect(sentRows()[1][1]).toBe('상태');
    expect(sentRows()[0][1]).toContain('\ufffd');
});

it('keeps the letters of a file that begins in English for long, alone and after any other', async () => {
    timeTable();
    const sEnglish = `time,name\n${`${TIMES.ms},ok\n`.repeat(20_000)}${TIMES.ms},`;
    const sLate = {
        'EUC-KR': Uint8Array.from([...new TextEncoder().encode(sEnglish), 0xc1, 0xa4, 0xbb, 0xf3, 0x0a]),
        'UTF-8': new TextEncoder().encode(`${sEnglish}정상\n`),
    };
    for (const [aName, aBytes] of Object.entries(sLate))
        for (const sFirst of [undefined, CP949, 'time,name\n']) {
            const sFile = testFile('late.csv', aBytes);
            await choose(...(sFirst === undefined ? [sFile] : [testFile('first.csv', sFirst === CP949 ? CP949 : `${sFirst}${TIMES.ms},a\n`), sFile]));
            if (sFirst === undefined) expect(screen.getByTestId('import-encoding')).toHaveTextContent(aName);
            await pickTable();
            await loadAll();
            expect(sentRows().pop()![1]).toBe('정상');
            mock(insertRows).mockClear();
            act(resetImport);
        }
});

it('says each way the times are read, of one file or of more', async () => {
    const sLines = (aLines: (string | null)[]) => aLines.map((aLine) => (aLine!.includes('UTC') ? 'utc' : 'zone'));
    expect(sLines(await checkTimes('time,v\n2026-12-21T00:00:00Z,1\n2026-12-21 00:00:00,2\n'))).toEqual(['utc', 'zone']);
    expect(screen.getAllByTestId('import-time-change')).toHaveLength(1);
    act(resetImport);
    timeTable();
    await choose(testFile('none.csv', 'time,name\n2026-12-21 00:00:00,a\n'), testFile('z.csv', 'time,name\n2026-12-21T00:00:00Z,b\n'));
    await pickTable();
    expect(sLines(await loadAll())).toEqual(['zone', 'utc']);
});

it('says how long it took in the words Load history has', async () => {
    await newTable();
    await kindLog();
    await click('import-load');
    await waitFor(() => expect(message()).toBe('Saved 5 rows to LINE.'));
    expect(screen.getByTestId('import-result').parentElement).toHaveTextContent('Time taken1 sec');
});

it('shows each file as it is read, without a table', async () => {
    await choose(testFile('ms.csv', utf16(`time,name\n${TIMES.ms},이름\n`)), testFile('sec.csv', `time,name\n${TIMES.sec},상태\n`));
    await click('import-view');
    fireEvent.click(screen.getByTestId('import-view-file'));
    fireEvent.click(await screen.findByRole('option', { name: 'sec.csv' }));
    await waitFor(() => expect(screen.getByTestId('import-view-time-format')).toHaveTextContent('Unix seconds'));
    await click('import-view-statistics');
    // none would be there in the encoding of the first
    await waitFor(() => expect(screen.getByTestId('column-stats')).toHaveTextContent('2026-12-21'));
    // the format this file is in: nothing is picked for the others
    fireEvent.click(screen.getByTestId('import-view-time-format'));
    fireEvent.click(await screen.findByRole('option', { name: /nanosecond/i }));
    fireEvent.click(screen.getByTestId('import-view-time-format'));
    fireEvent.click(await screen.findByRole('option', { name: 'Unix seconds' }));
    await click('import-view-back');
    timeTable();
    await pickTable();
    await loadAll();
    expect(sentRows()).toEqual([
        [SECOND, '이름'],
        [SECOND, '상태'],
    ]);
});

const NOW = 'time,name\n1797811200000,a\n';
it.each([
    ['a time before 2001, whose unit is not certain', '946598400000', true],
    ['no time at all', 'N/A', false],
])('says how a row that is left out can be saved, for %s', async (_, aTime, aIsSaid) => {
    timeTable();
    await choose(testFile('now.csv', NOW), testFile('then.csv', `time,name\n${aTime},b\n`));
    await pickTable();
    await click('import-next');
    await screen.findByTestId('import-load');
    if (!aIsSaid) return expect(screen.queryByTestId('import-time-unsure')).toBeNull();
    expect(screen.getByTestId('import-time-unsure')).toHaveTextContent('Times outside 2001–2050 are left out');
    await click('import-time-unsure-change');
    fireEvent.click(screen.getByTestId('import-time-format'));
    fireEvent.click(await screen.findByRole('option', { name: /millisecond/i }));
    await click('import-next');
    await enabled('import-next');
    await loadAll();
    expect(sentRows()).toEqual([
        [SECOND, 'a'],
        ['946598400000000000', 'b'],
    ]);
});

it.each([
    ['as they were told by hand to be', NOW, ['946598400000000000', 'b']],
    // that was said of milliseconds
    ['but not in the unit of other files', 'time,name\n1797811200,a\n', undefined],
])('reads the times of a load done again %s', async (_, aFirst, aSecond) => {
    timeTable();
    again({ timeFormat: 'ms' }, { picked: { timeFormat: false } });
    add(testFile('codes.csv', aFirst), testFile('then.csv', 'time,name\n946598400000,b\n'));
    await waitFor(() => expect(screen.getByTestId('import-table-pick')).toHaveTextContent('CODES (LOOKUP)'));
    await enabled('import-next');
    await loadAll();
    expect(sentRows()).toEqual([[SECOND, 'a'], aSecond].filter(Boolean));
});
