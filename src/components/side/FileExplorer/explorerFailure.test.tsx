// The request layer resolves failures instead of rejecting (HTTP error → error.response,
// network → AxiosError). The explorer used to feed those straight into the tree parser (empty
// tree), leave '...' forever on a network failure, and swallow folder/delete failures — or crash
// on `.data.reason` of an AxiosError (issue-1544).

import i18n from '@/i18n';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { AxiosError } from 'axios';
import { FileExplorer } from './index';
import { getFiles, deleteFile, moveFile } from '@/api/repository/fileTree';
import { Toast } from '@/design-system/components';
import { gDeleteFileList } from '@/recoil/fileTree';

jest.mock('@/api/repository/fileTree', () => ({
    getFiles: jest.fn(),
    deleteFile: jest.fn(),
    moveFile: jest.fn(),
}));
// Wrap gDeleteFileTree so the item handed to DeleteFileTree can be asserted (it delegates to the real selector).
const mockDeleteFileTreeSpy = jest.fn();
jest.mock('@/recoil/fileTree', () => {
    const sActual = jest.requireActual('@/recoil/fileTree');
    const { selector } = jest.requireActual('recoil');
    return {
        ...sActual,
        gDeleteFileTree: selector({
            key: 'gDeleteFileTree_spy',
            get: () => {},
            set: (aOpts: any, aValue: any) => {
                mockDeleteFileTreeSpy(aValue);
                aOpts.set(sActual.gDeleteFileTree, aValue);
            },
        }),
    };
});
jest.mock('@/api/repository/api', () => ({
    getFileList: jest.fn(),
    postFileList: jest.fn(),
}));
// Stub the Toast MODULE, not the barrel (circular import; see bridge/deleteFailure.test.tsx).
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

const ROOT = {
    success: true,
    data: {
        name: '/',
        isDir: true,
        gitClone: false,
        children: [
            { name: 'keep.sql', isDir: false, type: '.sql', lastModifiedUnixMillis: 1, gitClone: false, virtual: false },
            { name: 'docs', isDir: true, type: 'dir', lastModifiedUnixMillis: 1, gitClone: false, virtual: false },
        ],
    },
};

const itemId = (aPathName: string) => `file-tree-item-${encodeURIComponent(aPathName)}`;

const renderExplorer = (aInit?: (set: any) => void) =>
    render(
        <RecoilRoot initializeState={({ set }) => aInit?.(set)}>
            <FileExplorer pGetInfo={jest.fn()} pSavedPath={undefined} pDisplay={true} />
        </RecoilRoot>
    );

const mountWithTree = async (aInit?: (set: any) => void) => {
    (getFiles as jest.Mock).mockResolvedValueOnce(ROOT);
    renderExplorer(aInit);
    await screen.findByTestId(itemId('/keep.sql'));
};

const clickRefresh = async () => {
    await act(async () => {
        fireEvent.click(screen.getByTestId('file-explorer-refresh'));
    });
};

