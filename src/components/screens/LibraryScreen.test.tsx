import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { LibrarySide } from '@/components/side/Library';
import { deleteWorkspaceDoc, getWorkspaceDoc, getWorkspaceDocContent, isNameTooLong, listWorkspaceDocs, renameWorkspaceDoc, restoreWorkspaceDoc, saveWorkspaceDoc, createWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { DocumentBand, DocumentVersion } from './library/DocumentTab';
import { DocumentTabDialogs } from './library/DocumentTabDialogs';
import { useDocTab } from './library/useDocTab';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { getRecentDocuments } from '@/utils/recentFiles';
import { getTqlChart } from '@/api/repository/machiot';
import { postSplitter } from '@/api/repository/api';
import { exportToStage } from '@/api/repository/resultExport';
import { listStages } from '@/api/repository/stages';
import { clearDrafts } from './library/drafts';
import { LibraryScreen } from './LibraryScreen';

jest.mock('@/api/repository/machiot', () => ({ ...jest.requireActual('@/api/repository/machiot'), getTqlChart: jest.fn() }));
jest.mock('@/api/repository/api', () => ({ ...jest.requireActual('@/api/repository/api'), postSplitter: jest.fn() }));
jest.mock('@/api/repository/resultExport', () => ({ ...jest.requireActual('@/api/repository/resultExport'), exportToStage: jest.fn() }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn() }));
jest.mock('@/api/repository/currentDatabase', () => ({ ...jest.requireActual('@/api/repository/currentDatabase'), ensureCurrentDatabase: async () => undefined }));
jest.mock('@/api/repository/queryHistory', () => ({ ...jest.requireActual('@/api/repository/queryHistory'), recordQueryRun: jest.fn() }));
jest.mock('react-virtuoso', () => ({
    ...jest.requireActual('react-virtuoso'),
    TableVirtuoso: ({ data, itemContent }: any) => <table><tbody>{data.map((aItem: any, i: number) => <tr key={i}>{itemContent(i, aItem)}</tr>)}</tbody></table>,
}));
jest.mock('./catalog/DataGrid', () => ({
    DataGrid: ({ columns, rows, onEndReached }: any) => <pre data-testid="grid" onClick={onEndReached}>{[columns, ...rows].map((aRow: any[]) => aRow.join(',')).join('|')}</pre>,
}));

jest.mock('@/api/repository/workspaceDocs', () => ({
    ...jest.createMockFromModule<object>('@/api/repository/workspaceDocs'),
    arrangeWorkspaces: jest.requireActual('@/api/repository/workspaceDocs').arrangeWorkspaces,
    withFolders: jest.requireActual('@/api/repository/workspaceDocs').withFolders,
}));
// drawn from what the server answers, and with the server's chart scripts: only that they are asked for is checked here
jest.mock('./library/DashboardCharts', () => ({ usePreviewBoard: () => undefined, PreviewPanel: ({ name, shownAs }: any) => <i data-testid="panel" title={shownAs}>{name}</i> }));
jest.mock('./library/TazCharts', () => ({ useRollups: () => undefined, TazChart: ({ panel }: any) => <i data-testid="chart">{panel.title}</i> }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: ({ pContents }: any) => <p>{pContents}</p> }));
jest.mock('@/components/monaco/CodeView', () => ({
    CodeView: ({ text }: any) => <pre data-testid="code">{Array.isArray(text) ? text.map((aLine: any) => `${aLine.mark ?? ' '}${aLine.text}`).join('|') : text}</pre>,
}));

jest.mock('@/components/monaco/MonacoEditor', () => ({
    MonacoEditor: ({ pText, onChange, onRunCode }: any) => (
        <textarea data-testid="editor" value={pText} onChange={(aEvent) => onChange(aEvent.target.value)} onKeyDown={(aEvent) => aEvent.key === 'Enter' && onRunCode(pText)} />
    ),
}));

const mock = <T extends (...aArgs: any[]) => any>(aFunction: T) => aFunction as unknown as jest.Mock;
const doc = (aVersion: number) => ({ id: 'd1', name: 'daily.sql', kind: 'sql', version: aVersion, updated: 1766370000000, workspace: 'default' });
const view = (aVersion: number, aContent = `SELECT ${aVersion};`) => ({
    ...doc(aVersion),
    content: aContent,
    changes: Array.from({ length: aVersion }, (_, i) => ({ revision: aVersion - i, action: 'save', at: 1766370000000 })),
});
const good = <T,>(data: T) => ({ ok: true, data });
const listed = (docs: object[], workspaces: object[] = [{ id: 'default' }]) => good({ docs, workspaces });
const bad = (cause: string, reason = 'disk is full') => ({ ok: false, cause, reason });

const SQL_TAB = { id: 't1', type: 'sql', name: 'daily', code: 'SELECT 9;', savedCode: false, path: '' };
/** Every workspace starts folded. */
const openAll = async () => {
    for (const aRow of document.querySelectorAll('[data-workspace] > :first-child')) await act(async () => void fireEvent.click(aRow));
};
/** With the first document picked, unless `aIsOpened` is false. */
const show = async (aBoards: any[] = [], aIsOpened = true) => {
    render(
        <TabsTestRoot initialBoards={aBoards}>
            <LibrarySide />
            <LibraryScreen />
        </TabsTestRoot>,
    );
    await act(async () => {});
    if (!aIsOpened) return;
    await openAll();
    const [sFirst] = screen.queryAllByTestId(/^library-item-/);
    if (sFirst) await act(async () => void fireEvent.click(sFirst));
};
const click = async (aId: string) => {
    await act(async () => {
        fireEvent.click(screen.getByTestId(aId));
    });
};
/** With the list of versions. */
const showVersions = async () => {
    await show();
    await click('library-show-versions');
};
const code = () => (screen.queryByTestId('editor') as HTMLTextAreaElement | null)?.value ?? screen.getByTestId('code').textContent;

beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
    clearDrafts();
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2)]));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(2)));
    mock(getWorkspaceDocContent).mockResolvedValue(good('SELECT 1;'));
});

