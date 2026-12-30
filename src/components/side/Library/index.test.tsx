import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createWorkspace, createWorkspaceDoc, deleteWorkspace, getWorkspaceContents, listWorkspaceDocs, moveToWorkspace } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { LibrarySide } from './index';

jest.mock('@/api/repository/workspaceDocs', () => ({
    ...jest.requireActual('@/api/repository/workspaceDocs'),
    createWorkspace: jest.fn(),
    createWorkspaceDoc: jest.fn(),
    deleteWorkspace: jest.fn(),
    getWorkspaceContents: jest.fn(),
    listWorkspaceDocs: jest.fn(),
    moveToWorkspace: jest.fn(),
}));

const mock = (aFunction: unknown) => aFunction as jest.Mock;
const doc = (id: string, name: string, workspace: string, version = 1) => ({ id, name, kind: 'sql', version, updated: 1, workspace });
const DOCS = [doc('d1', 'press.sql', 'default', 3), doc('d2', 'daily.sql', 'w1'), doc('d3', 'press.sql', 'w1')];
const WORKSPACES = [{ id: 'default' }, { id: 'w1', name: 'Line A' }, { id: 'w2', name: 'Weekly' }];
const list = (docs: object[] = DOCS, workspaces: object[] = WORKSPACES) => mock(listWorkspaceDocs).mockResolvedValue({ ok: true, data: { docs, workspaces } });
const TAB = { id: 't1', type: 'sql', name: 'press.sql', code: 'SELECT 9;', savedCode: 'SELECT 1;', path: '', templateKey: 'workspace:d2@1' };

let sTabs: string[] = [];
/** Every workspace starts folded. */
const openAll = async () => {
    for (const aRow of document.querySelectorAll('[data-workspace] > :first-child')) await act(async () => void fireEvent.click(aRow));
};
const show = async (aBoards: object[] = [], aIsOpened = true) => {
    render(
        <TabsTestRoot initialBoards={aBoards as any}>
            <TabsStateObserver onChange={({ boards }) => (sTabs = boards.map(({ id }) => id))} />
            <LibrarySide />
        </TabsTestRoot>,
    );
    await act(async () => {});
    if (aIsOpened) await openAll();
};
const click = (aId: string) => act(async () => void fireEvent.click(screen.getByTestId(aId)));
const type = (aId: string, value: string) => act(async () => void fireEvent.change(screen.getByTestId(aId), { target: { value } }));
const menu = (aId: string) => act(async () => void fireEvent.contextMenu(screen.getByTestId(aId)));
/** Each workspace with what is under it. */
const tree = () => screen.getAllByRole('group').map((aGroup) => [aGroup.getAttribute('aria-label'), ...[...aGroup.querySelectorAll('[data-testid^="library-item-"]')].map((aRow) => aRow.getAttribute('data-testid')!.slice(13))]);

beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    list();
});

it('lists each workspace folded, and opens and folds one with its documents', async () => {
    await show([], false);
    expect(tree()).toEqual([['Default workspace'], ['Line A'], ['Weekly']]);
    expect(screen.getByTestId('library-workspace-w1')).toHaveTextContent('2 documents');
    await openAll();
    expect(tree()).toEqual([['Default workspace', 'd1'], ['Line A', 'd2', 'd3'], ['Weekly']]);
    expect(screen.getByTestId('library-workspace-w1')).toHaveTextContent('2 documents');
    expect(screen.getAllByText('No documents.')).toHaveLength(1);
    await click('library-workspace-w1');
    expect(tree()[1]).toEqual(['Line A']);
});

it('shows the default workspace from the start, with nothing in it', async () => {
    list([], [{ id: 'default' }]);
    await show();
    expect(tree()).toEqual([['Default workspace']]);
    expect(screen.getByText('No documents.')).toBeInTheDocument();
    expect(screen.queryByText('No saved documents')).toBeNull();
});

it('opens the workspace of the document that is picked, and of no other', async () => {
    mock(createWorkspaceDoc).mockResolvedValue({ ok: true, data: { ...doc('d9', 'Untitled.sql', 'w1'), content: '', changes: [] } });
    await show([], false);
    await click('library-workspace-add-w1');
    await click('library-menu-add-document');
    await click('library-new-sql');
    expect(tree()).toEqual([['Default workspace'], ['Line A', 'd9', 'd2', 'd3'], ['Weekly']]);
});

