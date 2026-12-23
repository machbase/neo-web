import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { Toaster } from 'react-hot-toast';
import i18n from '@/i18n';
import { LibrarySide } from '@/components/side/Library';
import { deleteWorkspaceDoc, getWorkspaceDoc, getWorkspaceDocContent, isNameTooLong, listWorkspaceDocs, publishWorkspaceDoc, renameWorkspaceDoc, restoreWorkspaceDoc, saveWorkspaceDoc, createWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { changeShares, getSharedDoc, getSharing, listAllShares, listShareAccounts, listSharedDocs } from '@/api/repository/workspaceShares';
import { createStage, hasStage, listStageFiles } from '@/api/repository/stages';
import { DocumentBand, DocumentVersion } from './library/DocumentTab';
import { DocumentTabDialogs } from './library/DocumentTabDialogs';
import { useDocTab } from './library/useDocTab';
import { isCurUserEqualAdmin } from '@/utils';
import { getRecentDocuments } from '@/utils/recentFiles';
import { LibraryScreen } from './LibraryScreen';

jest.mock('@/api/repository/workspaceDocs');
jest.mock('@/api/repository/workspaceShares');
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStageFiles: jest.fn(), createStage: jest.fn(), hasStage: jest.fn() }));
// the file's times name no zone
jest.mock('@/api/repository/catalog', () => ({ ...jest.requireActual('@/api/repository/catalog'), withClocks: async (aFile: any) => ({ ...aFile, clocks: ['ts'] }) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));
// drawn from what the server answers, and with the server's chart scripts: only that they are asked for is checked here
jest.mock('./library/DashboardCharts', () => ({ usePreviewBoard: () => undefined, PreviewPanel: ({ name, shownAs }: any) => <i data-testid="panel" title={shownAs}>{name}</i> }));
jest.mock('./library/TazCharts', () => ({ useRollups: () => undefined, TazChart: ({ panel }: any) => <i data-testid="chart">{panel.title}</i> }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: ({ pContents }: any) => <p>{pContents}</p> }));
jest.mock('@/components/monaco/CodeView', () => ({
    CodeView: ({ text }: any) => <pre data-testid="code">{Array.isArray(text) ? text.map((aLine: any) => `${aLine.mark ?? ' '}${aLine.text}`).join('|') : text}</pre>,
}));

const mock = <T extends (...aArgs: any[]) => any>(aFunction: T) => aFunction as unknown as jest.Mock;
const doc = (aVersion: number) => ({ id: 'd1', name: 'daily.sql', kind: 'sql', version: aVersion, updated: 1766370000000 });
const view = (aVersion: number, aContent = `SELECT ${aVersion};`) => ({
    ...doc(aVersion),
    content: aContent,
    changes: Array.from({ length: aVersion }, (_, i) => ({ revision: aVersion - i, action: 'save', author: 'SYS', at: 1766370000000 })),
});
const good = <T,>(data: T) => ({ ok: true, data });
const bad = (cause: string, reason = 'disk is full') => ({ ok: false, cause, reason });

const SQL_TAB = { id: 't1', type: 'sql', name: 'daily', code: 'SELECT 9;', savedCode: false, path: '' };
const show = async (aBoards: any[] = []) => {
    render(
        <TabsTestRoot initialBoards={aBoards}>
            <LibrarySide />
            <LibraryScreen />
        </TabsTestRoot>,
    );
    await act(async () => {});
};
const click = async (aId: string) => {
    await act(async () => {
        fireEvent.click(screen.getByTestId(aId));
    });
};
const code = () => screen.getByTestId('code').textContent;

/** What the server holds of the document's sharing. */
let there: { version: number; published?: number; shares: { accountId: number; account: string }[] };

beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
    there = { version: 2, shares: [] };
    mock(getSharing).mockImplementation(async () => good({ ...there }));
    mock(isCurUserEqualAdmin).mockReturnValue(true);
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2)]));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(2)));
    mock(getWorkspaceDocContent).mockResolvedValue(good('SELECT 1;'));
    mock(listStageFiles).mockResolvedValue({ ok: false, reason: 'no such statement' });
    mock(listAllShares).mockResolvedValue(good({}));
    mock(listSharedDocs).mockResolvedValue(good([]));
});

it('shows the latest version, and an older one beside what changed since', async () => {
    await show();
    expect(code()).toBe('SELECT 2;');
    expect(screen.queryByTestId('library-restore')).toBeNull();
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
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(sLatest)]));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(sLatest, aContents[sLatest] as string)));
    mock(getWorkspaceDocContent).mockImplementation(async (_aId: string, aRevision: number) => (typeof aContents[aRevision] === 'string' ? good(aContents[aRevision]) : aContents[aRevision]));
};
const row = (aRevision: number) => screen.getByTestId(`library-version-${aRevision}`);

it('says beside each version how much it changed, once the others are read', async () => {
    versions({ 1: 'a', 2: 'a\nb', 3: 'a\nb', 4: 'c\nb' });
    await show();
    expect(row(4)).toHaveTextContent('+1−1');
    expect(row(3)).toHaveTextContent('No change');
    expect(row(2)).toHaveTextContent('+1');
    expect(row(2)).toHaveAccessibleName(/^v2, .*, 1 line added$/);
    expect(row(1)).toHaveTextContent('First saved');
});

