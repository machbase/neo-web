import { act, fireEvent, render, screen } from '@testing-library/react';
import { useSetRecoilState } from 'recoil';
import { listStageFiles } from '@/api/repository/stages';
import { createWorkspaceDoc, listWorkspaceDocs, saveWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gLibraryTabDialog, type TabDialog } from '@/recoil/library';
import { isCurUserEqualAdmin } from '@/utils';
import { DocumentTabDialogs } from './DocumentTabDialogs';
import { useDocTab } from './useDocTab';

jest.mock('@/api/repository/workspaceDocs', () => ({
    DOCUMENT_TABLE: jest.requireActual('@/api/repository/workspaceDocs').DOCUMENT_TABLE,
    createWorkspaceDoc: jest.fn(),
    listWorkspaceDocs: jest.fn(),
    saveWorkspaceDoc: jest.fn(),
}));
jest.mock('@/api/repository/workspaceShares', () => ({ listAllShares: jest.fn(async () => ({ ok: true, data: {} })) }));
jest.mock('@/api/repository/stages', () => ({ listStageFiles: jest.fn(async () => undefined) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));

const mockCreate = createWorkspaceDoc as jest.Mock;
const mockSave = saveWorkspaceDoc as jest.Mock;
const mockList = listWorkspaceDocs as jest.Mock;
const doc = (id: string, name: string, version = 1) => ({ id, name, kind: 'sql', version, updated: version });
const tab = (id: string, name: string, code: string, aRest = {}) => ({ id, type: 'sql', name, code, savedCode: false, path: '', ...aRest });
const HOME = { id: 'home', type: 'home', name: 'Home', code: undefined, savedCode: false, path: '' };

let ask: (aDialog: TabDialog | undefined) => void;
let saveTab: ReturnType<typeof useDocTab>['save'];
const Ask = () => {
    ask = useSetRecoilState(gLibraryTabDialog);
    saveTab = useDocTab().save;
    return null;
};
let sBoards: any[] = [];
let sSelected = '';
const open = async (aTabs: object[], aDialog: TabDialog) => {
    render(
        <TabsTestRoot initialBoards={[HOME, ...aTabs] as any} initialSelectedTab="home">
            <Ask />
            <TabsStateObserver
                onChange={({ boards, selectedTabId }) => {
                    sBoards = boards;
                    sSelected = selectedTabId;
                }}
            />
            <DocumentTabDialogs />
        </TabsTestRoot>,
    );
    await act(async () => ask(aDialog));
};
const press = (aId: string) => act(async () => void fireEvent.click(screen.getByTestId(aId)));
const nameBox = () => screen.getByTestId('library-add-name') as HTMLInputElement;
const type = (value: string) => fireEvent.change(nameBox(), { target: { value } });
const tabOf = (aId: string) => sBoards.find(({ id }) => id === aId);

beforeEach(() => {
    jest.resetAllMocks();
    (isCurUserEqualAdmin as jest.Mock).mockReturnValue(true);
    (listStageFiles as jest.Mock).mockResolvedValue({ ok: false, reason: 'no such statement' });
    mockList.mockResolvedValue({ ok: true, data: [] });
    mockCreate.mockImplementation(async (aName: string, aKind: string, content: string) => ({
        ok: true,
        data: { ...doc('new', aName), kind: aKind, content, changes: [] },
    }));
});

it('leaves the question about a newer version standing, when a copy is given the name of its own document', async () => {
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'daily.sql', 3)] });
    mockSave.mockResolvedValue({ ok: false, cause: 'conflict', reason: '' });
    await open([tab('t1', 'daily.sql', 'SELECT 2;', { templateKey: 'workspace:d1@2' })], { kind: 'add', tabId: 't1', name: 'daily copy.sql' });
    type('daily.sql');
    await press('library-add-confirm');
    expect(screen.getByTestId('document-newer-modal')).toHaveTextContent('v3');
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
});

it('does not offer another tab in place of one that has been closed', async () => {
    await open([tab('t2', 'SQL', '-- other')], { kind: 'add', tabId: 'gone' });
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
    expect(listStageFiles).not.toHaveBeenCalled();
});

it('makes the tab its document, leaves the page in view, and leads to the document from the message', async () => {
    const sTold = jest.spyOn(Toast, 'success').mockReturnValue(undefined);
    await open([tab('t1', 'SQL', '-- Line A current\nSELECT 1;')], { kind: 'add', tabId: 't1' });
    // the tab is known: nothing to pick from, and no stage is asked for its files
    expect(screen.queryByTestId('library-add-search')).toBeNull();
    expect(listStageFiles).not.toHaveBeenCalled();
    expect(nameBox()).toHaveValue('Line A current.sql');
    expect(nameBox()).toHaveFocus();
    expect([nameBox().selectionStart, nameBox().selectionEnd]).toEqual([0, 'Line A current'.length]);
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('A version is kept each time you save.');

    await act(async () => void fireEvent.keyDown(nameBox(), { key: 'Enter' }));
    expect(mockCreate).toHaveBeenCalledWith('Line A current.sql', 'sql', '-- Line A current\nSELECT 1;');
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
    expect(sSelected).toBe('home');
    expect(tabOf('t1')).toMatchObject({ name: 'Line A current.sql', templateKey: 'workspace:new@1' });
    const [aText, aOptions] = sTold.mock.calls[0];
    expect(aText).toBe('Added Line A current.sql to My workspace.');
    expect(render(<>{aOptions!.content}</>).container).toHaveTextContent('Added Line A current.sql to My workspace.');
    await act(async () => aOptions!.action!.onClick());
    expect(tabOf(sSelected).type).toBe('library');
});