it('shows the latest version, and an older one beside what changed since', async () => {
    await showVersions();
    // the list is opened to see what changed
    expect(code()).toBe('-SELECT 1;|+SELECT 2;');
    expect(screen.queryByTestId('library-restore')).toBeNull();
    await click('library-look-content');
    expect(code()).toBe('SELECT 2;');
    // picking a version, the one on screen too, asks for the same
    await click('library-version-2');
    expect(code()).toBe('-SELECT 1;|+SELECT 2;');
    await click('library-version-1');
    expect(code()).toBe('SELECT 1;');
    // the first version has nothing before it
    expect(screen.queryByTestId('library-look-changes')).toBeNull();
    await click('library-look-latest');
    expect(code()).toBe('-SELECT 1;|+SELECT 2;');
    expect(screen.getByTestId('library-content')).toHaveTextContent('In v2: 1 line added, 1 removed');
    // the latest has no later one: what it changed itself
    await click('library-version-2');
    expect(screen.getByTestId('library-look-changes')).toHaveAttribute('aria-pressed', 'true');
    expect(code()).toBe('-SELECT 1;|+SELECT 2;');
});

const versions = (aContents: Record<number, unknown>) => {
    const sLatest = Math.max(...Object.keys(aContents).map(Number));
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(sLatest)]));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(sLatest, aContents[sLatest] as string)));
    mock(getWorkspaceDocContent).mockImplementation(async (_aId: string, aRevision: number) => (typeof aContents[aRevision] === 'string' ? good(aContents[aRevision]) : aContents[aRevision]));
};
const row = (aRevision: number) => screen.getByTestId(`library-version-${aRevision}`);

it('says beside each version how much it changed, once the others are read', async () => {
    versions({ 1: 'a', 2: 'a\nb', 3: 'a\nb', 4: 'c\nb' });
    await showVersions();
    expect(row(4)).toHaveTextContent('+1−1');
    expect(row(3)).toHaveTextContent('No change');
    expect(row(2)).toHaveTextContent('+1');
    expect(row(2)).toHaveAccessibleName(/^v2, .*, 1 line added$/);
    expect(row(1)).toHaveTextContent('First saved');
});

it('leaves unknown what a version that could not be read changed, and reads it again when asked', async () => {
    versions({ 1: 'a', 2: bad('failed', 'no answer'), 3: 'c', 4: 'd' });
    await showVersions();
    expect(row(4)).toHaveTextContent('+1−1');
    expect(row(3)).toHaveTextContent('Unknown');
    expect(row(2)).toHaveTextContent('Unknown');
    await click('library-version-3');
    await click('library-look-changes');
    expect(screen.getByText('Could not load v2')).toBeInTheDocument();
    expect(screen.getByTestId('library-content')).toHaveTextContent('no answer');
    mock(getWorkspaceDocContent).mockResolvedValue(good('b'));
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(code()).toBe('-b|+c');
    expect(row(3)).toHaveTextContent('+1−1');
});

it('keeps the versions out of sight until they are asked for, and a version alone has nothing to compare', async () => {
    versions({ 1: 'a' });
    await show();
    expect(screen.queryByTestId('library-versions')).toBeNull();
    expect(screen.getByTestId('library-show-versions')).toHaveTextContent('Versions 1');
    await click('library-show-versions');
    expect(screen.getByTestId('library-versions')).toBeInTheDocument();
    expect(screen.queryByTestId('library-look-content')).toBeNull();
    expect(row(1)).toHaveTextContent('First saved');
    // closed from the list, the focus is on what opens it again
    await click('library-versions-close');
    expect(screen.queryByTestId('library-versions')).toBeNull();
    expect(screen.getByTestId('library-show-versions')).toHaveFocus();
});

it('names the panels a dashboard version changed, and shows only those', async () => {
    const dsh = (...aNames: string[]) =>
        JSON.stringify({ type: 'dsh', dashboard: { variables: [], timeRange: { start: '', end: '', refresh: 'Off' }, title: 'D', panels: aNames.map((title, x) => ({ id: title, title, x, y: 0, w: 1, h: 7 })) } });
    versions({ 1: dsh('Oven'), 2: dsh('Oven', 'Press') });
    mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(2, dsh('Oven', 'Press')), kind: 'dsh' }));
    await showVersions();
    await click('library-look-content');
    expect(screen.getAllByTestId('panel').map((aPanel) => aPanel.textContent)).toEqual(['Oven', 'Press']);
    expect(row(2)).toHaveTextContent('Pressadded');
    await click('library-look-changes');
    expect(screen.getAllByTestId('panel').map((aPanel) => aPanel.textContent)).toEqual(['Press']);
    expect(screen.getByTestId('library-content')).toHaveTextContent('1 panel unchanged');
});

it('tells where the panels stood and stand, and how a changed one was set and is', async () => {
    const PANEL = { type: 'Line', y: 0, w: 18, h: 8 };
    const board = (...aPanels: object[]) =>
        JSON.stringify({ type: 'dsh', dashboard: { variables: [], timeRange: { start: '', end: '', refresh: 'Off' }, title: 'D', panels: aPanels.map((aPanel, i) => ({ ...PANEL, id: `p${i}`, ...aPanel })) } });
    const sOld = board({ title: 'Oven', x: 0 }, { title: 'Press', x: 18 }, { title: 'Pump', x: 0, y: 8 });
    // the editor gives a changed panel another id
    const sNew = board({ id: 'p9', title: 'Oven', x: 0, type: 'Bar' }, { title: 'Press', x: 18, w: 9 }, { title: 'Pump', x: 18, y: 8 });
    versions({ 1: sOld, 2: sNew });
    mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(2, sNew), kind: 'dsh' }));
    await showVersions();
    expect(row(2)).toHaveTextContent('Ovenchanged +2');
    expect(row(2)).toHaveAccessibleName(/Oven changed \(Chart type\), Press resized, Pump moved$/);
    await click('library-look-changes');
    const sLayout = screen.getByTestId('library-layout');
    const how = (aVersion: number) =>
        [...within(sLayout).getByRole('group', { name: `Layout of v${aVersion}` }).children].map((aBox) => [aBox.textContent, aBox.getAttribute('data-how')].filter(Boolean).join(' '));
    expect(how(1)).toEqual(['Oven', 'Press resized', 'Pump moved']);
    expect(how(2)).toEqual(['Oven', 'Press resized', 'Pump moved']);
    expect(sLayout).toHaveTextContent('ResizedPressWidth50%25%');
    expect(sLayout).toHaveTextContent('MovedPump');
    // only what is set differently is drawn: a panel that moved looks the same
    const sSettings = screen.getAllByTestId('library-settings');
    expect(sSettings[sSettings.length - 1]).toHaveTextContent('Chart typeLineBar');
    expect(screen.getAllByTestId('panel').map((aPanel) => aPanel.textContent)).toEqual(['Oven', 'Oven']);
    // each under its version: the name is told already
    expect(screen.getAllByTestId('panel').map(({ title }) => title)).toEqual(['v1', 'v2']);
});