it('leaves unknown what a version that could not be read changed, and reads it again when asked', async () => {
    versions({ 1: 'a', 2: bad('failed', 'no answer'), 3: 'c', 4: 'd' });
    await show();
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

it('shows a version alone without a list or a way to compare it', async () => {
    versions({ 1: 'a' });
    await show();
    expect(screen.queryByTestId('library-versions')).toBeNull();
    expect(screen.queryByTestId('library-look-content')).toBeNull();
    expect(screen.getByTestId('library-content')).toHaveTextContent('First saved');
    // in the order of any other version: when, who, how
    expect(screen.getByTestId('library-content')).toHaveTextContent(/v1.*SYS.*First saved/);
});

it('names the panels a dashboard version changed, and shows only those', async () => {
    const dsh = (...aNames: string[]) =>
        JSON.stringify({ type: 'dsh', dashboard: { variables: [], timeRange: { start: '', end: '', refresh: 'Off' }, title: 'D', panels: aNames.map((title, x) => ({ id: title, title, x, y: 0, w: 1, h: 7 })) } });
    versions({ 1: dsh('Oven'), 2: dsh('Oven', 'Press') });
    mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(2, dsh('Oven', 'Press')), kind: 'dsh' }));
    await show();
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
    await show();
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

/** The document at `aVersion`, where each of `aShared` was made of the version before it, to be shared. */
const sharedView = (aVersion: number, ...aShared: number[]) => {
    const sView = view(aVersion);
    return {
        ...sView,
        published: aShared.length ? Math.max(...aShared) : undefined,
        changes: sView.changes.map((aChange) => (aShared.includes(aChange.revision) ? { ...aChange, action: 'publish', source: aChange.revision - 1 } : aChange)),
    };
};
const BOB = { id: 3, name: 'BOB' };
const CAROL = { id: 4, name: 'CAROL' };
const share = (aAccount: typeof BOB) => ({ accountId: aAccount.id, account: aAccount.name });
/** The accounts there are rows of, for the document. */
const accounts = (...aAccounts: (typeof BOB)[]) => {
    there.shares = aAccounts.map(share);
    mock(listAllShares).mockResolvedValue(good({ d1: aAccounts.map(share) }));
};
/** The document at that version, shared at each of `aShared`. */
const at = (aVersion: number, ...aShared: number[]) => {
    const sView = sharedView(aVersion, ...aShared);
    there = { ...there, version: aVersion, published: sView.published };
    mock(listWorkspaceDocs).mockResolvedValue(good([{ ...doc(aVersion), published: sView.published }]));
    mock(getWorkspaceDoc).mockResolvedValue(good(sView));
};
const item = () => screen.getByTestId('library-item-d1');
/** For the notifications: they ask about motion. */
const toasts = () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    render(<Toaster />);
};

it('gives the accounts that see an older version the latest one, and marks the one they see', async () => {
    toasts();
    accounts(BOB, CAROL);
    at(4, 3);
    await show();
    expect(screen.getByTestId('library-shared')).toHaveTextContent(/^v3 shared with 2 accounts$/);
    expect(row(3)).toHaveTextContent(/Same as v2Shared$/);
    expect(row(3)).toHaveAccessibleName(/^v3, Shared, .*, Same as v2$/);
    expect(row(4)).not.toHaveTextContent('Shared');
    // it is told beside the title and in the list, not again over the content
    await click('library-version-3');
    expect(screen.getByTestId('library-content')).toHaveTextContent(/SYS·?Same as v2/);
    expect(screen.getByTestId('library-content')).not.toHaveTextContent('Shared');
    // only the latest: an older one is restored first
    expect(screen.queryByTestId('library-share-latest')).toBeNull();
    await click('library-version-4');
    expect(screen.getByTestId('library-share-latest')).toHaveAttribute('title', 'The accounts this document is shared with will see the latest version instead of v3.');
    screen.getByTestId('library-share-latest').focus();
    mock(publishWorkspaceDoc).mockResolvedValue(good(sharedView(5, 3, 5)));
    await click('library-share-latest');
    expect(publishWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 4 }));
    expect(await screen.findByText('2 accounts can view the latest version')).toBeInTheDocument();
    expect(row(5)).toHaveAttribute('aria-current', 'true');
    expect(row(5)).toHaveTextContent(/Same as v4Shared$/);
    // what was shared before keeps what it was made of, and loses the mark
    expect(row(3)).toHaveTextContent(/Same as v2$/);
    expect(screen.getByTestId('library-shared')).toHaveTextContent(/^Shared with 2 accounts$/);
    expect(screen.queryByTestId('library-share-latest')).toBeNull();
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-screen-title'));
});

it('keeps how much a version made of an older one changed, and says which on a line under it', async () => {
    accounts(BOB);
    versions({ 1: 'a', 2: 'b', 3: 'a' });
    mock(getWorkspaceDoc).mockResolvedValue(good({ ...sharedView(3, 3), content: 'a', changes: sharedView(3, 3).changes.map((aChange) => (aChange.revision === 3 ? { ...aChange, source: 1 } : aChange)) }));
    await show();
    expect(row(3)).toHaveTextContent('+1−1Same as v1Shared');
});

it('offers nothing to share again where nobody sees a version, or the latest is the one they see', async () => {
    // accounts and no version, a version and no accounts, both at the latest
    accounts(BOB);
    await show();
    expect(screen.queryByTestId('library-share-latest')).toBeNull();
    expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v2·Only you');
    expect(within(item()).queryByRole('img', { name: /Shared/ })).toBeNull();
    accounts();
    at(4, 3);
    await click('library-refresh');
    expect(screen.queryByTestId('library-share-latest')).toBeNull();
    expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v4·Only you');
    expect(row(3)).not.toHaveTextContent('Shared');
    accounts(BOB);
    at(5, 3, 5);
    await click('library-refresh');
    expect(screen.queryByTestId('library-share-latest')).toBeNull();
    expect(screen.getByTestId('library-shared')).toHaveTextContent('Shared with 1 account');
});