it('finds documents by name, or a workspace by its own with all that is in it', async () => {
    await show();
    await type('library-search', 'press');
    expect(tree()).toEqual([['Default workspace', 'd1'], ['Line A', 'd3']]);
    expect(screen.getByTestId('library-workspace-w1')).toHaveTextContent('1/2');
    await type('library-search', 'line a');
    expect(tree()).toEqual([['Line A', 'd2', 'd3']]);
    await type('library-search', 'zzz');
    expect(screen.getByText('No matching documents')).toBeInTheDocument();
});

it('makes a workspace of a name that no other has', async () => {
    mock(createWorkspace).mockResolvedValue({ ok: true, data: { id: 'w3', name: 'Line B' } });
    await show();
    await click('library-add');
    await click('library-workspace-confirm');
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    await type('library-workspace-name', 'Default workspace');
    await click('library-workspace-confirm');
    expect(screen.getByText('There is a workspace with this name.')).toBeInTheDocument();
    expect(createWorkspace).not.toHaveBeenCalled();
    await type('library-workspace-name', ' Line B ');
    await click('library-workspace-confirm');
    expect(createWorkspace).toHaveBeenCalledWith('Line B', undefined);
    expect(tree().at(-1)).toEqual(['Line B']);
});

it('moves a document where none has its name', async () => {
    mock(moveToWorkspace).mockResolvedValue({ ok: true, data: undefined });
    await show();
    await menu('library-item-d1');
    await click('library-menu-move');
    expect(screen.getByTestId('library-move-confirm')).toBeDisabled();
    await click('library-move-w1');
    expect(screen.getByText('There is a document with this name there.')).toBeInTheDocument();
    expect(screen.getByTestId('library-move-confirm')).toBeDisabled();
    await click('library-move-w2');
    // taken in another window meanwhile
    list([...DOCS, doc('d4', 'press.sql', 'w2')]);
    await click('library-move-confirm');
    expect(moveToWorkspace).not.toHaveBeenCalled();
    expect(screen.getByText('There is a document with this name there.')).toBeInTheDocument();
    list();
    await click('library-move-default');
    await act(async () => void fireEvent.click(within(screen.getByTestId('library-move-modal')).getByText('Cancel')));
    await click('library-refresh');
    await menu('library-item-d1');
    await click('library-menu-move');
    await click('library-move-w2');
    await click('library-move-confirm');
    expect(moveToWorkspace).toHaveBeenCalledWith(['d1'], 'w2');
    expect(screen.queryByTestId('library-move-modal')).toBeNull();
});

it('deletes a workspace with its documents and their tabs, once what is there is what was said', async () => {
    const [, d2, d3] = DOCS;
    mock(getWorkspaceContents).mockResolvedValue({ ok: true, data: { docs: [d2, d3], versions: 5 } });
    mock(deleteWorkspace).mockResolvedValueOnce({ ok: false, cause: 'conflict', reason: '' }).mockResolvedValueOnce({ ok: true, data: undefined });
    await show([TAB, { ...TAB, id: 't2', templateKey: 'workspace:d1@3' }]);
    await click('library-workspace-menu-w1');
    await click('library-menu-delete-workspace');
    expect(screen.getByTestId('library-workspace-delete-modal')).toHaveTextContent('its documents (2) and all their saved versions (5)');
    expect(screen.getByText('Unsaved changes in open tabs will be lost too.')).toBeInTheDocument();
    await click('library-workspace-delete-confirm');
    expect(screen.getByText(/have changed since/)).toBeInTheDocument();
    expect(sTabs).toContain('t1');
    list([DOCS[0]], [WORKSPACES[0], WORKSPACES[2]]);
    await click('library-workspace-delete-confirm');
    expect(deleteWorkspace).toHaveBeenLastCalledWith('w1', [d2, d3]);
    expect(sTabs).not.toContain('t1');
    expect(sTabs).toContain('t2');
    expect(tree()).toEqual([['Default workspace', 'd1'], ['Weekly']]);
});

it('keeps the last workspace', async () => {
    list([DOCS[0]], [{ id: 'default' }]);
    await show();
    await menu('library-workspace-default');
    expect(screen.getByTestId('library-menu-delete-workspace')).toBeDisabled();
    await menu('library-item-d1');
    expect(screen.queryByTestId('library-menu-move')).toBeNull();
});

it('adds to the workspace asked for, whose names alone count, or to one made with it', async () => {
    mock(createWorkspaceDoc).mockResolvedValue({ ok: true, data: { ...doc('d9', 'daily.sql', 'w2'), content: '', changes: [] } });
    mock(createWorkspace).mockResolvedValue({ ok: true, data: { id: 'w3', name: 'Line B' } });
    await show([{ ...TAB, name: 'daily', templateKey: undefined }]);
    await click('library-workspace-add-w1');
    await click('library-menu-add-document');
    // it has one of that name
    expect(screen.getByTestId('library-add-confirm')).toHaveTextContent('v2');
    await act(async () => void fireEvent.click(within(screen.getByTestId('library-add-modal')).getByText('Cancel')));
    await click('library-workspace-add-w2');
    await click('library-menu-add-document');
    await click('library-add-confirm');
    expect(createWorkspaceDoc).toHaveBeenLastCalledWith('daily.sql', 'sql', 'SELECT 9;', 'w2', undefined);
});