it('gives the focus back to the page when a refused restore is closed without a look', async () => {
    await showVersions();
    await click('library-version-1');
    mock(restoreWorkspaceDoc).mockResolvedValue(bad('conflict'));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
    await click('library-restore');
    expect(screen.getByTestId('library-conflict-modal')).toHaveTextContent('v3 was saved');
    // the button that had the focus went out while it worked
    fireEvent.click(within(screen.getByTestId('library-conflict-modal')).getAllByRole('button', { name: 'Close' }).at(-1)!);
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-screen-title'));
});

it('stays on the first document when another comes before it', async () => {
    const other = { ...doc(1), id: 'd2', name: 'b.sql', updated: doc(1).updated + 1000 };
    await show();
    mock(listWorkspaceDocs).mockResolvedValue(listed([other, doc(2)]));
    await click('library-refresh');
    expect(screen.getByRole('heading', { name: 'daily.sql' })).toBeInTheDocument();
});

it('reads the document again with the list, after it could not be read', async () => {
    await showVersions();
    mock(listWorkspaceDocs).mockImplementation(async () => listed([doc(3)]));
    mock(getWorkspaceDoc).mockResolvedValue(bad('failed'));
    await click('library-refresh');
    expect(screen.queryByTestId('library-version-3')).toBeNull();
    mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
    await click('library-refresh');
    expect(row(3)).toHaveAttribute('aria-current', 'true');
    const sReads = mock(getWorkspaceDoc).mock.calls.length;
    await click('library-refresh');
    expect(getWorkspaceDoc).toHaveBeenCalledTimes(sReads);
});

it('restores an older version as a new one', async () => {
    mock(restoreWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 1;')));
    await showVersions();
    await click('library-version-1');
    await click('library-restore');
    expect(restoreWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 1);
    expect(await screen.findByTestId('library-version-3')).toHaveAttribute('aria-current', 'true');
    expect(getWorkspaceDoc).toHaveBeenCalledTimes(1);
});

it('opens no document by itself, on coming in or once the one shown is deleted', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(deleteWorkspaceDoc).mockResolvedValue(good(undefined));
    await show([], false);
    expect(screen.getByText('No document selected')).toBeInTheDocument();
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
    expect(getWorkspaceDoc).not.toHaveBeenCalled();
    await openAll();
    await click('library-item-d1');
    expect(code()).toBe('SELECT 2;');
    await click('library-delete');
    await click('library-delete-confirm');
    expect(screen.getByText('No document selected')).toBeInTheDocument();
    expect(getWorkspaceDoc).toHaveBeenCalledTimes(1);
});

it('reads a document again when it is picked back before the other one came', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => (aId === 'd2' ? new Promise(() => {}) : Promise.resolve(good(view(2)))));
    await show();
    await click('library-item-d2');
    expect(screen.queryByTestId('code')).toBeNull();
    await click('library-item-d1');
    expect(code()).toBe('SELECT 2;');
});

it('says a newer version was saved, and leaves the version on screen until asked', async () => {
    mock(restoreWorkspaceDoc).mockResolvedValue(bad('conflict'));
    await showVersions();
    await click('library-version-1');
    mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
    await click('library-restore');
    expect(screen.getByText(/v3 was saved while you had this document open/)).toBeInTheDocument();
    expect(screen.getByTestId('library-version-1')).toHaveAttribute('aria-current', 'true');
    await click('library-conflict-show');
    expect(screen.getByTestId('library-version-3')).toHaveAttribute('aria-current', 'true');
});

it('keeps the delete dialog open with the reason when it fails, and drops the document when it works', async () => {
    mock(deleteWorkspaceDoc).mockResolvedValueOnce(bad('failed')).mockResolvedValue(good(undefined));
    await show();
    // picked in the list, it is one of Home's recent files
    await click('library-item-d1');
    expect(getRecentDocuments().map(({ path }) => path)).toEqual(['workspace:d1']);
    await click('library-delete');
    await click('library-delete-confirm');
    expect(screen.getByTestId('library-delete-modal')).toHaveTextContent('disk is full');
    expect(getRecentDocuments()).toHaveLength(1);
    await click('library-delete-confirm');
    await waitFor(() => expect(screen.queryByTestId('library-delete-modal')).toBeNull());
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
    expect(getRecentDocuments()).toEqual([]);
});

it('says a document deleted elsewhere is gone, once the list is read again', async () => {
    await show();
    await click('library-item-d1');
    mock(listWorkspaceDocs).mockResolvedValue(listed([{ ...doc(1), id: 'd2', name: 'b.sql' }]));
    await click('library-refresh');
    expect(screen.getByText('This document is not here')).toBeInTheDocument();
    expect(screen.queryByTestId('library-open')).toBeNull();
});

it('locks the restore of a version it could not read, and reads it again', async () => {
    mock(getWorkspaceDocContent).mockResolvedValue(bad('failed'));
    await showVersions();
    await click('library-version-1');
    expect(screen.getByText('Could not load v1')).toBeInTheDocument();
    expect(screen.getByTestId('library-restore')).toBeDisabled();
    mock(getWorkspaceDocContent).mockResolvedValue(good('SELECT 1;'));
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(code()).toBe('SELECT 1;');
});

it('updates the save dialog language without losing the draft name or the server error', async () => {
    await show([SQL_TAB]);
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    const name = screen.getByTestId('library-add-name');
    fireEvent.change(name, { target: { value: '월별 Report' } });
    mock(createWorkspaceDoc).mockResolvedValueOnce(bad('failed', 'disk is full'));
    await click('library-add-confirm');

    const language = i18n.language;
    try {
        for (const [code, title] of [
            ['ko', '내 작업 공간에 추가'],
            ['ja', 'マイワークスペースに追加'],
            ['zh', '添加到我的工作区'],
            ['en', 'Add to My workspace'],
        ]) {
            await act(async () => { await i18n.changeLanguage(code); });
            const dialog = screen.getByTestId('library-add-modal');
            expect(dialog).toHaveTextContent(title);
            expect(dialog).toHaveTextContent('disk is full');
            expect(screen.getByTestId('library-add-name')).toHaveValue('월별 Report');
        }
        expect(createWorkspaceDoc).toHaveBeenCalledTimes(1);
        expect(createWorkspaceDoc).toHaveBeenCalledWith('월별 Report.sql', 'sql', SQL_TAB.code, 'default', undefined);
        expect(saveWorkspaceDoc).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage(language); });
    }
});