it('says why the latest version was not shared, or that a newer one was saved first', async () => {
    toasts();
    accounts(BOB);
    at(4, 3);
    await show();
    mock(publishWorkspaceDoc).mockResolvedValue(bad('failed'));
    await click('library-share-latest');
    expect(await screen.findByText('Could not share v4. disk is full')).toBeInTheDocument();
    expect(screen.getByTestId('library-share-latest')).toBeEnabled();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(publishWorkspaceDoc).toHaveBeenCalledTimes(2);
    mock(publishWorkspaceDoc).mockResolvedValue(bad('conflict'));
    mock(getWorkspaceDoc).mockResolvedValue(good(sharedView(5, 3)));
    await click('library-share-latest');
    expect(screen.getByTestId('library-conflict-modal')).toHaveTextContent('The shared version was not changed.');
});

it('does not say it failed when there was no answer, and reads what is there', async () => {
    toasts();
    accounts(BOB);
    at(4, 3);
    await show();
    mock(publishWorkspaceDoc).mockResolvedValue({ ...bad('failed', ''), code: 'no-response' });
    at(5, 3, 5);
    await click('library-share-latest');
    expect(await screen.findByText('Could not check whether it was shared.')).toBeInTheDocument();
    expect(screen.queryByText(/Could not share v4/)).toBeNull();
    expect(row(5)).toHaveTextContent('Shared');
    expect(screen.queryByTestId('library-share-latest')).toBeNull();
});

it('shares a version once, however often it is asked, and keeps to the document and the version picked', async () => {
    toasts();
    accounts(BOB);
    mock(listAllShares).mockResolvedValue(good({ d1: [share(BOB)], d2: [share(BOB)] }));
    mock(listWorkspaceDocs).mockResolvedValue(good([{ ...doc(3), published: 2 }, { ...doc(3), id: 'd2', name: 'b.sql', published: 2 }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => Promise.resolve(good({ ...sharedView(3, 2), id: aId, name: aId === 'd2' ? 'b.sql' : 'daily.sql' })));
    await show();
    mock(publishWorkspaceDoc).mockResolvedValue(bad('failed'));
    await click('library-share-latest');
    let answer!: (aValue: unknown) => void;
    mock(publishWorkspaceDoc).mockReturnValue(new Promise((aResolve) => (answer = aResolve)));
    await click('library-share-latest');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(publishWorkspaceDoc).toHaveBeenCalledTimes(2);
    // no name is given to a version that is being shared
    expect(screen.getByTestId('library-rename')).toBeDisabled();
    await click('library-item-d2');
    expect(screen.getByTestId('library-share-latest')).toBeEnabled();
    await click('library-item-d1');
    await click('library-version-1');
    await act(async () => answer(good(sharedView(4, 2, 4))));
    expect(row(4)).toHaveTextContent('Shared');
    expect(row(1)).toHaveAttribute('aria-current', 'true');
});

it('makes no version for accounts that another browser has left out, and counts the ones there are', async () => {
    toasts();
    accounts(BOB, CAROL);
    at(4, 3);
    await show();
    there.shares = [];
    await click('library-share-latest');
    expect(publishWorkspaceDoc).not.toHaveBeenCalled();
    expect(await screen.findByText('Only you can view it now')).toBeInTheDocument();
    expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v4·Only you');
    accounts(BOB, CAROL);
    await click('library-refresh');
    there.shares = [share(CAROL)];
    mock(publishWorkspaceDoc).mockResolvedValue(good(sharedView(5, 3, 5)));
    await click('library-share-latest');
    expect(await screen.findByText('1 account can view the latest version')).toBeInTheDocument();
    expect(screen.getByTestId('library-shared')).toHaveAttribute('title', 'Shared with CAROL');
});

it('says why nothing was shared when it could not be read who there is, and does not take it for perhaps shared', async () => {
    toasts();
    accounts(BOB);
    at(4, 3);
    await show();
    mock(getSharing).mockResolvedValueOnce({ ...bad('failed', ''), code: 'no-response' });
    await click('library-share-latest');
    expect(await screen.findByText('Could not share v4. The server did not answer.')).toBeInTheDocument();
    expect(publishWorkspaceDoc).not.toHaveBeenCalled();
});

it('goes back to the content once the latest version is shared: the new one changed nothing', async () => {
    accounts(BOB);
    at(4, 3);
    await show();
    await click('library-look-changes');
    mock(publishWorkspaceDoc).mockResolvedValue(good(sharedView(5, 3, 5)));
    await click('library-share-latest');
    expect(screen.getByTestId('library-look-content')).toHaveAttribute('aria-pressed', 'true');
    expect(code()).toBe('SELECT 5;');
});

it('says who sees a document that another browser has shared, whatever was refused for it', async () => {
    await show();
    await click('library-version-1');
    mock(restoreWorkspaceDoc).mockResolvedValue(bad('conflict'));
    accounts(BOB);
    at(3, 3);
    await click('library-restore');
    expect(screen.getByTestId('library-conflict-modal')).toHaveTextContent('v3 was saved');
    expect(screen.getByTestId('library-shared')).toHaveTextContent('Shared with 1 account');
    // closed without a look: the button that had the focus went out while it worked
    fireEvent.click(within(screen.getByTestId('library-conflict-modal')).getAllByRole('button', { name: 'Close' }).at(-1)!);
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-screen-title'));
});

it('stays on the first document when another comes before it', async () => {
    const other = { ...doc(1), id: 'd2', name: 'b.sql', updated: doc(1).updated + 1000 };
    await show();
    mock(listWorkspaceDocs).mockResolvedValue(good([other, doc(2)]));
    await click('library-refresh');
    expect(screen.getByRole('heading', { name: 'daily.sql' })).toBeInTheDocument();
});

it('says a document was deleted elsewhere when its latest version is shared, with nothing to try again', async () => {
    toasts();
    accounts(BOB);
    at(4, 3);
    await show();
    mock(publishWorkspaceDoc).mockResolvedValue(bad('missing', ''));
    mock(listWorkspaceDocs).mockResolvedValue(good([]));
    await click('library-share-latest');
    expect(await screen.findByText(/^Could not share v4\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
});

it('reads the document again with the list, after it could not be read', async () => {
    await show();
    mock(listWorkspaceDocs).mockImplementation(async () => good([doc(3)]));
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
    await show();
    await click('library-version-1');
    await click('library-restore');
    expect(restoreWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 1);
    expect(await screen.findByTestId('library-version-3')).toHaveAttribute('aria-current', 'true');
    expect(getWorkspaceDoc).toHaveBeenCalledTimes(1);
});

it('reads a document again when it is picked back before the other one came', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => (aId === 'd2' ? new Promise(() => {}) : Promise.resolve(good(view(2)))));
    await show();
    await click('library-item-d2');
    expect(screen.queryByTestId('code')).toBeNull();
    await click('library-item-d1');
    expect(code()).toBe('SELECT 2;');
});

it('says a newer version was saved, and leaves the version on screen until asked', async () => {
    mock(restoreWorkspaceDoc).mockResolvedValue(bad('conflict'));
    await show();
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
    mock(listWorkspaceDocs).mockResolvedValue(good([{ ...doc(1), id: 'd2', name: 'b.sql' }]));
    await click('library-refresh');
    expect(screen.getByText('This document is not here')).toBeInTheDocument();
    expect(screen.queryByTestId('library-open')).toBeNull();
});

it('locks the restore of a version it could not read, and reads it again', async () => {
    mock(getWorkspaceDocContent).mockResolvedValue(bad('failed'));
    await show();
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
    await click('library-add');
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
        expect(createWorkspaceDoc).toHaveBeenCalledWith('월별 Report.sql', 'sql', SQL_TAB.code);
        expect(saveWorkspaceDoc).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage(language); });
    }
});

