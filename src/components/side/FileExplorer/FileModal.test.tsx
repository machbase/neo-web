// New file used to POST straight away: the server POST overwrites, so creating `a.sql` where one
// already existed silently replaced its content with the default payload (issue-1544 High1).

import { render, screen, fireEvent, waitFor, act, within, cleanup } from '@testing-library/react';
import { useReadTabsTransaction, useTabRuntimeCommands, useTabBoards } from '@/features/tabs/runtime';
import { useTabStoreApi } from '@/features/tabs/store';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { FileModal } from './FileModal';
import { postFileList } from '@/api/repository/api';
import { getFiles } from '@/api/repository/fileTree';
import { gRecentDirectory } from '@/recoil/fileTree';

jest.mock('@/api/repository/api', () => ({
    postFileList: jest.fn(),
}));
jest.mock('@/api/repository/fileTree', () => ({
    getFiles: jest.fn(),
}));
jest.mock('@/utils/UpdateTree', () => ({
    TreeFetchDrilling: jest.fn(() => Promise.resolve({ tree: {} })),
}));

const parent = (aChildren: { name: string; isDir: boolean }[]) => ({ success: true, data: { isDir: true, name: '/', children: aChildren } });

let sBoards: any[] = [];
let commands: ReturnType<typeof useTabRuntimeCommands>;
let read: ReturnType<typeof useReadTabsTransaction>;
let store: ReturnType<typeof useTabStoreApi>;
const BoardProbe = () => {
    store = useTabStoreApi();
    commands = useTabRuntimeCommands();
    read = useReadTabsTransaction();
    sBoards = useTabBoards();
    return null;
};

const renderModal = (aPath: string, aTabs?: any[]) => {
    const setIsOpen = jest.fn();
    render(
        <TabsTestRoot
            initialBoards={aTabs}
            initialSelectedTab={aTabs?.[0].id}
            initializeState={({ set }) => set(gRecentDirectory, aPath)}
        >
            <FileModal setIsOpen={setIsOpen} />
            <BoardProbe />
        </TabsTestRoot>
    );
    return setIsOpen;
};

const clickOk = async () => {
    await act(async () => {
        fireEvent.click(screen.getByTestId('file-new-confirm'));
    });
};