it('saves an open tab as the next version of the document with its name, or as a new one', async () => {
    mock(saveWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 9;')));
    mock(createWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd2', name: 'other.sql' }));
    await show([SQL_TAB, { ...SQL_TAB, id: 't2', name: 'SQL', code: '-- line B: *current*\nSELECT 8;' }]);
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Save as v3');
    await click('library-add-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');

    // the first tab is that document's now, with nothing new in it
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    expect(screen.queryByTestId('library-add-row-t1')).toBeNull();
    // a tab without a name of its own is offered its first comment
    expect(screen.getByTestId('library-add-name')).toHaveValue('line B current.sql');
    fireEvent.change(screen.getByTestId('library-add-name'), { target: { value: 'other' } });
    await click('library-add-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledWith('other.sql', 'sql', '-- line B: *current*\nSELECT 8;', 'default', undefined);
});

const two = () => {
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => Promise.resolve(good(aId === 'd2' ? { ...view(1, 'B'), id: 'd2', name: 'b.sql' } : view(3))));
};

it.each([
    ['a restore', good(view(3, 'SELECT 1;'))],
    ['a conflict', bad('conflict')],
])('%s answered after another document was picked leaves that one as it is', async (_name, aAnswer) => {
    two();
    let answer!: (aValue: unknown) => void;
    mock(restoreWorkspaceDoc).mockReturnValue(new Promise((aResolve) => (answer = aResolve)));
    await showVersions();
    await click('library-version-1');
    await click('library-restore');
    await click('library-item-d2');
    await act(async () => answer(aAnswer));
    expect(code()).toBe('B');
    expect(screen.queryByTestId('library-conflict-modal')).toBeNull();
});

it('reads the list before it makes a new document: never a second one of a name', async () => {
    mock(createWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd9' }));
    mock(saveWorkspaceDoc).mockResolvedValue(good(view(3)));
    mock(listWorkspaceDocs).mockResolvedValue(listed([]));
    await show([SQL_TAB]);
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    mock(listWorkspaceDocs).mockResolvedValue(bad('failed'));
    await click('library-add-confirm');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('disk is full');
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2)]));
    await click('library-add-confirm');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('daily.sql is already here at v2');
    expect(createWorkspaceDoc).not.toHaveBeenCalled();
    await click('library-add-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');
});

it('does not offer to save again what was saved and could not be read back', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(listed([]));
    mock(createWorkspaceDoc).mockResolvedValue(bad('unread'));
    await show([SQL_TAB]);
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    await click('library-add-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
});

it('reformats dates without reloading the document or changing the selected version', async () => {
    const now = Date.now();
    const old = new Date(2020, 11, 7, 8, 9).getTime();
    const latest = view(2);
    latest.changes[0].at = now;
    latest.changes[1].at = old;
    mock(listWorkspaceDocs).mockResolvedValue(listed([{ ...doc(2), updated: now }]));
    mock(getWorkspaceDoc).mockResolvedValue(good(latest));
    await showVersions();
    await click('library-version-1');
    const selected = screen.getByTestId('library-version-1');
    const shown = screen.getByTestId('library-content');
    expect(shown).toHaveTextContent('Dec 7 08:09');
    expect(screen.getByTestId('library-item-d1')).toHaveTextContent('Today');
    // Both the panel and screen fetch on mount. Count only requests triggered by the language change.
    mock(listWorkspaceDocs).mockClear();
    mock(getWorkspaceDoc).mockClear();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('library-item-d1')).toHaveTextContent('오늘');
        expect(shown).toHaveTextContent('12월 7일 08:09');
        expect(selected).toHaveAttribute('aria-current', 'true');
        expect(code()).toBe('SELECT 1;');
        expect(listWorkspaceDocs).not.toHaveBeenCalled();
        expect(getWorkspaceDoc).not.toHaveBeenCalled();
        expect(getWorkspaceDocContent).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates an oversized document warning but leaves an identical server message alone', async () => {
    const { createWorkspaceDoc: create } = jest.requireActual<typeof import('@/api/repository/workspaceDocs')>('@/api/repository/workspaceDocs');
    const failure = await create('daily.sql', 'sql', '가'.repeat(180_000), 'default');
    const server = 'The document is larger than 512 KiB.';
    mock(saveWorkspaceDoc).mockResolvedValueOnce(failure).mockResolvedValueOnce(bad('failed', server));
    await show([SQL_TAB]);
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    await click('library-add-confirm');
    const dialog = screen.getByTestId('library-add-modal');
    expect(dialog).toHaveTextContent(server);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(dialog).toHaveTextContent('문서 크기가 512 KiB를 초과했습니다.');
        expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
        await click('library-add-confirm');
        expect(dialog).toHaveTextContent(server);
        expect(screen.getByTestId('library-add-name')).toHaveValue('daily.sql');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('uses the file parser translation for a broken worksheet and keeps the original text', async () => {
    const content = '{"keep":"as written"}';
    mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(2, content), kind: 'wrk' }));
    await show();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('library-content')).toHaveTextContent('Worksheet 파일이 아닙니다: "data" 항목이 없습니다.');
        expect(code()).toBe(content);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

describe('a new name', () => {
    const field = () => screen.getByTestId('library-rename-field');
    const type = (aValue: string) => fireEvent.change(field(), { target: { value: aValue } });
    const key = (aKey: string) => act(async () => void fireEvent.keyDown(field(), { key: aKey }));

    it('is a new version; the kind stays, and Esc or the same name makes none', async () => {
        mock(renameWorkspaceDoc).mockResolvedValue(good({ ...view(3, 'SELECT 2;'), name: 'weekly.sql' }));
        await show();
        await click('library-rename');
        expect(field()).toHaveValue('daily');
        type('x');
        await key('Escape');
        await click('library-rename');
        // the title takes the focus a frame after the field closes, and not from one opened again by then
        await act(async () => void (await new Promise(requestAnimationFrame)));
        await key('Enter');
        expect(renameWorkspaceDoc).not.toHaveBeenCalled();
        await click('library-rename');
        type('weekly');
        await key('Enter');
        expect(renameWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'weekly.sql');
        expect(screen.getByRole('heading', { name: 'weekly.sql' })).toBeInTheDocument();
        expect(screen.getByTestId('library-item-d1')).toHaveTextContent('weekly.sql');
    });

    it('says beside the field why it is refused, and is given up on a press outside', async () => {
        two();
        await show();
        await click('library-rename');
        type(' ');
        await key('Enter');
        expect(screen.getByText('Enter a name.')).toBeInTheDocument();
        type('b');
        await key('Enter');
        expect(screen.getByText('There is a document with this name.')).toBeInTheDocument();
        await act(async () => field().blur());
        expect(screen.queryByTestId('library-rename-field')).toBeNull();
        expect(renameWorkspaceDoc).not.toHaveBeenCalled();
    });

    it('leaves out the ending of an analysis too, and is refused when the table would cut it', async () => {
        const sName = { name: 'motors.studio', kind: 'analysis' };
        mock(listWorkspaceDocs).mockResolvedValue(listed([{ ...doc(2), ...sName }]));
        mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(2, '{}'), ...sName }));
        mock(isNameTooLong).mockImplementation((aName) => aName.length > 40);
        await show();
        await click('library-rename');
        expect(field()).toHaveValue('motors');
        type('x'.repeat(40));
        await key('Enter');
        expect(screen.getByText('This name is too long.')).toBeInTheDocument();
        expect(renameWorkspaceDoc).not.toHaveBeenCalled();
    });

    it('is asked for in the side panel, as deleting is', async () => {
        two();
        await show();
        fireEvent.contextMenu(screen.getByTestId('library-item-d2'));
        await click('library-menu-rename');
        expect(field()).toHaveValue('b');
        await key('Escape');
        fireEvent.contextMenu(screen.getByTestId('library-item-d1'));
        await click('library-menu-delete');
        expect(screen.getByTestId('library-delete-modal')).toHaveTextContent('daily.sql');
    });
});