it('saves an open tab as the next version of the document with its name, or as a new one', async () => {
    mock(saveWorkspaceDoc).mockResolvedValue(good(view(3, 'SELECT 9;')));
    mock(createWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd2', name: 'other.sql' }));
    await show([SQL_TAB, { ...SQL_TAB, id: 't2', name: 'SQL', code: '-- line B: *current*\nSELECT 8;' }]);
    await click('library-add');
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Save as v3');
    await click('library-add-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');

    // the first tab is that document's now, with nothing new in it
    await click('library-add');
    expect(screen.queryByTestId('library-add-row-t1')).toBeNull();
    // a tab without a name of its own is offered its first comment
    expect(screen.getByTestId('library-add-name')).toHaveValue('line B current.sql');
    fireEvent.change(screen.getByTestId('library-add-name'), { target: { value: 'other' } });
    await click('library-add-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledWith('other.sql', 'sql', '-- line B: *current*\nSELECT 8;');
});

const two = () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2), { ...doc(1), id: 'd2', name: 'b.sql' }]));
    mock(getWorkspaceDoc).mockImplementation((aId: string) => Promise.resolve(good(aId === 'd2' ? { ...view(1, 'B'), id: 'd2', name: 'b.sql' } : view(3))));
};

it.each([
    ['a restore', good(view(3, 'SELECT 1;'))],
    ['a conflict', bad('conflict')],
])('%s answered after another document was picked leaves that one as it is', async (_name, aAnswer) => {
    two();
    let answer!: (aValue: unknown) => void;
    mock(restoreWorkspaceDoc).mockReturnValue(new Promise((aResolve) => (answer = aResolve)));
    await show();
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
    mock(listWorkspaceDocs).mockResolvedValue(bad('failed'));
    await show([SQL_TAB]);
    await click('library-add');
    await click('library-add-confirm');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('disk is full');
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2)]));
    await click('library-add-confirm');
    expect(screen.getByTestId('library-add-modal')).toHaveTextContent('daily.sql is already here at v2');
    expect(createWorkspaceDoc).not.toHaveBeenCalled();
    await click('library-add-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');
});

it('does not offer to save again what was saved and could not be read back', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([]));
    mock(createWorkspaceDoc).mockResolvedValue(bad('unread'));
    await show([SQL_TAB]);
    await click('library-add');
    await click('library-add-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('library-add-modal')).toBeNull();
});

it('lists for another account only what is shared with it, to view', async () => {
    mock(isCurUserEqualAdmin).mockReturnValue(false);
    await show();
    expect(screen.getAllByText('No documents shared with you').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('library-search')).not.toBeInTheDocument();
    mock(listSharedDocs).mockResolvedValue(good([doc(3)]));
    mock(getSharedDoc).mockResolvedValue(good({ ...view(3), changes: [{ ...view(3).changes[0], action: 'publish' }] }));
    await click('library-refresh');
    expect(code()).toBe('SELECT 3;');
    expect(screen.getByText('Shared with you · View only')).toBeInTheDocument();
    // which version it is, when and by whom: that it is the shared one is told beside the title
    expect(screen.getByTestId('library-content')).toHaveTextContent(/^v3.*Saved by SYS/);
    expect(screen.getByTestId('library-content')).not.toHaveTextContent(/Same as|Shared/);
    expect(screen.getByTestId('library-side')).toHaveTextContent('Shared with me');
    expect(screen.getByTestId('library-item-d1')).toHaveTextContent('From SYS · View · ');
    fireEvent.contextMenu(screen.getByTestId('library-item-d1'));
    for (const sId of ['library-add', 'library-open', 'library-rename', 'library-delete', 'library-share', 'library-share-latest', 'library-menu', 'library-versions']) expect(screen.queryByTestId(sId)).not.toBeInTheDocument();
    for (const sRead of [listWorkspaceDocs, getWorkspaceDoc, getWorkspaceDocContent, getSharing, listAllShares]) expect(sRead).not.toHaveBeenCalled();
    // taken back while it is on screen
    await click('library-item-d1');
    mock(listSharedDocs).mockResolvedValue(good([]));
    await click('library-refresh');
    expect(screen.getByText('It has been deleted, or is no longer shared with you.')).toBeInTheDocument();
});