describe('FileExplorer failure notice', () => {
    beforeEach(() => jest.clearAllMocks());

    it('keeps the previous tree and says why over it when Refresh gets an HTTP 500', async () => {
        await mountWithTree();
        (getFiles as jest.Mock).mockResolvedValueOnce({ status: 500, statusText: 'Internal', headers: {}, data: { success: false, reason: 'disk failure' } });
        await clickRefresh();

        expect(await screen.findByTestId('file-explorer-load-error')).toHaveTextContent('Not refreshed · disk failure · as of');
        expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();
        // a line that stays, not a toast that fades
        expect(Toast.error).not.toHaveBeenCalled();
    });

    it('a network error ends the refresh; Retry reads the tree again and clears the line', async () => {
        await mountWithTree();
        (getFiles as jest.Mock).mockResolvedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
        await clickRefresh();

        expect(await screen.findByTestId('file-explorer-load-error')).toHaveTextContent('Network Error');
        expect(screen.getByTestId('file-explorer-refresh').querySelector('.turning')).toBeNull();
        expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();

        (getFiles as jest.Mock).mockResolvedValueOnce(ROOT);
        await act(async () => {
            fireEvent.click(screen.getByTestId('file-explorer-load-error-retry'));
        });
        expect(screen.queryByTestId('file-explorer-load-error')).toBeNull();
    });

    it('a first read that fails is not an empty folder; an empty folder says so', async () => {
        (getFiles as jest.Mock).mockResolvedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
        renderExplorer();
        expect(await screen.findByTestId('file-explorer-load-error')).toHaveTextContent("Couldn't load · Network Error");
        expect(screen.queryByText('No files')).toBeNull();

        (getFiles as jest.Mock).mockResolvedValueOnce({ ...ROOT, data: { ...ROOT.data, children: [] } });
        await clickRefresh();
        expect(await screen.findByText('No files')).toBeInTheDocument();
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByText('파일이 없습니다')).toBeInTheDocument();
        } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    });

    it('a folder pressed while the tree is read again opens after it, and the read is kept', async () => {
        await mountWithTree();
        let answer!: (aValue: unknown) => void;
        (getFiles as jest.Mock).mockReturnValueOnce(new Promise((aResolve) => (answer = aResolve)));
        await clickRefresh();
        await act(async () => {
            fireEvent.click(screen.getByTestId(itemId('/docs')));
        });
        const sAsked = (getFiles as jest.Mock).mock.calls.length;
        const file = (aName: string) => ({ name: aName, isDir: false, type: '.sql', lastModifiedUnixMillis: 1, gitClone: false, virtual: false });
        (getFiles as jest.Mock).mockResolvedValueOnce({ success: true, data: { ...ROOT.data, name: 'docs', children: [file('inside.sql')] } });
        await act(async () => answer({ ...ROOT, data: { ...ROOT.data, children: [...ROOT.data.children, file('new.sql')] } }));
        expect(await screen.findByTestId(itemId('/new.sql'))).toBeInTheDocument();
        expect(await screen.findByTestId(itemId('/docs/inside.sql'))).toBeInTheDocument();
        expect((getFiles as jest.Mock).mock.calls.length).toBe(sAsked + 1);
    });

    it('Escape leaves a rename without renaming', async () => {
        await mountWithTree();
        fireEvent.contextMenu(screen.getByTestId(itemId('/keep.sql')));
        await act(async () => {
            fireEvent.click(await screen.findByTestId('rename'));
        });
        const sInput = screen.getByTestId('rename-input');
        fireEvent.change(sInput, { target: { value: 'other' } });
        await act(async () => {
            fireEvent.keyDown(sInput, { key: 'Escape', code: 'Escape' });
        });
        expect(screen.queryByTestId('rename-input')).toBeNull();
        expect(moveFile).not.toHaveBeenCalled();
        expect(screen.getByTestId(itemId('/keep.sql'))).toHaveTextContent('keep.sql');
    });

    it('toasts when opening a folder fails', async () => {
        await mountWithTree();
        (getFiles as jest.Mock).mockResolvedValueOnce({ status: 403, headers: {}, data: { success: false, reason: 'no permission' } });
        await act(async () => {
            fireEvent.click(screen.getByTestId(itemId('/docs')));
        });

        await waitFor(() => expect(Toast.error).toHaveBeenCalled());
        expect((Toast.error as jest.Mock).mock.calls[0][0]).toContain('no permission');
    });

    it('opening a corrupt .dsh from the tree toasts instead of an unhandled rejection, and opens no tab', async () => {
        const sRootWithDsh = { ...ROOT, data: { ...ROOT.data, children: [...ROOT.data.children, { name: 'broken.dsh', isDir: false, type: '.dsh', lastModifiedUnixMillis: 1, gitClone: false, virtual: false }] } };
        (getFiles as jest.Mock).mockResolvedValueOnce(sRootWithDsh);
        renderExplorer();
        await screen.findByTestId(itemId('/broken.dsh'));
        (getFiles as jest.Mock).mockResolvedValueOnce('{"dashboard": {not json');
        const sUnhandled = jest.fn();
        process.on('unhandledRejection', sUnhandled);
        try {
            await act(async () => {
                fireEvent.click(screen.getByTestId(itemId('/broken.dsh')));
            });
            await waitFor(() => expect(Toast.error).toHaveBeenCalled());
            expect((Toast.error as jest.Mock).mock.calls[0][1]).toEqual(expect.objectContaining({ testId: 'file-explorer-error-toast' }));
            await new Promise((r) => setTimeout(r, 0));
            expect(sUnhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', sUnhandled);
        }
    });

    it('a single delete that gets an AxiosError toasts instead of throwing a TypeError', async () => {
        await mountWithTree();
        (deleteFile as jest.Mock).mockResolvedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
        fireEvent.contextMenu(screen.getByTestId(itemId('/keep.sql')));
        await act(async () => {
            fireEvent.click(await screen.findByText('Delete'));
        });
        await act(async () => {
            fireEvent.click(await screen.findByTestId('file-delete-confirm'));
        });

        await waitFor(() => expect(Toast.error).toHaveBeenCalled());
        expect(deleteFile).toHaveBeenCalledWith('/', 'keep.sql', expect.objectContaining({ recursive: false,
            handlers: expect.objectContaining({onRejected: expect.any(Function)}) }));
        expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();
    });

    it('multi-delete calls deleteFile per item with its own recursive flag and no undefined entries', async () => {
        const sFolder = { depth: 1, dirs: [], files: [], id: 'docs', name: 'docs', parentId: '0', type: 1, path: '/', gitClone: false, gitUrl: undefined, gitStatus: undefined, virtual: false, isOpen: false };
        const sFile = { content: '1', depth: 1, id: 'keep.sql', name: 'keep.sql', parentId: '0', type: 0, path: '/' };
        await mountWithTree((set) => set(gDeleteFileList, [sFolder, sFile] as any));
        (deleteFile as jest.Mock).mockResolvedValueOnce({ success: true, reason: 'success' }).mockResolvedValueOnce({ status: 409, headers: {}, data: { success: false, reason: 'busy' } });

        fireEvent.contextMenu(screen.getByTestId(itemId('/keep.sql')));
        await act(async () => {
            fireEvent.click(await screen.findByText('Delete'));
        });
        await act(async () => {
            fireEvent.click(await screen.findByText('Recursive delete directory'));
        });
        await act(async () => {
            fireEvent.click(await screen.findByTestId('file-delete-confirm'));
        });

        await waitFor(() => expect(deleteFile).toHaveBeenCalledTimes(2));
        const sCalls = (deleteFile as jest.Mock).mock.calls;
        expect(sCalls).toContainEqual(['/', 'docs', expect.objectContaining({ recursive: true,
            handlers: expect.objectContaining({onRejected: expect.any(Function)}) })]);
        expect(sCalls).toContainEqual(['/', 'keep.sql', expect.objectContaining({ recursive: false,
            handlers: expect.objectContaining({onRejected: expect.any(Function)}) })]);
        sCalls.forEach((aCall) => aCall.forEach((aArg: unknown) => expect(aArg).not.toBeUndefined()));
        // only the succeeded folder reaches DeleteFileTree, and it carries type/depth (removeDir needs them)
        await waitFor(() => expect(mockDeleteFileTreeSpy).toHaveBeenCalledTimes(1));
        expect(mockDeleteFileTreeSpy).toHaveBeenCalledWith(expect.objectContaining({ path: '/', name: 'docs', type: 1, depth: 1 }));
        await waitFor(() => expect(screen.queryByTestId(itemId('/docs'))).toBeNull());
        expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();
        await waitFor(() => expect(Toast.error).toHaveBeenCalled());
        expect((Toast.error as jest.Mock).mock.calls.at(-1)[0]).toContain('busy');
    });
});