it('lists the kinds picked, and says so until it is cleared', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2), { ...doc(1), id: 'd2', name: 'a.dsh', kind: 'dsh' }, { ...doc(1), id: 'd3', name: 'c.tql', kind: 'tql' }]));
    await show();
    await click('library-filter');
    await click('library-filter-dsh');
    await click('library-filter-tql');
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
    expect(screen.getByTestId('library-filter-summary')).toHaveTextContent('Dashboard, TQL only · 2 shown');
    await click('library-filter-clear');
    expect(screen.getByTestId('library-item-d1')).toBeInTheDocument();
});

it('with no tab to add, leads to where one starts: the SQL editor, or Stages', async () => {
    await show();
    await click('library-workspace-add-default');
    await click('library-menu-add-document');
    expect(screen.getByTestId('library-add-list')).toHaveTextContent('No open tab has anything to save. Open SQL editor · Open Stages');
    expect(screen.getByTestId('library-add-confirm')).toBeDisabled();
    await click('library-add-show-stages');
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
});

describe('a blank document', () => {
    const made = (aName: string, aKind: string, aWorkspace: string) => ({ ...view(1, ''), id: 'new', name: aName, kind: aKind, workspace: aWorkspace });
    beforeEach(() => {
        mock(createWorkspaceDoc).mockImplementation(async (aName: string, aKind: string, _content: string, aWorkspace: string) => {
            const sNew = made(aName, aKind, aWorkspace);
            mock(getWorkspaceDoc).mockResolvedValue(good(sNew));
            return good(sNew);
        });
    });

    it('is made and opened from its workspace, once, with a name of its own in its workspace', async () => {
        const sHere = { ...doc(1), id: 'd2', name: 'Untitled.sql', workspace: 'w2' };
        mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2), sHere], [{ id: 'default' }, { id: 'w2', name: 'Line A' }]));
        await show();
        await click('library-workspace-add-w2');
        await click('library-menu-add-document');
        const sItem = screen.getByTestId('library-new-sql');
        await act(async () => {
            fireEvent.click(sItem);
            fireEvent.click(sItem);
        });
        expect(mock(createWorkspaceDoc).mock.calls.map((aCall) => aCall.slice(0, 4))).toEqual([['Untitled 2.sql', 'sql', '', 'w2']]);
        expect(screen.getByRole('heading', { name: 'Untitled 2.sql' })).toBeInTheDocument();
        expect(screen.getByTestId('editor')).toHaveValue('');
    });

    it('is made in the add dialog, in the workspace picked there; a CSV starts as text', async () => {
        mock(listWorkspaceDocs).mockResolvedValue(listed([]));
        await show();
        await click('library-empty-add');
        await click('library-new-csv');
        expect(mock(createWorkspaceDoc).mock.calls[0].slice(0, 4)).toEqual(['Untitled.csv', 'csv', '', 'default']);
        expect(screen.queryByTestId('library-add-modal')).toBeNull();
        expect(screen.getByTestId('editor')).toHaveValue('');
    });

    it.each([['no document', []], ['none picked', [doc(2)]]])('is offered in every kind the add dialog has, and made once, with %s', async (_, aDocs) => {
        mock(listWorkspaceDocs).mockResolvedValue(listed(aDocs));
        await show([], false);
        const sHere = within(screen.getByRole('region', { name: 'Create a blank document' })).getAllByRole('button').map((aButton) => aButton.textContent);
        expect(sHere.length).toBeGreaterThan(10);
        await click('library-empty-add');
        const sDialog = within(screen.getByTestId('library-add-modal'));
        expect(within(sDialog.getByRole('region', { name: 'Create a blank document' })).getAllByRole('button').map((aButton) => aButton.textContent)).toEqual(sHere);
        await act(async () => void fireEvent.click(sDialog.getByText('Cancel')));
        const sButton = screen.getByTestId('library-empty-md');
        await act(async () => {
            fireEvent.click(sButton);
            fireEvent.click(sButton);
        });
        expect(mock(createWorkspaceDoc).mock.calls.map((aCall) => aCall.slice(0, 4))).toEqual([['Untitled.md', 'md', '', 'default']]);
        expect(screen.getByRole('heading', { name: 'Untitled.md' })).toBeInTheDocument();
    });

    it.each(['wrk', 'dsh', 'taz'])('that is a %s has what its editor starts with, and opens there with nothing to save', async (aKind) => {
        mock(listWorkspaceDocs).mockResolvedValue(listed([]));
        let read: ReturnType<typeof useReadTabsTransaction>;
        const Tabs = () => {
            read = useReadTabsTransaction();
            return null;
        };
        render(
            <TabsTestRoot initialBoards={[]}>
                <Tabs />
                <LibraryScreen />
            </TabsTestRoot>,
        );
        await act(async () => {});
        await click(`library-empty-${aKind}`);
        const [sName, sKind, sContent] = mock(createWorkspaceDoc).mock.calls[0];
        expect([sName, sKind]).toEqual([`Untitled.${aKind}`, aKind]);
        expect(JSON.parse(sContent)).toEqual(expect.any(Object));
        const sTab = read!.getBoards().find(({ id }) => id === read!.getSelectedTabId())!;
        expect(sTab).toMatchObject({ type: aKind, name: `Untitled.${aKind}`, templateKey: 'workspace:new@1' });
        expect(isBoardSaved(sTab)).toBe(true);
        expect(screen.queryByTestId('library-add-modal')).toBeNull();
    });

    it('is tried again where the first save stopped', async () => {
        mock(listWorkspaceDocs).mockResolvedValue(listed([]));
        const setup = { steps: ['ok', 'fail', 'wait', 'wait', 'wait'].map((state) => ({ state, ms: 0 })), failure: { at: 1, cause: 'refused', reason: 'disk is full', diffs: [] } };
        mock(createWorkspaceDoc).mockResolvedValueOnce({ ...bad('failed'), setup });
        await show();
        await click('library-empty-tql');
        expect(screen.getByTestId('library-setup-modal')).toHaveTextContent('disk is full');
        await click('library-setup-retry');
        expect(screen.queryByTestId('library-setup-modal')).toBeNull();
        expect(mock(createWorkspaceDoc).mock.calls[1].slice(0, 4)).toEqual(['Untitled.tql', 'tql', '', 'default']);
    });
});

