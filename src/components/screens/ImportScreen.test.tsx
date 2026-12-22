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
import { resetImport } from './import/importStore';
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
const pickTable = async () => {
    await click('import-next');
    fireEvent.click(screen.getByTestId('import-table-pick'));
    fireEvent.focus(screen.getByTestId('import-table-pick'));
    fireEvent.click(await screen.findByRole('option', { name: /CODES/ }));
    await enabled('import-next');
};

const hand: { over: (aFiles: { stage: string; path: string }[]) => void } = { over: () => {} };
/** Another screen, handing files over. */
const Hand = () => {
    hand.over = useSetRecoilState(gImportStageFiles);
    return null;
};

const CODES = 'code,label\n1,one\n2,too long\n3,\n,x\n4,four\n';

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
    mock(runStatement).mockResolvedValue({});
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

it('asks before the same file is loaded into the same table again', async () => {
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
    await click('import-load-again');
    expect(screen.getByTestId('import-load')).toBeEnabled();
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
    fireEvent.change(screen.getByTestId('import-time-zone'), { target: { value: 'America/New_York' } });
    fireEvent.click(await screen.findByRole('option', { name: /New_York/ }));
    await click('import-next');
    await click('import-table-new');
    fireEvent.change(screen.getByTestId('import-new-name'), { target: { value: 'line' } });
    await kindLog();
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