it('takes the tooltip of a row button away while what it opened is there', async () => {
    await show();
    const tooltip = (aId: string) => screen.getByTestId(aId).parentElement!.getAttribute('data-tooltip-id');
    for (const sId of ['library-workspace-menu-w1', 'library-workspace-add-w1']) {
        expect(tooltip(sId)).not.toBeNull();
        await click(sId);
        expect(tooltip(sId)).toBeNull();
        expect(tooltip(sId.replace('w1', 'w2'))).not.toBeNull();
        await click(sId.includes('menu') ? 'library-menu-rename-workspace' : 'library-menu-add-document');
        await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
        expect(tooltip(sId)).not.toBeNull();
    }
});

describe('folders', () => {
    const FOLDERS = [WORKSPACES[0], WORKSPACES[1], { id: 'f1', name: 'Checks', parent: 'w1' }, { id: 'f2', name: 'Old', parent: 'f1' }, WORKSPACES[2]];
    const INSIDE = [doc('d2', 'daily.sql', 'w1'), doc('d5', 'pump.sql', 'f1'), doc('d6', 'valve.sql', 'f2')];
    const rows = () => [...document.querySelectorAll('[data-testid^="library-workspace-"][data-depth], [data-testid^="library-item-"]')].map((aRow) => `${aRow.getAttribute('data-depth')} ${aRow.getAttribute('data-testid')!.replace(/^library-(workspace|item)-/, '')}`);
    /** Folders come to be seen as what they are in is opened. */
    const open = async (...aIds: string[]) => {
        for (const sId of aIds) await click(`library-workspace-${sId}`);
    };

    it('are before the documents of what they are in, folded until opened, and counted with what is in them', async () => {
        list(INSIDE, FOLDERS);
        await show([], false);
        expect(rows()).toEqual(['0 default', '0 w1', '0 w2']);
        expect(screen.getByTestId('library-workspace-w1')).toHaveTextContent('3 documents');
        await open('w1');
        expect(rows()).toEqual(['0 default', '0 w1', '1 f1', '1 d2', '0 w2']);
        await open('f1', 'f2');
        expect(rows()).toEqual(['0 default', '0 w1', '1 f1', '2 f2', '3 d6', '2 d5', '1 d2', '0 w2']);
    });

    it('are searched with what they are in in sight, and one found by its name has all that is in it', async () => {
        list(INSIDE, FOLDERS);
        await show([], false);
        await type('library-search', 'valve');
        expect(rows()).toEqual(['0 w1', '1 f1', '2 f2', '3 d6']);
        await type('library-search', 'checks');
        expect(rows()).toEqual(['0 w1', '1 f1', '2 f2', '3 d6', '2 d5']);
    });

    it('are made in what was asked, of a name no other there has, and shown', async () => {
        list(INSIDE, FOLDERS);
        mock(createWorkspace).mockResolvedValue({ ok: true, data: { id: 'f9', name: 'Old', parent: 'w1' } });
        await show([], false);
        await click('library-workspace-add-w1');
        await click('library-menu-add-folder');
        await type('library-workspace-name', 'Checks');
        await click('library-workspace-confirm');
        expect(screen.getByText('There is a folder with this name.')).toBeInTheDocument();
        // the name of one elsewhere
        await type('library-workspace-name', 'Old');
        await click('library-workspace-confirm');
        expect(createWorkspace).toHaveBeenCalledWith('Old', 'w1');
        expect(rows()).toEqual(['0 default', '0 w1', '1 f1', '1 f9', '1 d2', '0 w2']);
    });

    it('go five deep and no further', async () => {
        list([], [{ id: 'default' }, ...[1, 2, 3, 4, 5].map((aStep) => ({ id: `s${aStep}`, name: `s${aStep}`, parent: aStep === 1 ? 'default' : `s${aStep - 1}` }))]);
        await show([], false);
        await open('default', 's1', 's2', 's3', 's4');
        await click('library-workspace-add-s4');
        expect(screen.getByTestId('library-menu-add-folder')).toBeEnabled();
        await click('library-workspace-add-s5');
        expect(screen.getByTestId('library-menu-add-folder')).toBeDisabled();
        expect(screen.getByTestId('library-menu-add-document')).toBeEnabled();
    });

    it('take a document moved to them, and go though their workspace is the only one, with the folders in them told', async () => {
        const sOnly = [{ id: 'default' }, { id: 'f1', name: 'Checks', parent: 'default' }, { id: 'f2', name: 'Old', parent: 'f1' }];
        list([DOCS[0]], sOnly);
        mock(moveToWorkspace).mockResolvedValue({ ok: true, data: undefined });
        mock(getWorkspaceContents).mockResolvedValue({ ok: true, data: { docs: [], versions: 0, folders: 1 } });
        mock(deleteWorkspace).mockResolvedValue({ ok: true, data: undefined });
        await show([], false);
        await open('default');
        await menu('library-item-d1');
        await click('library-menu-move');
        expect(within(screen.getByTestId('library-move-f2')).getByTitle('Default workspace / Checks / Old')).toBeInTheDocument();
        await click('library-move-f2');
        await click('library-move-confirm');
        expect(moveToWorkspace).toHaveBeenCalledWith(['d1'], 'f2');
        await click('library-workspace-menu-f1');
        await click('library-menu-delete-workspace');
        expect(screen.getByTestId('library-workspace-delete-modal')).toHaveTextContent('There are no documents in this folder. The 1 folder in it will be deleted too.');
        await click('library-workspace-delete-confirm');
        expect(deleteWorkspace).toHaveBeenCalledWith('f1', []);
    });
});