describe("a document's tab", () => {
    const TAB = { ...SQL_TAB, name: 'daily.sql', code: 'SELECT 9;', savedCode: 'SELECT 2;', templateKey: 'workspace:d1@2' };
    const Editor = () => {
        const { save } = useDocTab();
        const { updateBoards } = useTabRuntimeCommands();
        const tab = useReadTabsTransaction();
        return (
            <>
                <DocumentVersion tabId="t1" />
                <DocumentBand tabId="t1" />
                <DocumentTabDialogs />
                <button data-testid="save" onClick={() => void save('t1')} />
                <button data-testid="edit" onClick={() => updateBoards((aBoards) => aBoards.map((aBoard) => (aBoard.id === 't1' ? { ...aBoard, code: 'SELECT 10;' } : aBoard)))} />
                <button data-testid="read" onClick={(aEvent) => (aEvent.currentTarget.textContent = JSON.stringify(tab.getBoards().find(({ id }) => id === 't1')))} />
            </>
        );
    };
    const edit = async (aTab = TAB) => {
        render(
            <TabsTestRoot initialBoards={[aTab] as any}>
                <LibrarySide />
                <LibraryScreen />
                <Editor />
            </TabsTestRoot>,
        );
        await act(async () => {});
    };
    const tab = async () => {
        await click('read');
        return JSON.parse(screen.getByTestId('read').textContent!);
    };

    it('is saved as the next version, and then has nothing to save', async () => {
        mock(saveWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 9;')));
        await edit();
        await click('save');
        expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2, name: 'daily.sql' }), 'SELECT 9;');
        expect(screen.getByTestId('document-version')).toHaveTextContent('v3');
        await click('save');
        expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
        await expect(tab()).resolves.toMatchObject({ savedCode: 'SELECT 9;', path: '' });
    });

    it('is saved again when it was changed and saved while the first save was on its way', async () => {
        let answer!: (aResult: unknown) => void;
        mock(saveWorkspaceDoc)
            .mockReturnValueOnce(new Promise((aResolve) => (answer = aResolve)))
            .mockResolvedValue(good(view(4, 'SELECT 10;')));
        await edit();
        await click('save');
        await click('edit');
        await click('save');
        expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
        await act(async () => answer(good(view(3, 'SELECT 9;'))));
        expect(saveWorkspaceDoc).toHaveBeenCalledTimes(2);
        expect(saveWorkspaceDoc).toHaveBeenLastCalledWith(expect.objectContaining({ version: 3 }), 'SELECT 10;');
        await expect(tab()).resolves.toMatchObject({ code: 'SELECT 10;', savedCode: 'SELECT 10;', templateKey: 'workspace:d1@4' });
    });

    it('is saved once when it was asked twice', async () => {
        mock(saveWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 9;')));
        await edit();
        await act(async () => {
            fireEvent.click(screen.getByTestId('save'));
            fireEvent.click(screen.getByTestId('save'));
        });
        expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
    });

    it('asks before it is saved over a version it has not seen', async () => {
        mock(saveWorkspaceDoc).mockResolvedValueOnce(bad('conflict')).mockResolvedValue(good(view(4, 'SELECT 9;')));
        await edit();
        mock(listWorkspaceDocs).mockResolvedValue(listed([doc(3)]));
        await click('save');
        expect(screen.getByTestId('document-newer-modal')).toHaveTextContent('v3 was saved while you were editing v2.');
        expect(screen.getByTestId('document-band')).toHaveTextContent('v3 was saved.');
        await click('document-newer-save');
        expect(saveWorkspaceDoc).toHaveBeenLastCalledWith(expect.objectContaining({ version: 3 }), 'SELECT 9;');
        expect(screen.queryByTestId('document-newer-modal')).toBeNull();
        expect(screen.getByTestId('document-version')).toHaveTextContent('v4');
    });

    it('keeps its own content over a newer version, or is saved as a copy', async () => {
        mock(listWorkspaceDocs).mockResolvedValue(listed([doc(3)]));
        await edit();
        await click('document-band-copy');
        expect(screen.getByTestId('library-add-name')).toHaveValue('daily copy.sql');
        await act(async () => void fireEvent.click(screen.getByText('Cancel')));
        await click('document-band-keep');
        expect(screen.queryByTestId('document-band')).toBeNull();
        await expect(tab()).resolves.toMatchObject({ code: 'SELECT 9;', savedCode: 'SELECT 2;', templateKey: 'workspace:d1@3' });
    });

    it('takes the new name and version of its document, and stays edited', async () => {
        mock(renameWorkspaceDoc).mockResolvedValue(good({ ...view(3, 'SELECT 2;'), name: 'weekly.sql' }));
        await edit();
        await openAll();
        await click('library-item-d1');
        await click('library-rename');
        fireEvent.change(screen.getByTestId('library-rename-field'), { target: { value: 'weekly' } });
        await act(async () => void fireEvent.keyDown(screen.getByTestId('library-rename-field'), { key: 'Enter' }));
        await expect(tab()).resolves.toMatchObject({ name: 'weekly.sql', templateKey: 'workspace:d1@3', code: 'SELECT 9;', savedCode: 'SELECT 2;' });
        expect(screen.queryByTestId('document-band')).toBeNull();
    });

    it('keeps what was typed while the save was out as unsaved', async () => {
        let answer!: (aValue: unknown) => void;
        mock(saveWorkspaceDoc).mockReturnValue(new Promise((aResolve) => (answer = aResolve)));
        await edit();
        await click('save');
        await click('edit');
        await act(async () => answer(good(view(3, 'SELECT 9;'))));
        await expect(tab()).resolves.toMatchObject({ code: 'SELECT 10;', savedCode: 'SELECT 9;' });
    });

    it('says when its document is gone', async () => {
        mock(listWorkspaceDocs).mockResolvedValue(listed([]));
        await edit();
        expect(screen.getByTestId('document-band')).toHaveTextContent('This document was deleted.');
        await click('document-band-add');
        expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Add');
    });
});