it('keeps the tab of a file on its file, and offers the next version of a document that has its name', async () => {
    const sFile = tab('t1', 'shift.sql', '-- not its name\nSELECT 1;', { path: '/factory/' });
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'daily.sql', 4)] });
    await open([sFile], { kind: 'add', tabId: 't1' });
    const sModal = screen.getByTestId('library-add-modal');
    expect(nameBox()).toHaveValue('shift.sql');
    expect(sModal).toHaveTextContent('The file stays as it is. What is in the tab now is saved as a document.');
    type('daily.sql');
    expect(sModal).toHaveTextContent('daily.sql is already here at v4. This is saved as its next version.');
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Save as v5');
    type('shift.sql');
    await press('library-add-confirm');
    expect(tabOf('t1')).toMatchObject({ name: 'shift.sql', path: '/factory/', savedCode: false });
});

it('numbers a name that a document has, unless it was typed', async () => {
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'SQL.sql'), doc('d2', 'SQL 2.sql')] });
    await open([tab('t1', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't1' });
    expect(nameBox()).toHaveValue('SQL 3.sql');
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Add');
    type('SQL.sql');
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Save as v2');
});

it('takes the next number when a document got the offered name meanwhile, and asks when it was typed', async () => {
    await open([tab('t1', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't1' });
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'SQL.sql'), doc('d2', 'mine.sql')] });
    type('mine.sql');
    await press('library-add-confirm');
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Save as v2');
    await act(async () => ask(undefined));

    mockList.mockResolvedValue({ ok: true, data: [] });
    await act(async () => ask({ kind: 'add', tabId: 't1' }));
    // what another browser saved since
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'SQL.sql'), doc('d3', 'SQL 2.sql')] });
    await press('library-add-confirm');
    expect(mockCreate.mock.calls[0][0]).toBe('SQL 3.sql');
});

it('makes no second document of one whose answer was lost', async () => {
    await open([tab('t1', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't1' });
    mockCreate.mockResolvedValue({ ok: false, cause: 'failed', code: 'no-response', reason: '' });
    await press('library-add-confirm');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('The server did not answer.');
    // it was saved after all
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'SQL.sql')] });
    await press('library-add-confirm');
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(nameBox()).toHaveValue('SQL.sql');
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Save as v2');
});

it('stays open until what is added is answered', async () => {
    let answer: (aResult: object) => void = () => undefined;
    mockCreate.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open([tab('t1', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't1' });
    await press('library-add-confirm');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByTestId('library-add-modal')).toBeInTheDocument();
    await act(async () => answer({ ok: false, cause: 'failed', reason: 'disk is full' }));
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('disk is full');
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
});

it('keeps the name being typed when another tab turns out to be behind, and says that one was not saved', async () => {
    const sTold = jest.spyOn(Toast, 'error').mockReturnValue(undefined);
    let answer: (aResult: object) => void = () => undefined;
    mockSave.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mockList.mockResolvedValue({ ok: true, data: [doc('d1', 'daily.sql', 3)] });
    await open([tab('t1', 'daily.sql', 'SELECT 2;', { templateKey: 'workspace:d1@2' }), tab('t2', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't2' });
    type('shift.sql');
    let sEnd: Promise<string>;
    await act(async () => void (sEnd = saveTab('t1')));
    await act(async () => answer({ ok: false, cause: 'conflict', reason: '' }));
    expect(await sEnd!).toBe('failed');
    expect(nameBox()).toHaveValue('shift.sql');
    expect(sTold.mock.calls[0][0]).toContain('daily.sql');

    // trying again, once that dialog is closed, asks
    await act(async () => ask(undefined));
    mockSave.mockResolvedValue({ ok: false, cause: 'conflict', reason: '' });
    await act(async () => sTold.mock.calls[0][1]!.action!.onClick());
    expect(screen.getByTestId('document-newer-modal')).toHaveTextContent('v3');
});

it('leaves the focus where it was put, when the list comes late and numbers the name', async () => {
    let answer: (aResult: object) => void = () => undefined;
    mockList.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open([tab('t1', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't1' });
    screen.getByTestId('library-add-confirm').focus();
    await act(async () => answer({ ok: true, data: [doc('d1', 'SQL.sql')] }));
    expect(nameBox()).toHaveValue('SQL 2.sql');
    expect(screen.getByTestId('library-add-confirm')).toHaveFocus();
});

it.each(['', '  ', '.sql', ' .SQL '])('takes %p for no name', async (aName) => {
    await open([tab('t1', 'SQL', 'SELECT 1;')], { kind: 'add', tabId: 't1' });
    type(aName);
    await press('library-add-confirm');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('Enter a name.');
    expect(mockCreate).not.toHaveBeenCalled();
});

it.each([
    [{ type: 'dsh', name: 'Dashboard', dashboard: { panels: [{}, {}, {}] } }, '3 panels'],
    [{ code: '' }, 'Empty'],
    [{ code: ' \n ' }, 'Empty'],
])('says in one line what a tab with no text to look at holds: %#', async (aTab, aText) => {
    await open([{ ...tab('t1', 'SQL', ''), ...aTab }], { kind: 'add', tabId: 't1' });
    expect(screen.getByTestId('library-add-summary')).toHaveTextContent(aText);
    expect(screen.queryByTestId('library-add-content')).toBeNull();
});

it('names an analysis from another page', async () => {
    await open([{ ...HOME, id: 's1', type: 'studio', name: 'Analysis studio' }], { kind: 'studio', tabId: 's1', name: 'lines.studio' });
    expect(screen.getByTestId('studio-save-name')).toHaveValue('lines.studio');
    expect(screen.getByTestId('studio-save-modal')).toHaveClass('ground');
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByTestId('studio-save-modal')).toBeNull();
});