describe('sharing', () => {
    const DAN = { id: 5, name: 'DAN' };
    const modal = () => screen.getByTestId('library-share-modal');
    const pick = (aName: string) => fireEvent.click(screen.getByRole('checkbox', { name: aName }));
    const checked = (aName: string) => (screen.getByRole('checkbox', { name: aName }) as HTMLInputElement).checked;
    const confirm = () => screen.getByTestId('library-share-save');
    /** As the repository does: the version is made on the way, and the accounts are let in after it. */
    const share1st = () =>
        mock(changeShares).mockImplementation(async (_aId: string, aChanges: any[], aFirst?: { publish?: () => Promise<any> }) => {
            const sResult = await aFirst?.publish?.();
            if (sResult && !sResult.ok && sResult.cause !== 'unread') return sResult;
            const sAccounts = aChanges.filter(({ isShared }) => isShared).map(({ account }) => account);
            accounts(...sAccounts);
            return good(sAccounts.map(share));
        });

    beforeEach(() => mock(listShareAccounts).mockResolvedValue(good([BOB, CAROL, DAN])));

    it('gives the accounts picked the latest version there and then, the first time', async () => {
        toasts();
        await show();
        await click('library-share');
        expect(modal()).toHaveTextContent('can only view the latest version (v2)');
        expect(confirm()).toHaveTextContent('Share');
        expect(confirm()).toBeDisabled();
        pick('BOB');
        pick('DAN');
        share1st();
        mock(publishWorkspaceDoc).mockImplementation(async () => {
            at(3, 3);
            return good(sharedView(3, 3));
        });
        await click('library-share-save');
        expect(mock(changeShares).mock.lastCall?.slice(0, 2)).toEqual([
            'd1',
            [
                { account: BOB, isShared: true },
                { account: DAN, isShared: true },
            ],
        ]);
        expect(publishWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }));
        expect(screen.queryByTestId('library-share-modal')).toBeNull();
        expect(await screen.findByText('2 accounts can view the latest version')).toBeInTheDocument();
        expect(screen.getByTestId('library-shared')).toHaveTextContent(/^Shared with 2 accounts$/);
        expect(row(3)).toHaveTextContent(/Same as v2Shared$/);
        expect(within(item()).getByRole('img', { name: 'Shared with BOB, DAN' })).toHaveTextContent('2');
    });

    it('goes on when the version made for it was not read back, and reads the list', async () => {
        await show();
        await click('library-share');
        pick('BOB');
        share1st();
        mock(publishWorkspaceDoc).mockImplementation(async () => {
            at(3, 3);
            return bad('unread');
        });
        await click('library-share-save');
        expect(screen.queryByTestId('library-share-modal')).toBeNull();
        expect(screen.getByTestId('library-shared')).toHaveTextContent(/^Shared with 1 account$/);
        expect(row(3)).toHaveTextContent('Shared');
    });

    it('makes no other version when the latest is the one shared before', async () => {
        at(3, 3);
        await show();
        expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v3·Only you');
        await click('library-share');
        expect(modal()).toHaveTextContent('can only view the latest version (v3)');
        pick('BOB');
        share1st();
        await click('library-share-save');
        expect(mock(changeShares).mock.lastCall?.[2]).toEqual({ version: 3, publish: undefined });
        expect(publishWorkspaceDoc).not.toHaveBeenCalled();
        expect(screen.getByTestId('library-shared')).toHaveTextContent('Shared with 1 account');
    });

    it('takes accounts kept with no version to see for ones that do not see it: they are picked again, or left out', async () => {
        accounts(BOB, CAROL);
        await show();
        await click('library-share');
        expect(['BOB', 'CAROL'].map(checked)).toEqual([false, false]);
        pick('CAROL');
        share1st();
        mock(publishWorkspaceDoc).mockResolvedValue(good(sharedView(3, 3)));
        await click('library-share-save');
        expect(mock(changeShares).mock.lastCall?.[1]).toEqual([{ account: BOB, isShared: false }]);
        expect(publishWorkspaceDoc).toHaveBeenCalledTimes(1);
    });

    it('closes for the newer version saved first, with nothing shared', async () => {
        await show();
        await click('library-share');
        pick('BOB');
        share1st();
        mock(publishWorkspaceDoc).mockResolvedValue(bad('conflict'));
        mock(getWorkspaceDoc).mockResolvedValue(good(view(3)));
        await click('library-share-save');
        expect(screen.queryByTestId('library-share-modal')).toBeNull();
        expect(screen.getByTestId('library-conflict-modal')).toHaveTextContent('v3 was saved while you had this document open. The document was not shared.');
        expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v3·Only you');
    });

    it('shows what another browser has shared since, and leaves it: the screen goes along', async () => {
        await show();
        expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v2·Only you');
        accounts(BOB);
        at(4, 3);
        await click('library-share');
        expect(modal()).toHaveTextContent('can only view the shared version (v3)');
        expect(['BOB', 'CAROL'].map(checked)).toEqual([true, false]);
        expect(screen.getByTestId('library-shared')).toHaveTextContent('v3 shared with 1 account');
        pick('CAROL');
        mock(changeShares).mockResolvedValue(good([share(BOB), share(CAROL)]));
        await click('library-share-save');
        expect(mock(changeShares).mock.lastCall).toEqual(['d1', [{ account: CAROL, isShared: true }], undefined]);
        expect(publishWorkspaceDoc).not.toHaveBeenCalled();
    });

    it('is of the document it was opened for, and of no other one', async () => {
        const other = { ...doc(1), id: 'd2', name: 'b.sql' };
        mock(listWorkspaceDocs).mockResolvedValue(good([doc(2), other]));
        await show();
        await click('library-share');
        pick('BOB');
        // deleted meanwhile
        mock(changeShares).mockResolvedValue(bad('missing'));
        mock(getSharing).mockResolvedValue(bad('missing'));
        mock(listWorkspaceDocs).mockResolvedValue(good([other]));
        await click('library-share-save');
        expect(screen.queryByTestId('library-share-modal')).toBeNull();
        expect(screen.getByTestId('screen-library')).toHaveTextContent('daily.sql');
        mock(getWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd2', name: 'b.sql' }));
        await click('library-item-d2');
        expect(screen.getByRole('heading', { name: 'b.sql' })).toBeInTheDocument();
        expect(screen.queryByTestId('library-share-modal')).toBeNull();
    });

    it('changes who sees it, and leaves the version they see', async () => {
        toasts();
        accounts(BOB, CAROL);
        at(4, 3);
        await show();
        expect(within(item()).getByRole('img', { name: 'Shared with BOB, CAROL' })).toHaveTextContent('2');
        expect(screen.getByTestId('library-shared')).toHaveAttribute('title', 'Shared with BOB, CAROL');
        await click('library-shared');
        expect(modal()).toHaveTextContent('can only view the shared version (v3)');
        expect(confirm()).toHaveTextContent('Save');
        expect(confirm()).toBeDisabled();
        expect(['BOB', 'CAROL', 'DAN'].map(checked)).toEqual([true, true, false]);
        pick('CAROL');
        pick('DAN');
        // picked and left again: nothing to send
        pick('BOB');
        pick('BOB');
        mock(changeShares).mockResolvedValue(good([share(BOB), share(DAN)]));
        accounts(BOB, DAN);
        await click('library-share-save');
        expect(changeShares).toHaveBeenCalledWith(
            'd1',
            [
                { account: CAROL, isShared: false },
                { account: DAN, isShared: true },
            ],
            undefined,
        );
        expect(await screen.findByText('2 accounts can view v3')).toBeInTheDocument();
        expect(screen.getByTestId('library-shared')).toHaveAttribute('title', 'Shared with BOB, DAN');
    });

    it('is with nobody again once the last account is left out', async () => {
        toasts();
        accounts(BOB);
        at(4, 3);
        await show();
        await click('library-shared');
        pick('BOB');
        mock(changeShares).mockResolvedValue(good([]));
        accounts();
        await click('library-share-save');
        expect(await screen.findByText('Only you can view it now')).toBeInTheDocument();
        expect(screen.getByTestId('screen-library')).toHaveTextContent('Latest v4·Only you');
        expect(row(3)).not.toHaveTextContent('Shared');
        // the words that opened the dialog are gone: the focus is not lost with them
        await waitFor(() => expect(document.activeElement).toHaveAttribute('data-screen-title'));
    });

    it('tells the version they see by what was saved meanwhile too', async () => {
        toasts();
        accounts(BOB);
        at(3, 3);
        await show();
        await click('library-shared');
        pick('CAROL');
        mock(changeShares).mockResolvedValue(good([share(BOB), share(CAROL)]));
        accounts(BOB, CAROL);
        at(4, 3);
        await click('library-share-save');
        expect(await screen.findByText('2 accounts can view v3')).toBeInTheDocument();
        expect(screen.getByTestId('library-shared')).toHaveTextContent('v3 shared with 2 accounts');
    });

    it('says a document is seen by its owner alone only when that is known', async () => {
        accounts(BOB);
        at(4, 3);
        mock(listAllShares).mockReturnValue(new Promise(() => {}));
        await show();
        const sHeader = () => screen.getByTestId('screen-library').querySelector('header')!;
        // on its way: how new it is, and nothing of who sees it
        const nothingTold = () => {
            expect(sHeader()).toHaveTextContent('Latest v4');
            expect(sHeader()).not.toHaveTextContent('Only you');
            expect(screen.queryByTestId('library-shared')).toBeNull();
            expect(screen.queryByTestId('library-share-latest')).toBeNull();
            expect(within(item()).queryByRole('img', { name: /Shared/ })).toBeNull();
            expect(row(3)).not.toHaveTextContent('Shared');
        };
        nothingTold();
        expect(screen.queryByTestId('library-shared-unknown')).toBeNull();
        mock(listAllShares).mockResolvedValue(bad('failed'));
        await click('library-refresh');
        nothingTold();
        mock(getSharing).mockResolvedValueOnce(bad('failed'));
        await click('library-shared-unknown');
        expect(modal()).toHaveTextContent('Could not load the accounts it is shared with.disk is full');
        expect(screen.queryByTestId('library-share-save')).toBeNull();
        expect(within(modal()).getByRole('button', { name: 'Close' })).toBeInTheDocument();
        accounts(BOB);
        await click('library-share-retry');
        expect(checked('BOB')).toBe(true);
        // the whole list is read again as the dialog closes
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.getByTestId('library-shared')).toHaveTextContent('v3 shared with 1 account'));
    });

    it('stays while it is saving, and tells what failed', async () => {
        await show();
        await click('library-share');
        pick('BOB');
        let answer!: (value: unknown) => void;
        mock(changeShares).mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
        await click('library-share-save');
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await act(async () => answer(bad('failed')));
        expect(modal()).toHaveTextContent('The document was not shared.disk is full');
        mock(changeShares).mockResolvedValue({ ...bad('failed', ''), code: 'no-response' });
        await click('library-share-save');
        expect(modal()).toHaveTextContent('Could not check whether it was shared.');
    });

    it('finds documents by the owner, by the whole name only', async () => {
        await show();
        const search = (value: string) => fireEvent.change(screen.getByTestId('library-search'), { target: { value } });
        search('sy');
        expect(screen.queryByTestId('library-item-d1')).toBeNull();
        search('sys');
        expect(item()).toBeInTheDocument();
    });

    it('keeps what was picked after a failure, against what is there by then', async () => {
        await show();
        await click('library-share');
        pick('BOB');
        pick('CAROL');
        // the version is made and one account is in: it is shared from here on
        mock(changeShares).mockImplementation(async (_aId: string, _aChanges: any[], aFirst?: { publish?: () => Promise<any> }) => {
            await aFirst?.publish?.();
            return bad('failed');
        });
        mock(publishWorkspaceDoc).mockImplementation(async () => {
            at(3, 3);
            accounts(BOB);
            return good(sharedView(3, 3));
        });
        await click('library-share-save');
        expect(modal()).toHaveTextContent('Sharing was not saved.disk is full');
        expect(modal()).toHaveTextContent('can only view the shared version (v3)');
        expect(checked('CAROL')).toBe(true);
        expect(screen.getByTestId('library-shared')).toHaveTextContent('Shared with 1 account');
        mock(changeShares).mockResolvedValue(good([share(BOB), share(CAROL)]));
        await click('library-share-save');
        expect(mock(changeShares).mock.lastCall).toEqual(['d1', [{ account: CAROL, isShared: true }], undefined]);
    });

    it('leaves to another browser what was not picked here, also after a failure', async () => {
        accounts(BOB);
        at(3, 3);
        await show();
        await click('library-share');
        pick('CAROL');
        mock(changeShares).mockResolvedValue(bad('failed'));
        accounts(DAN);
        await click('library-share-save');
        expect(['BOB', 'CAROL', 'DAN'].map(checked)).toEqual([false, true, true]);
        await click('library-share-save');
        expect(mock(changeShares).mock.lastCall).toEqual(['d1', [{ account: CAROL, isShared: true }], undefined]);
    });

    it('says who loses a document that is deleted, when they could see it', async () => {
        accounts(BOB);
        await show();
        await click('library-delete');
        const sModal = screen.getByTestId('library-delete-modal');
        expect(sModal).not.toHaveTextContent('will no longer see it');
        at(3, 3);
        await click('library-refresh');
        expect(sModal).toHaveTextContent('The account it is shared with will no longer see it.');
        accounts(BOB, CAROL);
        await click('library-refresh');
        expect(sModal).toHaveTextContent('The 2 accounts it is shared with will no longer see it.');
        // how many is not known
        mock(listAllShares).mockResolvedValue(bad('failed'));
        await click('library-refresh');
        expect(sModal).toHaveTextContent('The accounts it is shared with will no longer see it.');
    });

    it('has the particle that goes with the number, in Korean', async () => {
        accounts(BOB);
        at(4, 3);
        try {
            await act(async () => void (await i18n.changeLanguage('ko')));
            await show();
            expect(screen.getByTestId('library-shared')).toHaveTextContent('1명에게 v3 공유 중');
            expect(row(3)).toHaveTextContent(/v2와 같음공유 중$/);
            at(7, 3, 7);
            await click('library-refresh');
            expect(row(7)).toHaveTextContent(/v6과 같음공유 중$/);
        } finally {
            await act(async () => void (await i18n.changeLanguage('en')));
        }
    });
});