describe('FileModal — existing name', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (postFileList as jest.Mock).mockResolvedValue({ success: true });
    });

    it('asks before overwriting an existing file and does not POST until confirmed', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        renderModal('/a.sql');
        await clickOk();

        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        expect(postFileList).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
    });

    it('does not POST when the overwrite is cancelled', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        renderModal('/a.sql');
        await clickOk();

        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('cancel'));
        });
        await waitFor(() => expect(screen.queryByTestId('file-overwrite-dialog')).toBeNull());
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('asks for a case-only different name, naming the existing file (r12)', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        renderModal('/A.SQL');
        await clickOk();

        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        expect(sDialog).toHaveTextContent("A file named 'a.sql' already exists.");
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('r20 M1: A.sql typed, a.sql there → asked about a.sql, after OK the POST and tree drill use the TYPED A.sql', async () => {
        const { TreeFetchDrilling } = jest.requireMock('@/utils/UpdateTree');
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        renderModal('/A.sql');
        await clickOk();
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        expect(sDialog).toHaveTextContent("A file named 'a.sql' already exists.");
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect((postFileList as jest.Mock).mock.calls[0][2]).toBe('A.sql');
        expect(TreeFetchDrilling).toHaveBeenCalledWith(expect.anything(), '/A.sql', true);
    });

    it('r20 M1 in a sub folder: /sub/A.sql typed, a.sql there → POST dir sub + A.sql, tree drill /sub/A.sql', async () => {
        const { TreeFetchDrilling } = jest.requireMock('@/utils/UpdateTree');
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        renderModal('/sub/A.sql');
        await clickOk();
        expect(getFiles).toHaveBeenCalledWith('/sub/');
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect((postFileList as jest.Mock).mock.calls[0].slice(1)).toEqual(['sub', 'A.sql']);
        expect(TreeFetchDrilling).toHaveBeenCalledWith(expect.anything(), '/sub/A.sql', true);
    });

    it('r20 M3: after a confirmed overwrite the tab open on that file shows the written (empty) content; a tab on another file is untouched', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        renderModal('/a.sql', [
            { id: 'onFile', name: 'a.sql', path: '/', type: 'sql', code: 'old edits', savedCode: 'old' },
            { id: 'other', name: 'b.sql', path: '/', type: 'sql', code: 'b', savedCode: 'b' },
        ]);
        await clickOk();
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(sBoards.find((aT) => aT.id === 'onFile')?.savedCode).toBe(''));
        expect(sBoards.find((aT) => aT.id === 'onFile')).toMatchObject({ code: '', savedCode: '' });
        expect(sBoards.find((aT) => aT.id === 'other')).toMatchObject({ code: 'b', savedCode: 'b' });
    });

    it('protects all late drafts before selecting a representative, including an edit undone while waiting', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'a.sql', isDir: false }]));
        const tab = { id: 'first', name: 'a.sql', path: '/', type: 'sql', code: 'original', savedCode: 'old' };
        renderModal('/a.sql', [tab, { ...tab, id: 'second' }, { ...tab, id: 'third' }]);
        let finish!: (result: any) => void;
        (postFileList as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await clickOk();
        const prompt = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => { fireEvent.click(within(prompt).getByTestId('confirm')); });
        expect(finish).toBeDefined();
        act(() => {
            commands.updateBoards(boards => boards.map(b => b.id === 'first' ? b : { ...b, code: 'LATE_EDIT' }));
            commands.updateBoards(boards => boards.map(b => b.id !== 'third' ? b : { ...b, code: 'original' }));
            commands.appendAndSelectTab({ ...tab, id: 'opened', code: 'late open' } as any);
        });
        await act(async () => { finish({ success: true }); });
        expect(sBoards.map(b => [b.id, b.code, b.savedCode])).toEqual([
            ['first', '', ''], ['second', 'LATE_EDIT', ''], ['third', 'original', ''], ['opened', 'late open', ''],
        ]);
        expect(read.getSelectedTabId()).toBe('opened');
        expect(read.getTabMeta('first')).toMatchObject({ externalSyncRevision: 1, remountRevision: 0, userEditRevision: 0 });
        expect(read.getTabMeta('second')).toMatchObject({ externalSyncRevision: 0, remountRevision: 0, userEditRevision: 1 });
    });

    it('keeps variables imported through a legacy dashboard writer after confirmation', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'b.dsh', isDir: false }]));
        const tab = { id: 'd', name: 'b.dsh', path: '/', type: 'dsh', dashboard: { panels: [], variables: [] } };
        renderModal('/b.dsh', [tab]);
        let finish!: (result: any) => void;
        (postFileList as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await clickOk();
        const prompt = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => { fireEvent.click(within(prompt).getByTestId('confirm')); });
        const variables = [{ name: 'LATE_EDIT' }];
        act(() => {
            // 기존 변수 가져오기는 편집 횟수를 올리지 않고 대시보드 내용만 바꾼다.
            const { meta, payload } = store.getActiveTab();
            if (payload.kind !== 'dsh') throw new Error('Expected dashboard');
            store.commands.replaceTabPayload({
                ownerTabId: meta.id, sessionRevision: read.getSessionRevision(), remountRevision: meta.remountRevision,
            }, { ...payload, document: { ...payload.document, variables } });
            expect(store.getActiveTab().meta.userEditRevision).toBe(meta.userEditRevision);
        });
        await act(async () => { finish({ success: true }); });
        const posted = (postFileList as jest.Mock).mock.calls[0][0];
        expect(sBoards).toMatchObject([{ id: 'd', dashboard: { variables }, savedCode: JSON.stringify(posted.dashboard) }]);
        expect(read.getSelectedTabId()).toBe('d');
    });

    it('r20 M3: a board tab (.dsh) on the overwritten file is closed (its model is not code)', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'b.dsh', isDir: false }]));
        renderModal('/b.dsh', [{ id: 'dsh', name: 'b.dsh', path: '/', type: 'dsh', dashboard: {} }]);
        await clickOk();
        const sDialog = await screen.findByTestId('file-overwrite-dialog');
        await act(async () => {
            fireEvent.click(within(sDialog).getByTestId('confirm'));
        });
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(sBoards.find((aT) => aT.id === 'dsh')).toBeUndefined());
        expect(sBoards).toHaveLength(1);
        expect(sBoards[0]).toMatchObject({ type: 'new', id: read.getSelectedTabId() });
    });

    it('r20 M3: a new file (no question) leaves a same-name tab alone', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([]));
        const setIsOpen = renderModal('/a.sql', [{ id: 'stale', name: 'a.sql', path: '/', type: 'sql', code: 'unsaved', savedCode: 'x' }]);
        await clickOk();
        await waitFor(() => expect(setIsOpen).toHaveBeenCalledWith(false));
        expect(sBoards.find((aT) => aT.id === 'stale')).toMatchObject({ code: 'unsaved', savedCode: 'x' });
    });

    it('a missing parent folder is reported in the dialog, no POST', async () => {
        (getFiles as jest.Mock).mockResolvedValue({ status: 404, headers: {}, data: { success: false, reason: 'stat: no such file or directory' } });
        renderModal('/nope/a.sql');
        await clickOk();
        expect(await screen.findByTestId('file-new-error')).toHaveTextContent("The folder '/nope/' does not exist.");
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('a failed parent lookup shows the server reason inside the dialog (r13)', async () => {
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { success: false, reason: 'lookup failed' } });
        renderModal('/a.sql');
        await clickOk();
        expect(await screen.findByTestId('file-new-error')).toHaveTextContent('lookup failed');
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('creates an empty dashboard with no tab fields, even for an uppercase extension', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'x-1.dsh', isDir: false }, { name: 'x-3.dsh', isDir: false }]));
        renderModal('/X-2.DSH');
        await clickOk();
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect((postFileList as jest.Mock).mock.calls[0]).toStrictEqual([{
            dashboard: {
                timeRange: { start: 'now-3h', end: 'now', refresh: 'Off' },
                distanceRange: { start: '', end: '' },
                panels: [],
                variables: [],
            },
        }, '/', 'X-2.DSH']);
    });

    it('creates each empty .taz file with a unique pure TAZ documentId and no leaked tab keys', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([]));
        const first = renderModal('/first.taz');
        await clickOk();
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect(first).toHaveBeenCalledWith(false);
        cleanup();

        const second = renderModal('/second.taz');
        await clickOk();
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(2));
        expect(second).toHaveBeenCalledWith(false);

        const firstPayload = (postFileList as jest.Mock).mock.calls[0][0];
        const secondPayload = (postFileList as jest.Mock).mock.calls[1][0];
        for (const payload of [firstPayload, secondPayload]) {
            expect(payload).toMatchObject({
                type: 'taz',
                version: '2.1.0',
                panels: [],
                boardTimeRange: { start: '', end: '' },
                boardNumericRange: { start: '', end: '' },
            });
            expect(typeof payload.id).toBe('string');
            expect(payload.id.length).toBeGreaterThan(0);
            expect(payload).not.toHaveProperty('name');
            expect(payload).not.toHaveProperty('path');
            expect(payload).not.toHaveProperty('savedCode');
            expect(payload).not.toHaveProperty('sheet');
        }
        expect(firstPayload.id).not.toBe(secondPayload.id);
    });

    it.each([
        ['/X.DSH', 'dashboard'],
        ['/x.Wrk', 'data'],
    ])('%s gets the default payload of its type (extension via extractionExtension)', async (aPath, aKey) => {
        (getFiles as jest.Mock).mockResolvedValue(parent([]));
        renderModal(aPath);
        await clickOk();
        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        const sPayload = (postFileList as jest.Mock).mock.calls[0][0];
        expect(typeof sPayload === 'string' ? sPayload : JSON.stringify(sPayload)).toContain(aKey);
    });

    it.each(['a.sql', 'board.dsh'])('blocks %s when a folder has the same name', async (name) => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name, isDir: true }]));
        renderModal('/' + name);
        await clickOk();

        expect(await screen.findByTestId('file-new-error')).toBeInTheDocument();
        expect(screen.queryByTestId('file-overwrite-dialog')).toBeNull();
        expect(postFileList).not.toHaveBeenCalled();
    });

    it.each(['/dir/', '/a.exe', '/.hidden/a.sql', '/ .sql'])('OK before the 200ms debounce does not POST an invalid path %s', async (aPath) => {
        (getFiles as jest.Mock).mockResolvedValue(parent([]));
        renderModal(aPath);
        // no timer advance: sValResult is still its initial `true`
        await clickOk();

        expect(await screen.findByTestId('file-new-error')).toBeInTheDocument();
        expect(getFiles).not.toHaveBeenCalled();
        expect(postFileList).not.toHaveBeenCalled();
    });

    it('posts immediately for a new name', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'other.sql', isDir: false }]));
        const setIsOpen = renderModal('/a.sql');
        await clickOk();

        await waitFor(() => expect(postFileList).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('file-overwrite-dialog')).toBeNull();
        await waitFor(() => expect(setIsOpen).toHaveBeenCalledWith(false));
    });

    it('a failed POST shows the server reason in the dialog', async () => {
        (getFiles as jest.Mock).mockResolvedValue(parent([]));
        (postFileList as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { success: false, reason: 'permission denied' } });
        renderModal('/new.sql');
        await clickOk();

        expect(await screen.findByTestId('file-new-error')).toHaveTextContent('permission denied');
    });
});