describe('a text changed where it is shown', () => {
    const type = (aText: string) => fireEvent.change(screen.getByTestId('editor'), { target: { value: aText } });

    it('is saved as the next version; one put back as it was has nothing to save', async () => {
        mock(saveWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 9;')));
        await show();
        expect(screen.getByTestId('library-save')).toBeDisabled();
        type('SELECT 9;');
        expect(screen.getByTestId('library-unsaved')).toBeInTheDocument();
        // a tab would open what is saved
        expect(screen.getByTestId('library-open')).toBeDisabled();
        type('SELECT 2;');
        expect(screen.queryByTestId('library-unsaved')).toBeNull();
        type('SELECT 9;');
        await click('library-save');
        expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2, name: 'daily.sql' }), 'SELECT 9;');
        expect(screen.queryByTestId('library-unsaved')).toBeNull();
        expect(screen.getByTestId('library-show-versions')).toHaveTextContent('Versions 3');
        expect(code()).toBe('SELECT 9;');
    });

    it('keeps what was typed while the save was on its way', async () => {
        let answer!: (aValue: unknown) => void;
        mock(saveWorkspaceDoc).mockReturnValueOnce(new Promise((aResolve) => (answer = aResolve))).mockResolvedValue(good(view(4, 'SELECT 10;')));
        await show();
        type('SELECT 9;');
        await click('library-save');
        type('SELECT 10;');
        await act(async () => answer(good(view(3, 'SELECT 9;'))));
        expect(code()).toBe('SELECT 10;');
        await click('library-save');
        expect(saveWorkspaceDoc).toHaveBeenLastCalledWith(expect.objectContaining({ version: 3 }), 'SELECT 10;');
    });

    it('stays while another document, or an older version, is looked at', async () => {
        two();
        await show();
        type('SELECT 9;');
        await click('library-item-d2');
        expect(code()).toBe('B');
        await click('library-item-d1');
        expect(code()).toBe('SELECT 9;');
        await click('library-show-versions');
        await click('library-version-1');
        expect(screen.queryByTestId('editor')).toBeNull();
        expect(screen.getByTestId('library-old')).toHaveTextContent('Your unsaved changes are kept.');
        expect(screen.getByTestId('library-restore')).toBeDisabled();
        expect(screen.getByTestId('library-save')).toBeDisabled();
        await click('library-to-latest');
        expect(code()).toBe('SELECT 9;');
    });

    it('is discarded when asked', async () => {
        await show();
        type('SELECT 9;');
        await click('library-discard');
        expect(code()).toBe('SELECT 2;');
        expect(screen.getByTestId('library-save')).toBeDisabled();
    });

    it('asks before it is saved over a version it has not seen', async () => {
        mock(saveWorkspaceDoc).mockResolvedValueOnce(bad('conflict')).mockResolvedValue(good(view(4, 'SELECT 9;')));
        await show();
        type('SELECT 9;');
        mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
        await click('library-save');
        expect(screen.getByTestId('library-newer-modal')).toHaveTextContent('v3 was saved while you were editing v2.');
        expect(code()).toBe('SELECT 9;');
        await click('library-newer-save');
        expect(saveWorkspaceDoc).toHaveBeenLastCalledWith(expect.objectContaining({ version: 3 }), 'SELECT 9;');
        expect(screen.queryByTestId('library-newer-modal')).toBeNull();
        expect(screen.queryByTestId('library-unsaved')).toBeNull();
    });

    it('is given up for the newer version', async () => {
        mock(saveWorkspaceDoc).mockResolvedValue(bad('conflict'));
        await show();
        type('SELECT 9;');
        mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
        await click('library-save');
        await click('library-newer-open');
        expect(code()).toBe('SELECT 3;');
        expect(screen.queryByTestId('library-newer-modal')).toBeNull();
    });

    it('is not saved past what a document holds', async () => {
        const { bytesOf } = jest.requireMock('@/api/repository/workspaceDocs');
        mock(bytesOf).mockImplementation((aText: string) => aText.length);
        await show();
        type('x'.repeat(460 * 1024));
        expect(screen.getByTestId('library-size')).toHaveTextContent('460 KB of 512 KB used.');
        expect(screen.getByTestId('library-save')).toBeEnabled();
        type('x'.repeat(513 * 1024));
        expect(screen.getByRole('alert')).toHaveTextContent('This cannot be saved: it is 513 KB');
        expect(screen.getByTestId('library-save')).toBeDisabled();
    });

    it('is a table when it is a CSV, and only the field that was changed is', async () => {
        const csv = { name: 'limits.csv', kind: 'csv' };
        mock(listWorkspaceDocs).mockResolvedValue(listed([{ ...doc(2), ...csv }]));
        mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(2, 'tag,limit\n"a","1"\nb,2\n'), ...csv }));
        mock(saveWorkspaceDoc).mockResolvedValue(good({ ...view(3, ''), ...csv }));
        await show();
        const field = screen.getByRole('textbox', { name: 'Row 2, limit' });
        fireEvent.change(field, { target: { value: '3,5' } });
        fireEvent.blur(field);
        await click('library-save');
        expect(mock(saveWorkspaceDoc).mock.calls[0][1]).toBe('tag,limit\n"a","1"\nb,"3,5"\n');
    });
});