it('reformats dates without reloading the document or changing the selected version', async () => {
    const now = Date.now();
    const old = new Date(2020, 11, 7, 8, 9).getTime();
    const latest = view(2);
    latest.changes[0].at = now;
    latest.changes[1].at = old;
    mock(listWorkspaceDocs).mockResolvedValue(good([{ ...doc(2), updated: now }]));
    mock(getWorkspaceDoc).mockResolvedValue(good(latest));
    await show();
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
    const failure = await create('daily.sql', 'sql', '가'.repeat(180_000));
    const server = 'The document is larger than 512 KiB.';
    mock(saveWorkspaceDoc).mockResolvedValueOnce(failure).mockResolvedValueOnce(bad('failed', server));
    await show([SQL_TAB]);
    await click('library-add');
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
        mock(listWorkspaceDocs).mockResolvedValue(good([{ ...doc(2), ...sName }]));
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
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2), { ...doc(1), id: 'd2', name: 'a.dsh', kind: 'dsh' }, { ...doc(1), id: 'd3', name: 'c.tql', kind: 'tql' }]));
    await show();
    await click('library-filter');
    await click('library-filter-dsh');
    await click('library-filter-tql');
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
    expect(screen.getByTestId('library-filter-summary')).toHaveTextContent('Dashboard, TQL only · 2 shown');
    await click('library-filter-clear');
    expect(screen.getByTestId('library-item-d1')).toBeInTheDocument();
});