it('translates validation while preserving the rejected filename and blocking the request', async () => {
    const i18n = (await import('@/i18n')).default;
    (postFileList as jest.Mock).mockClear();
    renderModal('/Plant.EXE');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        await clickOk();
        expect(screen.getByTestId('file-new-error')).toHaveTextContent('지원하지 않는 파일 형식');
        expect(screen.getByTestId('file-new-error')).toHaveTextContent('.EXE');
        expect(postFileList).not.toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('updates a local filename error after switching languages without changing the path', async () => {
    const i18n = (await import('@/i18n')).default;
    renderModal('/Plant.EXE');
    try {
        await clickOk();
        expect(screen.getByTestId('file-new-error')).toHaveTextContent("'.EXE' is not a supported file type.");
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('file-new-error')).toHaveTextContent('지원하지 않는 파일 형식');
        expect(screen.getByTestId('file-new-path-input')).toHaveValue('/Plant.EXE');
        expect(postFileList).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([false, true])('switches only a client fallback, preserving an identical server error (server=%s)', async (server) => {
    const i18n = (await import('@/i18n')).default;
    (getFiles as jest.Mock).mockResolvedValue(parent([]));
    (postFileList as jest.Mock).mockResolvedValue(server ? { success: false, reason: 'Failed to create the file.' } : { success: false });
    renderModal('/plant.sql');
    try {
        await clickOk();
        expect(await screen.findByTestId('file-new-error')).toHaveTextContent('Failed to create the file.');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('file-new-error')).toHaveTextContent(server ? 'Failed to create the file.' : '파일을 만들지 못했습니다.');
        expect(screen.getByTestId('file-new-path-input')).toHaveValue('/plant.sql');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('updates a folder conflict on language change while keeping its original name', async () => {
    const i18n = (await import('@/i18n')).default;
    (postFileList as jest.Mock).mockClear();
    (getFiles as jest.Mock).mockResolvedValue(parent([{ name: 'Plant.SQL', isDir: true }]));
    renderModal('/plant.sql');
    try {
        await clickOk();
        expect(screen.getByTestId('file-new-error')).toHaveTextContent("A folder named 'Plant.SQL' already exists.");
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('file-new-error')).toHaveTextContent("'Plant.SQL'");
        expect(screen.getByTestId('file-new-error')).not.toHaveTextContent('A folder named');
        expect(postFileList).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