describe('a drag', () => {
    const TYPE = 'application/x-neo-workspace';
    const FOLDERS = [WORKSPACES[0], WORKSPACES[1], { id: 'f1', name: 'Checks', parent: 'w1' }, { id: 'f2', name: 'Old', parent: 'f1' }, WORKSPACES[2], { id: 'f3', name: 'Checks', parent: 'w2' }];
    const FILES = [doc('d1', 'press.sql', 'default'), doc('d3', 'press.sql', 'w1'), doc('d5', 'pump.sql', 'f1')];
    const place = (aId: string) => screen.getByTestId(`library-workspace-${aId}`);
    const item = (aId: string) => screen.getByTestId(`library-item-${aId}`);
    const transfer = (types = [TYPE]) => ({ types, setData: jest.fn(), effectAllowed: '', dropEffect: '' });
    const start = (aRow: HTMLElement) => act(async () => void fireEvent.dragStart(aRow, { dataTransfer: transfer() }));
    /** Whether it may be let go there. */
    const over = async (aRow: HTMLElement, aData = transfer()) => {
        let sIsTaken = false;
        await act(async () => void (sIsTaken = !fireEvent.dragOver(aRow, { dataTransfer: aData })));
        return sIsTaken;
    };
    const drop = (aRow: HTMLElement) => act(async () => void fireEvent.drop(aRow, { dataTransfer: transfer() }));
    const drag = async (aRow: HTMLElement, aTo: HTMLElement) => {
        await start(aRow);
        const sIsTaken = await over(aTo);
        if (sIsTaken) await drop(aTo);
        await act(async () => void fireEvent.dragEnd(aRow));
        return sIsTaken;
    };
    const error = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    const said = () => render(<>{error.mock.calls.at(-1)![0]}</>).container.textContent;
    beforeEach(async () => {
        list(FILES, FOLDERS);
        mock(moveToWorkspace).mockResolvedValue({ ok: true, data: undefined });
        await show([], false);
        for (const sId of ['default', 'w1', 'f1', 'w2']) await click(`library-workspace-${sId}`);
    });

    it('moves a document, or a folder, to the workspace or folder it is let go on, or on a document in it', async () => {
        await drag(item('d1'), place('f2'));
        expect(moveToWorkspace).toHaveBeenLastCalledWith(['d1'], 'f2');
        await drag(item('d1'), item('d5'));
        expect(moveToWorkspace).toHaveBeenLastCalledWith(['d1'], 'f1');
        await drag(place('f2'), place('w2'));
        expect(moveToWorkspace).toHaveBeenLastCalledWith(['f2'], 'w2');
        expect(error).not.toHaveBeenCalled();
    });

    it('does nothing where it is already, and a workspace is not dragged', async () => {
        expect(await drag(item('d5'), place('f1'))).toBe(false);
        expect(await drag(place('f2'), item('d5'))).toBe(false);
        expect(listWorkspaceDocs).toHaveBeenCalledTimes(1);
        expect(place('w1').closest('[draggable]')).toBeNull();
    });

    it('says why something cannot go there, and does not move it', async () => {
        await drag(item('d1'), place('w1'));
        expect(said()).toBe('The document was not moved. There is a document with this name there.');
        await drag(place('f1'), place('w2'));
        expect(said()).toBe('The folder was not moved. There is a folder with this name there.');
        await drag(place('f1'), place('f2'));
        expect(said()).toBe('The folder was not moved. A folder cannot go in itself or in a folder of its own.');
        await drag(place('f1'), place('f1'));
        expect(error).toHaveBeenCalledTimes(4);
        // gone in another window since
        list(FILES, FOLDERS.slice(0, 5));
        await drag(item('d1'), place('f3'));
        expect(said()).toMatch(/^The document was not moved\. The place you chose has been deleted/);
        expect(moveToWorkspace).not.toHaveBeenCalled();
    });

    it('counts the folders in a folder to the five levels', async () => {
        const sDeep = [1, 2, 3, 4].map((aStep) => ({ id: `s${aStep}`, name: `s${aStep}`, parent: aStep === 1 ? 'w2' : `s${aStep - 1}` }));
        list(FILES, [...FOLDERS, ...sDeep]);
        await click('library-refresh');
        for (const sId of ['s1', 's2', 's3']) await click(`library-workspace-${sId}`);
        await drag(place('f1'), place('s4'));
        expect(said()).toMatch(/Folders go 5 levels deep/);
        expect(moveToWorkspace).not.toHaveBeenCalled();
        await drag(place('f1'), place('s3'));
        expect(moveToWorkspace).toHaveBeenCalledWith(['f1'], 's3');
    });

    it('is told by the list when the answer to the move is lost', async () => {
        mock(moveToWorkspace).mockImplementation(async () => {
            list([{ ...FILES[0], workspace: 'f2' }, ...FILES.slice(1)], FOLDERS);
            return { ok: false, cause: 'failed', code: 'no-response', reason: '' };
        });
        await drag(item('d1'), place('f2'));
        expect(error).not.toHaveBeenCalled();
    });

    it('waits for the move before it', async () => {
        let answerFirst!: (aAnswer: object) => void;
        mock(moveToWorkspace).mockImplementationOnce(() => new Promise((aResolve) => (answerFirst = aResolve)));
        await drag(item('d1'), place('f2'));
        await drag(item('d3'), place('f2'));
        expect(moveToWorkspace).toHaveBeenCalledTimes(1);
        // the first took the name there
        list([{ ...FILES[0], workspace: 'f2' }, ...FILES.slice(1)], FOLDERS);
        await act(async () => answerFirst({ ok: true, data: undefined }));
        expect(moveToWorkspace).toHaveBeenCalledTimes(1);
        expect(said()).toMatch(/There is a document with this name there/);
    });

    it('opens a folded folder stayed over, and leaves files and other drags alone', async () => {
        jest.useFakeTimers();
        await start(item('d1'));
        await over(place('w1'));
        await over(place('f3'));
        expect(place('f3')).toHaveAttribute('aria-expanded', 'false');
        await act(async () => void jest.advanceTimersByTime(700));
        expect(place('f3')).toHaveAttribute('aria-expanded', 'true');
        jest.useRealTimers();
        expect(await over(place('f3'), transfer(['Files']))).toBe(false);
    });
});

