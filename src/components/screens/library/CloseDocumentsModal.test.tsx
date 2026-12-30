import { act, fireEvent, render, screen } from '@testing-library/react';
import { listWorkspaceDocs, saveWorkspaceDoc } from '@/api/repository/workspaceDocs';
import { Toast } from '@/design-system/components';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { isCurUserEqualAdmin } from '@/utils';
import { addSources, getStudio, newStudio } from '../studio/studioStore';
import { DocumentTabDialogs } from './DocumentTabDialogs';
import { useCloseTabs } from './useCloseTabs';

jest.mock('@/api/repository/workspaceDocs', () => ({
    ...jest.requireActual('@/api/repository/workspaceDocs'),
    createWorkspaceDoc: jest.fn(),
    listWorkspaceDocs: jest.fn(),
    saveWorkspaceDoc: jest.fn(),
}));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));

const mockSave = saveWorkspaceDoc as jest.Mock;
const mockList = listWorkspaceDocs as jest.Mock;
const HOME = { id: 'home', type: 'home', name: 'Home', code: undefined, savedCode: false, path: '' };
const tab = (id: string, aRest = {}) => ({ id, type: 'sql', name: 'SQL', code: 'SELECT 1;', savedCode: false, path: '', ...aRest });
/** A document's tab at v2, edited. */
const edited = (id: string, name: string) => tab(id, { name, savedCode: 'old', templateKey: `workspace:${id}@2` });
const NO_ANSWER = { ok: false, cause: 'failed', code: 'no-response', reason: '' };
const saves = async (aDoc: object & { version: number }, content: string) => ({ ok: true, data: { ...aDoc, version: aDoc.version + 1, content, changes: [] } });

let request: ReturnType<typeof useCloseTabs>['request'];
const Ask = () => {
    request = useCloseTabs().request;
    return null;
};
let sTabs: string[] = [];
let sSelected = '';
let sTold: Record<'success' | 'error', jest.SpyInstance>;
const open = (...aTabs: object[]) =>
    render(
        <TabsTestRoot initialBoards={[HOME, ...aTabs] as any} initialSelectedTab="home">
            <Ask />
            <TabsStateObserver
                onChange={({ boards, selectedTabId }) => {
                    sTabs = boards.map(({ id }: { id: string }) => id);
                    sSelected = selectedTabId;
                }}
            />
            <DocumentTabDialogs />
        </TabsTestRoot>,
    );
const close = (tabId: string, others?: boolean) => act(async () => void request({ tabId, others }));
const press = (aId: string) => act(async () => void fireEvent.click(screen.getByTestId(aId)));
const modal = () => screen.queryByTestId('document-close-modal');
const button = (aName: string) => screen.getByTestId(`document-close-${aName}`);

beforeEach(() => {
    jest.resetAllMocks();
    (isCurUserEqualAdmin as jest.Mock).mockReturnValue(true);
    mockList.mockResolvedValue({ ok: true, data: { docs: [], workspaces: [{ id: 'default' }] } });
    mockSave.mockImplementation(saves);
    sTold = { success: jest.spyOn(Toast, 'success').mockReturnValue(undefined), error: jest.spyOn(Toast, 'error').mockReturnValue(undefined) };
});

it('closes at once what holds no document, or one that is saved', async () => {
    open(tab('new'), tab('file', { path: '/a/' }), tab('d1', { savedCode: 'SELECT 1;', templateKey: 'workspace:d1@2' }));
    for (const id of ['new', 'file', 'd1']) await close(id);
    expect(modal()).toBeNull();
    expect(sTabs).toEqual(['home']);
});

it('says that an analysis is kept when its tab is closed, and opens it again', async () => {
    const sTell = jest.spyOn(Toast, 'info').mockReturnValue(undefined);
    newStudio();
    const studio = tab('st', { type: 'studio', name: 'Analysis studio' });
    const { unmount } = open(studio);
    await close('st');
    expect(sTell).not.toHaveBeenCalled();
    unmount();

    addSources([{ stage: 'SYS.PLC', path: 'motor.csv' }]);
    open(studio, tab('new'));
    await close('new');
    expect(sTell).not.toHaveBeenCalled();
    await close('home', true);
    expect(modal()).toBeNull();
    expect(sTabs).toEqual(['home']);
    expect(sTell).toHaveBeenCalledWith('The analysis is not saved, but it is kept until you log out.', expect.anything());
    expect(getStudio().setup.sources).toHaveLength(1);
    await act(async () => sTell.mock.calls[0][1]!.action!.onClick());
    expect(sTabs).toHaveLength(2);
    newStudio();
});