describe('a document run where it is shown', () => {
    const statement = (text: string, line: number) => ({ text, beginLine: line, endLine: line, isComment: false, stmtType: 'select', env: {} });
    const table = (aRows: unknown[][]) => ({ status: 200, data: { success: true, elapse: '1.5ms', data: { columns: ['N'], types: ['int32'], rows: aRows } } });
    const refused = { status: 200, data: { success: false, reason: 'no such table' } };
    const STAGE = { stage: 'SYS.OUTS', name: 'OUTS', canRead: true, canWrite: true, comment: '', folder: '/out' };
    beforeEach(() => mock(postSplitter).mockResolvedValue({ success: true, data: { statements: [statement('SELECT 1', 1), statement('SELECT 2', 2)] } }));
    const setTime = async (aZone: string) => {
        await click('library-time');
        fireEvent.focus(screen.getByTestId('zone'));
        fireEvent.change(screen.getByTestId('zone'), { target: { value: aZone } });
        await click(`time-zone-${aZone}`);
        await click('apply');
    };
    const grid = () => screen.getByTestId('grid').textContent;

    it('shows what its statement answered, and stops at the first that fails', async () => {
        mock(getTqlChart).mockResolvedValue(table([[7]]));
        await show();
        expect(screen.getByTestId('library-result')).toHaveTextContent('Not run yet');
        await click('library-run');
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        expect(grid()).toBe('N|7');
        expect(screen.getByTestId('library-result')).toHaveTextContent('1 row');
        mock(getTqlChart).mockReset().mockResolvedValueOnce(table([[8]])).mockResolvedValue(refused);
        await click('library-run-all');
        expect(screen.getByTestId('library-result')).toHaveTextContent('Result 2 failed');
        expect(screen.getByTestId('library-result')).toHaveTextContent('no such table');
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Result 1' })));
        expect(grid()).toBe('N|8');
    });

    it.each([
        ['is lost', () => Promise.reject(new Error('Network Error'))],
        ['is refused', () => Promise.resolve(refused)],
    ])('says when the request for its next rows %s, and asks again with a button', async (_, fail) => {
        const page = (aFrom: number, aCount: number) => Array.from({ length: aCount }, (_, i) => [aFrom + i]);
        mock(getTqlChart).mockReset().mockResolvedValueOnce(table(page(0, 200))).mockImplementationOnce(fail).mockResolvedValueOnce(table(page(200, 3)));
        await show();
        await click('library-run');
        await click('grid');
        expect(grid()!.split('|')).toHaveLength(201);
        expect(screen.getByTestId('sql-more-failed')).toHaveTextContent('Could not load more rows.');
        await click('sql-more-retry');
        expect(grid()!.split('|').slice(1)).toEqual(Array.from({ length: 203 }, (_, i) => String(i)));
        expect(screen.queryByTestId('sql-more-failed')).toBeNull();
        expect(getTqlChart).toHaveBeenCalledTimes(3);
    });

    it('writes its times as set, from the next run on, and the rows after and the file as it was run', async () => {
        const script = (aCall: number) => mock(getTqlChart).mock.calls[aCall][0];
        const many = Array.from({ length: 200 }, (_, i) => [i]);
        mock(getTqlChart).mockReset().mockResolvedValue(table(many));
        await show();
        await click('library-run');
        expect(script(0)).toContain("tz('LOCAL')");
        await setTime('UTC');
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('library-time')).toHaveTextContent('UTC');
        expect(screen.getByTestId('library-result')).toHaveTextContent('The time setting changed.');
        await click('grid');
        expect(script(1)).toContain("tz('LOCAL')");
        await click('library-run');
        expect(script(2)).toContain("JSON(timeformat('2006-01-02 15:04:05.999999999'), tz('UTC'))");
        expect(screen.getByTestId('library-result')).not.toHaveTextContent('The time setting changed.');
    });

    it('leaves a script as it is until a time is set, and says when its output takes none', async () => {
        const tql = { name: 'a.tql', kind: 'tql' };
        mock(listWorkspaceDocs).mockResolvedValue(listed([{ ...doc(1), ...tql }]));
        mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(1, 'FAKE(linspace(0,1,2))\nJSON()'), ...tql }));
        mock(getTqlChart).mockReset().mockResolvedValue(table([[7]]));
        await show();
        await click('library-run');
        await setTime('UTC');
        await click('library-run');
        fireEvent.change(screen.getByTestId('editor'), { target: { value: 'FAKE(linspace(0,1,2))\nCHART()' } });
        await click('library-run');
        expect(mock(getTqlChart).mock.calls.map(([aScript]) => aScript.split('\n')[1])).toEqual(['JSON()', "JSON(tz('UTC'))", 'CHART()']);
        expect(screen.getByTestId('library-result')).toHaveTextContent('The time setting is not used');
    });

    it('keeps its result while another document is looked at', async () => {
        two();
        mock(getTqlChart).mockResolvedValue(table([[7]]));
        await show();
        await click('library-run');
        await click('library-item-d2');
        expect(screen.getByTestId('library-result')).toHaveTextContent('Not run yet');
        await click('library-item-d1');
        expect(grid()).toBe('N|7');
    });

    it('is stopped, and what comes after is not shown', async () => {
        let answer!: (aValue: unknown) => void;
        mock(getTqlChart).mockReturnValue(new Promise((aResolve) => (answer = aResolve)));
        await show();
        await click('library-run');
        await click('library-stop');
        await act(async () => answer(table([[7]])));
        expect(screen.queryByTestId('grid')).toBeNull();
        expect(screen.getByTestId('library-result')).toHaveTextContent('Stopped');
    });

    it('has its result saved in a stage, whole, by the server', async () => {
        mock(getTqlChart).mockResolvedValue(table([[7]]));
        mock(listStages).mockResolvedValue(good([{ ...STAGE, stage: 'SYS.IN', name: 'IN', canWrite: false }, STAGE]));
        mock(exportToStage).mockResolvedValueOnce({ ok: false, cause: 'taken' }).mockResolvedValue({ ok: true, size: 10 });
        await show();
        await click('library-run');
        await click('library-save-result');
        fireEvent.change(screen.getByTestId('library-export-name'), { target: { value: 'daily' } });
        await click('library-export-confirm');
        expect(exportToStage).toHaveBeenCalledWith(expect.objectContaining({ text: 'SELECT 1' }), expect.objectContaining({ stage: STAGE, path: 'daily.parquet' }));
        expect(screen.getByText('A file of this name is already here.')).toBeInTheDocument();
        await click('library-export-confirm');
        expect(screen.queryByTestId('library-export-modal')).toBeNull();
    });
});

it('shows all documents in a table when asked, narrowed as the list is, and one opens from it', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(listed([doc(2), { ...doc(1), id: 'd2', name: 'other.tql', kind: 'tql' }]));
    await show([], false);
    expect(screen.getByTestId('library-empty-sql')).toBeInTheDocument();
    await click('library-view');
    await click('library-view-table');
    const rows = () => within(screen.getByTestId('library-table')).getAllByRole('row').slice(1).map((aRow) => aRow.textContent);
    expect(rows()).toHaveLength(2);
    await act(async () => void fireEvent.change(screen.getByTestId('library-search'), { target: { value: 'other' } }));
    expect(rows()).toEqual([expect.stringMatching(/^other\.tqlTQLDefault workspace1/)]);
    expect(screen.getByTestId('screen-library')).toHaveTextContent('1/2 documents');
    await click('library-table-d2');
    expect(screen.queryByTestId('library-table')).toBeNull();
    expect(screen.getByTestId('library-content')).toBeInTheDocument();
    await click('library-view');
    await click('library-view-table');
    expect(screen.getByTestId('library-table')).toBeInTheDocument();
});