describe('several picked together', () => {
    const FOLDERS = [WORKSPACES[0], WORKSPACES[1], { id: 'f1', name: 'Checks', parent: 'w1' }, { id: 'f2', name: 'Old', parent: 'f1' }, WORKSPACES[2]];
    const FILES = [doc('d1', 'press.sql', 'default'), doc('d2', 'daily.sql', 'w1'), doc('d3', 'press.sql', 'w1'), doc('d5', 'pump.sql', 'f1')];
    const item = (aId: string) => screen.getByTestId(`library-item-${aId}`);
    const place = (aId: string) => screen.getByTestId(`library-workspace-${aId}`);
    const press = (aRow: HTMLElement, aKeys: object = { ctrlKey: true }) => act(async () => void fireEvent.click(aRow, aKeys));
    const key = (aNode: Element | Document, aKeys: object) => act(async () => void fireEvent.keyDown(aNode, aKeys));
    const picked = () => [...document.querySelectorAll('.marked [data-side-row]')].map((aRow) => aRow.getAttribute('data-testid')!.replace(/^library-(item|workspace|folder)-/, ''));
    const setDragImage = jest.fn();
    const data = () => ({ dataTransfer: { types: ['application/x-neo-workspace'], setData: jest.fn(), setDragImage, effectAllowed: '', dropEffect: '' } });
    const drag = async (aRow: HTMLElement, aTo: HTMLElement) => {
        await act(async () => void fireEvent.dragStart(aRow, data()));
        await act(async () => void fireEvent.dragOver(aTo, data()));
        await act(async () => void fireEvent.drop(aTo, data()));
        await act(async () => void fireEvent.dragEnd(aRow));
    };
    const text = (aToast: jest.SpyInstance) => render(<>{aToast.mock.calls.at(-1)![0]}</>).container.textContent;
    let success: jest.SpyInstance, warning: jest.SpyInstance, error: jest.SpyInstance;
    beforeEach(async () => {
        [success, warning, error] = (['success', 'warning', 'error'] as const).map((aKind) => jest.spyOn(Toast, aKind).mockImplementation(() => ''));
        list(FILES, FOLDERS);
        mock(moveToWorkspace).mockResolvedValue({ ok: true, data: undefined });
        await show([], false);
        for (const sId of ['default', 'w1', 'f1']) await click(`library-workspace-${sId}`);
    });

    it('are added and taken away one by one, or all up to one, and no workspace is', async () => {
        await press(item('d1'));
        await press(place('f2'));
        await press(place('w1'));
        expect(picked()).toEqual(['d1', 'f2']);
        await press(item('d1'));
        // on screen: d1, f1, f2, d5, d2, d3
        await press(item('d2'), { shiftKey: true });
        expect(picked()).toEqual(['d1', 'f1', 'f2', 'd5', 'd2']);
        await press(place('f1'), { shiftKey: true });
        expect(picked()).toEqual(['d1', 'f1']);
        await press(item('d3'));
        expect(screen.getByRole('status')).toHaveTextContent('3 selected');
        expect(place('f1')).toHaveAttribute('aria-expanded', 'true');
    });

    it('are let go by a plain click on a document, by Escape, and by their button', async () => {
        await press(item('d1'));
        await press(place('f2'), {});
        expect(picked()).toEqual(['d1']);
        await press(item('d2'), {});
        expect(picked()).toEqual([]);
        await press(item('d3'), { shiftKey: true });
        expect(picked()).toEqual(['d2', 'd3']);
        await key(screen.getByTestId('library-search'), { key: 'Escape' });
        expect(picked()).toHaveLength(2);
        await key(document.body, { key: 'Escape' });
        expect(picked()).toEqual([]);
        await press(item('d1'));
        await click('library-picked-clear');
        expect(screen.queryByTestId('library-picked')).toBeNull();
    });

    it('are picked from the keyboard', async () => {
        await key(item('d2'), { key: 'Enter', ctrlKey: true });
        await key(item('d3'), { key: 'Enter', ctrlKey: true, shiftKey: true });
        expect(picked()).toEqual(['d2', 'd3']);
        await key(item('d3'), { key: 'Enter', ctrlKey: true });
        expect(picked()).toEqual(['d2']);
    });

    it('are no longer picked once out of sight, or gone', async () => {
        await press(item('d5'));
        await press(item('d1'));
        await click('library-workspace-f1');
        expect(picked()).toEqual(['d1']);
        await click('library-workspace-f1');
        expect(picked()).toEqual(['d1']);
        await press(item('d2'));
        await type('library-search', 'press');
        await type('library-search', '');
        expect(picked()).toEqual(['d1']);
        list(FILES.slice(1), FOLDERS);
        await click('library-refresh');
        expect(screen.queryByTestId('library-picked')).toBeNull();
    });

    it('go together in one statement, a folder with what is in it once', async () => {
        await press(place('f1'));
        await press(item('d5'));
        await press(item('d2'));
        await drag(item('d2'), place('w2'));
        expect(setDragImage).toHaveBeenCalledTimes(1);
        expect(mock(moveToWorkspace).mock.calls).toEqual([[['f1', 'd2'], 'w2']]);
        expect(listWorkspaceDocs).toHaveBeenCalledTimes(3);
        expect(text(success)).toBe('Moved 3 items to Weekly.');
        expect(picked()).toEqual([]);
    });

    it('leave alone one dragged that is not of them', async () => {
        await press(item('d1'));
        await press(item('d2'));
        await drag(item('d3'), place('w2'));
        expect(mock(moveToWorkspace).mock.calls).toEqual([[['d3'], 'w2']]);
        expect(setDragImage).not.toHaveBeenCalled();
        expect(picked()).toEqual([]);
    });

    it('go but for those that cannot, which stay picked and are told', async () => {
        await press(item('d1'));
        await press(item('d2'));
        await press(item('d3'));
        // two of one name: the first takes it
        await drag(item('d1'), place('w2'));
        expect(mock(moveToWorkspace).mock.calls).toEqual([[['d1', 'd2'], 'w2']]);
        expect(text(warning)).toBe('Moved 2 of 3 items.\npress.sql: There is a document with this name there.');
        expect(picked()).toEqual(['d3']);
        await press(place('f1'));
        await press(item('d3'));
        await press(place('f2'));
        await drag(place('f1'), place('f2'));
        expect(text(error)).toMatch(/^2 items were not moved\.\nChecks: A folder cannot go in itself/);
    });

    it('are told by the list when the answer is lost', async () => {
        await press(item('d1'));
        await press(item('d2'));
        mock(moveToWorkspace).mockImplementation(async () => {
            list(
                FILES.map((aDoc) => (aDoc.id === 'd1' ? { ...aDoc, workspace: 'w2' } : aDoc)),
                FOLDERS,
            );
            return { ok: false, cause: 'failed', code: 'no-response', reason: '' };
        });
        await drag(item('d1'), place('w2'));
        expect(text(warning)).toMatch(/^Moved 1 of 2 items\.\ndaily\.sql: /);
    });

    it('have one menu, of nothing that is for one alone', async () => {
        await press(item('d2'));
        await press(place('f2'));
        await menu('library-item-d2');
        expect(screen.getByTestId('library-menu-move-many')).toHaveTextContent('Move 2 items to another place');
        expect(screen.queryByTestId('library-menu-delete')).toBeNull();
        await click('library-workspace-menu-f2');
        expect(screen.queryByTestId('library-menu-delete-workspace')).toBeNull();
        await click('library-menu-move-many');
        expect(screen.queryByTestId('library-move-f2')).toBeNull();
        expect(screen.queryByText('It is here now')).toBeNull();
        expect(screen.getByTestId('library-move-confirm')).toBeDisabled();
        await click('library-move-w1');
        await click('library-move-confirm');
        expect(mock(moveToWorkspace).mock.calls).toEqual([[['f2'], 'w1']]);
        // another one's menu is its own
        await press(item('d1'));
        await press(item('d2'));
        await menu('library-item-d3');
        expect(screen.getByTestId('library-menu-delete')).toBeInTheDocument();
        expect(picked()).toEqual([]);
    });

    it('say before the move which of them cannot go', async () => {
        await press(item('d1'));
        await press(item('d2'));
        await click('library-picked-move');
        await click('library-move-w1');
        expect(screen.getByRole('alert')).toHaveTextContent('1 item cannot go there.press.sql: There is a document with this name there.');
        expect(screen.getByTestId('library-move-confirm')).toBeDisabled();
        await click('library-move-f1');
        expect(screen.getByTestId('library-move-confirm')).toBeEnabled();
    });

    it('are picked in the views away from the tree too, and not dragged where there is nowhere to', async () => {
        await click('library-view');
        await click('library-view-recent');
        await press(item('d1'));
        await press(item('d3'), { shiftKey: true });
        expect(picked()).toEqual(['d1', 'd2', 'd3']);
        expect(item('d1').closest('[draggable]')).toBeNull();
        await click('library-view');
        await click('library-view-icon');
        await press(screen.getByTestId('library-folder-f1'));
        expect(picked()).toContain('f1');
    });
});