it('translates local refresh fallback and preserves server reasons and the existing tree', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.clearAllMocks();
        await mountWithTree();
        (getFiles as jest.Mock).mockResolvedValueOnce(null);
        await clickRefresh();
        expect(await screen.findByTestId('file-explorer-load-error')).toHaveTextContent('파일 목록을 불러오지 못했습니다.');
        expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();
        (getFiles as jest.Mock).mockResolvedValueOnce({ success: false, reason: 'SERVER SQL ERROR' });
        await clickRefresh();
        expect(await screen.findByTestId('file-explorer-load-error')).toHaveTextContent('SERVER SQL ERROR');
        expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates delete failures on the same tree and leaves an identical server reason intact', async () => {
    await mountWithTree();
    try {
        for (const [lang, reason] of [['en', ''], ['ko', ''], ['ko', 'Failed to delete.'], ['en', '']]) {
            await act(async () => { await i18n.changeLanguage(lang); });
            (deleteFile as jest.Mock).mockResolvedValueOnce({ status: 409, headers: {}, data: { success: false, reason } });
            fireEvent.contextMenu(screen.getByTestId(itemId('/keep.sql')));
            fireEvent.click(await screen.findByText(i18n.t('explorer.delete.label')));
            await act(async () => { fireEvent.click(await screen.findByTestId('file-delete-confirm')); });
            expect(Toast.error).toHaveBeenLastCalledWith(reason || i18n.t('file-explorer-errors.delete-failed.error'), expect.anything());
            expect(screen.getByTestId(itemId('/keep.sql'))).toBeInTheDocument();
        }
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('reports a translated multi-delete failure with each original file name and server reason', async () => {
    const selected = [{ type: 0, path: '/', name: 'keep.sql' }, { type: 1, path: '/', name: 'docs' }];
    await mountWithTree(set => set(gDeleteFileList, selected as any));
    (deleteFile as jest.Mock).mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: false, reason: 'Failed to delete.' });
    fireEvent.contextMenu(screen.getByTestId(itemId('/keep.sql')));
    fireEvent.click(await screen.findByText('Delete'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { fireEvent.click(await screen.findByTestId('file-delete-confirm')); });
        expect(Toast.error).toHaveBeenLastCalledWith('keep.sql: 삭제하지 못했습니다.\ndocs: Failed to delete.', expect.anything());
        for (const item of selected) expect(screen.getByTestId(itemId('/' + item.name))).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