describe('a stage file', () => {
    const FILE = { stage: 'SYS.PLC', path: 'sub/motor_01.csv', size: 1892, modified: 0, format: 'CSV' };
    beforeEach(() => mock(listStageFiles).mockResolvedValue(good({ files: [FILE], unread: [], cut: [] })));

    it('is saved as the query that reads it, and comes first with no tab to add', async () => {
        mock(createWorkspaceDoc).mockResolvedValue(good({ ...view(1), id: 'd2', name: 'motor_01.sql' }));
        await show();
        await click('library-add');
        expect(screen.getByTestId('library-add-stages')).toHaveAttribute('aria-pressed', 'true');
        await click('library-add-confirm');
        await waitFor(() =>
            expect(createWorkspaceDoc).toHaveBeenCalledWith(
                'motor_01.sql',
                'sql',
                "SELECT *\nFROM READ('@SYS.PLC/sub/motor_01.csv', 'type.ts=TIMESTAMP WITHOUT TIME ZONE')\nLIMIT 200;\n",
            ),
        );
    });

    it('may need a stage first: registering one comes back to the list', async () => {
        mock(hasStage).mockResolvedValueOnce(good(true)).mockResolvedValue(good(false));
        mock(createStage).mockResolvedValue(good(undefined));
        await show();
        await click('library-add');
        await click('library-add-stage');
        await click('stage-register-confirm');
        expect(screen.getByText('Enter a name.')).toBeInTheDocument();
        fireEvent.change(screen.getByTestId('stage-register-name'), { target: { value: 'lab' } });
        fireEvent.change(screen.getByTestId('stage-register-folder'), { target: { value: '/data/lab' } });
        await click('stage-register-confirm');
        expect(screen.getByText('There is a stage with this name.')).toBeInTheDocument();
        await click('stage-register-confirm');
        expect(createStage).toHaveBeenCalledWith('LAB', '/data/lab', false);
        expect(screen.getByTestId('library-add-modal')).toBeInTheDocument();
        expect(listStageFiles).toHaveBeenCalledTimes(2);
    });

    it('cannot be used where the server has no stages: the reason stands in the list', async () => {
        mock(listStageFiles).mockResolvedValue({ ok: false, reason: 'no such statement' });
        await show();
        await click('library-add');
        expect(screen.getByTestId('library-add-list')).toHaveTextContent('Stage files cannot be used on this server. no such statement');
        expect(screen.getByTestId('library-add-confirm')).toBeDisabled();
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
        mock(listWorkspaceDocs).mockResolvedValue(good([doc(3)]));
        await click('save');
        expect(screen.getByTestId('document-newer-modal')).toHaveTextContent('v3 was saved while you were editing v2.');
        expect(screen.getByTestId('document-band')).toHaveTextContent('v3 was saved.');
        await click('document-newer-save');
        expect(saveWorkspaceDoc).toHaveBeenLastCalledWith(expect.objectContaining({ version: 3 }), 'SELECT 9;');
        expect(screen.queryByTestId('document-newer-modal')).toBeNull();
        expect(screen.getByTestId('document-version')).toHaveTextContent('v4');
    });

    it('keeps its own content over a newer version, or is saved as a copy', async () => {
        mock(listWorkspaceDocs).mockResolvedValue(good([doc(3)]));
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
        await click('library-rename');
        fireEvent.change(screen.getByTestId('library-rename-field'), { target: { value: 'weekly' } });
        await act(async () => void fireEvent.keyDown(screen.getByTestId('library-rename-field'), { key: 'Enter' }));
        await expect(tab()).resolves.toMatchObject({ name: 'weekly.sql', templateKey: 'workspace:d1@3', code: 'SELECT 9;', savedCode: 'SELECT 2;' });
        expect(screen.queryByTestId('document-band')).toBeNull();
    });

    const AT_3 = { ...TAB, templateKey: 'workspace:d1@3' };

    it('goes on from the version made to be shared, and stays edited', async () => {
        accounts(BOB);
        at(3, 2);
        mock(publishWorkspaceDoc).mockResolvedValue(good(sharedView(4, 2, 4)));
        await edit(AT_3);
        await click('library-share-latest');
        await expect(tab()).resolves.toMatchObject({ templateKey: 'workspace:d1@4', code: 'SELECT 9;', savedCode: 'SELECT 2;' });
        expect(screen.queryByTestId('document-band')).toBeNull();
    });

    it('goes on from the one made as it is shared for the first time', async () => {
        mock(listShareAccounts).mockResolvedValue(good([BOB]));
        await edit();
        await click('library-share');
        fireEvent.click(screen.getByRole('checkbox', { name: 'BOB' }));
        mock(changeShares).mockImplementation(async (_aId: string, _aChanges: any, aFirst?: { publish?: () => Promise<any> }) => {
            await aFirst?.publish?.();
            return good([share(BOB)]);
        });
        mock(publishWorkspaceDoc).mockImplementation(async () => {
            at(3, 3);
            accounts(BOB);
            return good(sharedView(3, 3));
        });
        await click('library-share-save');
        await expect(tab()).resolves.toMatchObject({ templateKey: 'workspace:d1@3', code: 'SELECT 9;', savedCode: 'SELECT 2;' });
        expect(screen.queryByTestId('document-band')).toBeNull();
    });

    it('goes on from one that could not be read back', async () => {
        toasts();
        accounts(BOB);
        at(3, 2);
        await edit(AT_3);
        mock(publishWorkspaceDoc).mockResolvedValue(bad('unread'));
        at(4, 2, 4);
        await click('library-share-latest');
        expect(await screen.findByText('1 account can view the latest version')).toBeInTheDocument();
        await expect(tab()).resolves.toMatchObject({ templateKey: 'workspace:d1@4', code: 'SELECT 9;', savedCode: 'SELECT 2;' });
        expect(row(4)).toHaveTextContent('Shared');
        expect(screen.queryByTestId('library-share-latest')).toBeNull();
    });

    it('goes on from one whose answer was lost, once it is seen', async () => {
        accounts(BOB);
        at(3, 2);
        await edit(AT_3);
        mock(publishWorkspaceDoc).mockResolvedValue({ ...bad('failed', ''), code: 'no-response' });
        await click('library-share-latest');
        await expect(tab()).resolves.toMatchObject({ templateKey: 'workspace:d1@3' });
        at(4, 2, 4);
        await click('library-refresh');
        await expect(tab()).resolves.toMatchObject({ templateKey: 'workspace:d1@4', code: 'SELECT 9;', savedCode: 'SELECT 2;' });
        expect(screen.queryByTestId('document-band')).toBeNull();
    });

    it('stays behind a version made to be shared of an older one, which holds something else', async () => {
        accounts(BOB);
        at(3, 2);
        await edit(AT_3);
        at(4, 2, 4);
        const sView = sharedView(4, 2, 4);
        mock(getWorkspaceDoc).mockResolvedValue(good({ ...sView, changes: sView.changes.map((aChange) => (aChange.revision === 4 ? { ...aChange, source: 1 } : aChange)) }));
        await click('library-refresh');
        await expect(tab()).resolves.toMatchObject({ templateKey: 'workspace:d1@3' });
        expect(screen.getByTestId('document-band')).toBeInTheDocument();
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
        mock(listWorkspaceDocs).mockResolvedValue(good([]));
        await edit();
        expect(screen.getByTestId('document-band')).toHaveTextContent('This document was deleted.');
        await click('document-band-add');
        expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('Add');
    });
});
