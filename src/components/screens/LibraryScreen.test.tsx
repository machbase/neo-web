import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { LibrarySide } from '@/components/side/Library';
import { deleteWorkspaceDoc, getWorkspaceDoc, getWorkspaceDocContent, listWorkspaceDocs, restoreWorkspaceDoc, saveWorkspaceDoc, createWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { isCurUserEqualAdmin } from '@/utils';
import { LibraryScreen } from './LibraryScreen';

jest.mock('@/api/repository/workspaceDocs');
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));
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

beforeEach(() => {
    jest.resetAllMocks();
    mock(isCurUserEqualAdmin).mockReturnValue(true);
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2)]));
    mock(getWorkspaceDoc).mockResolvedValue(good(view(2)));
    mock(getWorkspaceDocContent).mockResolvedValue(good('SELECT 1;'));
});

it('shows the latest version, and an older one beside what changed since', async () => {
    await show();
    expect(code()).toBe('SELECT 2;');
    expect(screen.queryByTestId('library-restore')).toBeNull();
    await click('library-version-1');
    expect(code()).toBe('SELECT 1;');
    await click('library-compare');
    expect(code()).toBe('-SELECT 1;|+SELECT 2;');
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
    await click('library-delete');
    await click('library-delete-confirm');
    expect(screen.getByTestId('library-delete-modal')).toHaveTextContent('disk is full');
    await click('library-delete-confirm');
    await waitFor(() => expect(screen.queryByTestId('library-delete-modal')).toBeNull());
    expect(screen.queryByTestId('library-item-d1')).toBeNull();
});

it('locks the restore of a version it could not read, and reads it again', async () => {
    mock(getWorkspaceDocContent).mockResolvedValueOnce(bad('failed'));
    await show();
    await click('library-version-1');
    expect(screen.getByText('Could not load v1')).toBeInTheDocument();
    expect(screen.getByTestId('library-restore')).toBeDisabled();
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(code()).toBe('SELECT 1;');
});

it('updates the save dialog language without losing the draft name or the server error', async () => {
    await show([SQL_TAB]);
    await click('library-save-tab');
    const name = screen.getByTestId('library-save-name');
    fireEvent.change(name, { target: { value: '월별 Report' } });
    mock(createWorkspaceDoc).mockResolvedValueOnce(bad('failed', 'disk is full'));
    await click('library-save-confirm');

    const language = i18n.language;
    try {
        for (const [code, title] of [
            ['ko', '열린 탭 저장'],
            ['ja', '開いているタブを保存'],
            ['zh', '保存已打开的标签页'],
            ['en', 'Save an open tab'],
        ]) {
            await act(async () => { await i18n.changeLanguage(code); });
            const dialog = screen.getByTestId('library-save-modal');
            expect(dialog).toHaveTextContent(title);
            expect(dialog).toHaveTextContent('disk is full');
            expect(screen.getByTestId('library-save-name')).toHaveValue('월별 Report');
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
    await show([SQL_TAB]);
    await click('library-save-tab');
    expect(screen.getByTestId('library-save-confirm')).toHaveTextContent('Save as v3');
    await click('library-save-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');

    await click('library-save-tab');
    fireEvent.change(screen.getByTestId('library-save-name'), { target: { value: 'other' } });
    await click('library-save-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledWith('other.sql', 'sql', 'SELECT 9;');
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
    await click('library-save-tab');
    await click('library-save-confirm');
    expect(screen.getByTestId('library-save-modal')).toHaveTextContent('disk is full');
    mock(listWorkspaceDocs).mockResolvedValue(good([doc(2)]));
    await click('library-save-confirm');
    expect(screen.getByTestId('library-save-modal')).toHaveTextContent('daily.sql is already here at v2');
    expect(createWorkspaceDoc).not.toHaveBeenCalled();
    await click('library-save-confirm');
    expect(saveWorkspaceDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 2 }), 'SELECT 9;');
});

it('does not offer to save again what was saved and could not be read back', async () => {
    mock(listWorkspaceDocs).mockResolvedValue(good([]));
    mock(createWorkspaceDoc).mockResolvedValue(bad('unread'));
    await show([SQL_TAB]);
    await click('library-save-tab');
    await click('library-save-confirm');
    expect(createWorkspaceDoc).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('library-save-modal')).toBeNull();
});

it("asks nothing of the server for an account that is not SYS's", async () => {
    mock(isCurUserEqualAdmin).mockReturnValue(false);
    await show();
    expect(screen.getByText('Only the SYS account can use My workspace for now')).toBeInTheDocument();
    expect(screen.queryByTestId('library-save-tab')).not.toBeInTheDocument();
    expect(screen.queryByTestId('library-search')).not.toBeInTheDocument();
    expect(listWorkspaceDocs).not.toHaveBeenCalled();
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
    expect(selected).toHaveTextContent('Dec 7 08:09');
    expect(screen.getByTestId('library-item-d1')).toHaveTextContent('Today');
    // Both the panel and screen fetch on mount. Count only requests triggered by the language change.
    mock(listWorkspaceDocs).mockClear();
    mock(getWorkspaceDoc).mockClear();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('library-item-d1')).toHaveTextContent('오늘');
        expect(selected).toHaveTextContent('12월 7일 08:09');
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
    await click('library-save-tab');
    await click('library-save-confirm');
    const dialog = screen.getByTestId('library-save-modal');
    expect(dialog).toHaveTextContent(server);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(dialog).toHaveTextContent('문서 크기가 512 KiB를 초과했습니다.');
        expect(saveWorkspaceDoc).toHaveBeenCalledTimes(1);
        await click('library-save-confirm');
        expect(dialog).toHaveTextContent(server);
        expect(screen.getByTestId('library-save-name')).toHaveValue('daily');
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