it('moves a folder from its menu, which does not offer it itself or what is in it', async () => {
    list([], [WORKSPACES[0], { id: 'f1', name: 'Checks', parent: 'default' }, { id: 'f2', name: 'Old', parent: 'f1' }, WORKSPACES[1]]);
    mock(moveToWorkspace).mockResolvedValue({ ok: true, data: undefined });
    await show([], false);
    await click('library-workspace-menu-default');
    expect(screen.queryByTestId('library-menu-move-workspace')).toBeNull();
    await click('library-workspace-default');
    await click('library-workspace-menu-f1');
    await click('library-menu-move-workspace');
    expect(screen.queryByTestId('library-move-f1')).toBeNull();
    expect(screen.queryByTestId('library-move-f2')).toBeNull();
    expect(screen.getByTestId('library-move-confirm')).toBeDisabled();
    await click('library-move-w1');
    await click('library-move-confirm');
    expect(moveToWorkspace).toHaveBeenCalledWith(['f1'], 'w1');
    expect(screen.queryByTestId('library-move-modal')).toBeNull();
});

describe('the ways to list', () => {
    const NOW = new Date(2026, 11, 30, 15, 0).getTime();
    const at = (aDaysAgo: number) => new Date(2026, 11, 30 - aDaysAgo, 9, 5).getTime();
    const FOLDERS = [WORKSPACES[0], WORKSPACES[1], { id: 'f1', name: 'Checks', parent: 'w1' }, { id: 'f2', name: 'Old', parent: 'f1' }];
    const FILES = [
        { ...doc('a', 'today.sql', 'default'), updated: at(0) },
        { ...doc('b', 'eve.tql', 'w1'), kind: 'tql', updated: at(1) },
        { ...doc('c', 'week.sql', 'f1'), updated: at(7) },
        { ...doc('d', 'old.sql', 'f2'), updated: at(8) },
    ];
    const items = () => [...document.querySelectorAll('[data-testid^="library-item-"]')].map((aRow) => aRow.getAttribute('data-testid')!.slice(13));
    const view = async (aView: string) => {
        await click('library-view');
        await click(`library-view-${aView}`);
    };
    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'setInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'nextTick'] });
        list(FILES, FOLDERS);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('is a tree until another is picked, which is kept; one not known is the tree', async () => {
        localStorage.setItem('neo.library.view', '"shelves"');
        await show([], false);
        expect(screen.getByTestId('library-view')).toHaveAccessibleName('View: Tree');
        await click('library-view');
        expect(screen.getByTestId('library-view-tree')).toHaveAttribute('aria-checked', 'true');
        await click('library-view-recent');
        expect(screen.queryByTestId('library-view-menu')).toBeNull();
        expect(screen.getByTestId('library-view')).toHaveAccessibleName('View: Most recent');
        expect(localStorage.getItem('neo.library.view')).toBe('"recent"');
    });

    it('is by day, with what each is right in', async () => {
        await show([], false);
        await view('recent');
        const sParts = screen.getAllByRole('region').map((aPart) => aPart.textContent);
        expect(sParts).toEqual(['Todaytoday.sql09:05 · Default workspace', 'Yesterdayeve.tql09:05 · Line A', expect.stringMatching(/^Last 7 daysweek\.sql.* · Checks$/), expect.stringMatching(/^Earlierold\.sql.* · Old$/)]);
        expect(screen.getByTitle('Line A / Checks / Old')).toBeInTheDocument();
        await type('library-search', 'eve');
        expect(items()).toEqual(['b']);
        await type('library-search', 'zzz');
        expect(screen.getByText('No matching documents')).toBeInTheDocument();
    });

    it('is by kind, the ones there are, folded until opened or a document in them is', async () => {
        await show([], false);
        await view('kind');
        expect(screen.getAllByRole('group').map((aGroup) => aGroup.getAttribute('aria-label'))).toEqual(['SQL', 'TQL']);
        expect(items()).toEqual([]);
        await click('library-kind-sql');
        expect(items()).toEqual(['a', 'c', 'd']);
        await click('library-item-c');
        await view('icon');
        // gone into the folder of the one picked
        expect(screen.getByTestId('library-up')).toHaveTextContent('Line A / Checks');
    });

    it('is one workspace at a time, searched alone, with its buttons beside it', async () => {
        await show([], false);
        await view('one');
        expect(items()).toEqual(['a']);
        await click('library-one');
        await click('library-one-w1');
        expect(items()).toEqual(['b']);
        expect(screen.getByTestId('library-one')).toHaveTextContent(/^Line A$/);
        expect(screen.getByTestId('library-item-b')).toHaveTextContent('eve.tqlYesterday');
        await click('library-workspace-f1');
        expect(items()).toEqual(['c', 'b']);
        await type('library-search', 'today');
        expect(items()).toEqual([]);
        await type('library-search', '');
        // the one shown is gone
        list([FILES[0]], [WORKSPACES[0]]);
        await click('library-refresh');
        expect(items()).toEqual(['a']);
        mock(createWorkspace).mockResolvedValue({ ok: true, data: { id: 'w9', name: 'Line B' } });
        await click('library-add');
        await type('library-workspace-name', 'Line B');
        await click('library-workspace-confirm');
        expect(screen.getByTestId('library-one')).toHaveTextContent('Line B');
    });

    it('is icons, a folder gone into and out of, and no folders while searching', async () => {
        await show([], false);
        await view('icon');
        await click('library-workspace-w1');
        expect(items()).toEqual(['b']);
        await click('library-folder-f1');
        expect(items()).toEqual(['c']);
        await click('library-folder-f2');
        expect(items()).toEqual(['d']);
        expect(screen.getByTestId('library-up')).toHaveTextContent('Line A / … / Old');
        await type('library-search', 'sql');
        expect(items()).toEqual(['a', 'c', 'd']);
        expect(screen.queryByTestId('library-folder-f1')).toBeNull();
        await type('library-search', '');
        await click('library-up');
        expect(items()).toEqual(['c']);
        // deleted elsewhere: back at the workspaces
        list(FILES.slice(0, 2), FOLDERS.slice(0, 2));
        await click('library-refresh');
        expect(screen.queryByTestId('library-up')).toBeNull();
        expect(items()).toEqual(['b']);
    });
});