it('asks about an edited document, and does as it is told', async () => {
    open(edited('d1', 'daily.sql'), edited('d2', 'trend.sql'));
    await close('d1');
    expect(modal()).toHaveTextContent('If you close without saving, the changes in daily.sql will be lost.');
    expect(button('save')).toHaveFocus();
    await press('document-close-cancel');
    expect(modal()).toBeNull();
    expect(sTabs).toEqual(['home', 'd1', 'd2']);

    await close('d1');
    await press('document-close-discard');
    expect(sTabs).toEqual(['home', 'd2']);
    expect(mockSave).not.toHaveBeenCalled();

    await close('d2');
    await press('document-close-save');
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ id: 'd2', version: 2 }), 'SELECT 1;');
    expect(sTabs).toEqual(['home']);
    expect(sTold.success.mock.calls.map(([aText]) => aText)).toEqual(['Saved v3.']);
});

it('stays while it saves', async () => {
    let answer: (aResult: object) => void = () => undefined;
    mockSave.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    open(edited('d1', 'daily.sql'));
    await close('d1');
    await press('document-close-save');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(modal()).toBeInTheDocument();
    expect(button('cancel')).toBeDisabled();
    expect(button('discard')).toBeDisabled();
    await act(async () => answer({ ...NO_ANSWER }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save the document.The server did not answer. The tab was not closed.');
    expect(button('save')).toHaveTextContent('Try again');
    expect(button('save')).toHaveFocus();
    expect(sTabs).toEqual(['home', 'd1']);
    expect(sTold.error).not.toHaveBeenCalled();
});

it('closes the others only once all of them are saved, and tells it once', async () => {
    open(edited('d1', 'daily.sql'), tab('keep'), edited('d2', 'trend.sql'), tab('new'), edited('d3', 'rollup.sql'));
    await close('keep', true);
    expect(modal()).toHaveTextContent('the changes in 3 documents will be lost.');
    mockSave.mockImplementation((aDoc, content) => (aDoc.id === 'd2' ? Promise.resolve(NO_ANSWER) : saves(aDoc, content)));
    await press('document-close-save');
    expect(sTabs).toEqual(['home', 'd1', 'keep', 'd2', 'new', 'd3']);
    expect(modal()).toHaveTextContent('the changes in trend.sql will be lost.');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save 1 of 3 documents.The server did not answer. No tab was closed.');
    expect(sTold.success).not.toHaveBeenCalled();

    mockSave.mockImplementation(saves);
    await press('document-close-save');
    expect(mockSave.mock.calls.map(([aDoc]) => aDoc.id)).toEqual(['d1', 'd2', 'd3', 'd2']);
    expect(sTabs).toEqual(['home', 'keep']);
    expect(sTold.success.mock.calls.map(([aText]) => aText)).toEqual(['Saved 3 documents.']);
});

it('says why of each, when more than one could not be saved', async () => {
    mockSave.mockResolvedValueOnce(NO_ANSWER).mockResolvedValueOnce({ ok: false, cause: 'failed', reason: 'disk is full' });
    open(tab('keep'), edited('d1', 'daily.sql'), edited('d2', 'trend.sql'));
    await close('keep', true);
    await press('document-close-save');
    expect(screen.getAllByRole('listitem').map((aRow) => aRow.textContent)).toEqual(['daily.sqlThe server did not answer.', 'trend.sqldisk is full']);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save 2 documents.No tab was closed.');
});

describe('a document somebody saved meanwhile', () => {
    beforeEach(() => {
        mockList.mockResolvedValue({ ok: true, data: { docs: [{ id: 'd1', name: 'daily.sql', kind: 'sql', version: 5, updated: 5, workspace: 'default' }], workspaces: [{ id: 'default' }] } });
        mockSave.mockImplementation((aDoc, content) =>
            aDoc.id === 'd1' && aDoc.version < 5 ? Promise.resolve({ ok: false, cause: 'conflict', reason: '' }) : saves(aDoc, content),
        );
    });

    it('is asked about after the rest is saved, and then the closing goes on', async () => {
        open(tab('keep'), edited('d1', 'daily.sql'), edited('d2', 'trend.sql'));
        await close('keep', true);
        await press('document-close-save');
        expect(modal()).toBeNull();
        expect(sSelected).toBe('d1');
        expect(sTold.success).not.toHaveBeenCalled();
        await press('document-newer-save');
        expect(screen.queryByTestId('document-newer-modal')).toBeNull();
        expect(sTabs).toEqual(['home', 'keep']);
    });

    it('leaves every tab, when that is cancelled', async () => {
        open(tab('keep'), edited('d1', 'daily.sql'), edited('d2', 'trend.sql'));
        await close('keep', true);
        await press('document-close-save');
        await act(async () => void fireEvent.click(screen.getByText('Cancel')));
        expect(screen.queryByTestId('document-newer-modal')).toBeNull();
        expect(modal()).toBeNull();
        expect(sTabs).toEqual(['home', 'keep', 'd1', 'd2']);
    });
});
