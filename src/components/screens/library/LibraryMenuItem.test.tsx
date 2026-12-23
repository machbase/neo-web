import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import type { StudioSource } from '@/api/repository/studio';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gLibrary, gLibraryDocId, gLibraryTabDialog } from '@/recoil/library';
import { isCurUserEqualAdmin } from '@/utils';
import { addSources, getStudio, newStudio, settleStudio } from '../studio/studioStore';
import { LibraryMenuItem } from './LibraryMenuItem';

jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));

const DOC = { id: 'd1', name: 'daily.sql', kind: 'sql', version: 2, updated: 1 };
const READ = { docs: [DOC], loading: false, loadedAt: 1 };
const SOURCE = { database: 'MACHBASEDB', user: 'SYS', table: 'CURRENT_A', tag: 'motor_01' } as unknown as StudioSource;
const tab = (type: string, aRest = {}) => ({ id: 't1', type, name: type, code: '', savedCode: false, path: '', ...aRest });

const onDone = jest.fn();
let sDialog: unknown;
let sPicked = '';
let sView = '';
const Watch = () => {
    sDialog = useRecoilValue(gLibraryTabDialog);
    sPicked = useRecoilValue(gLibraryDocId);
    return null;
};
const open = (aTab: object, aLibrary: object = READ) =>
    render(
        <TabsTestRoot
            initialBoards={[tab('home', { id: 'home' }), aTab] as any}
            initialSelectedTab="home"
            initializeState={({ set }) => set(gLibrary, aLibrary as any)}
        >
            <Watch />
            <TabsStateObserver onChange={({ boards, selectedTabId }) => (sView = boards.find(({ id }) => id === selectedTabId)!.type)} />
            <LibraryMenuItem tabId="t1" onDone={onDone} />
        </TabsTestRoot>,
    );
const item = () => screen.queryByRole('button');
const press = () => act(async () => void fireEvent.click(screen.getByRole('button')));

beforeEach(() => {
    onDone.mockReset();
    sDialog = undefined;
    (isCurUserEqualAdmin as jest.Mock).mockReturnValue(true);
    newStudio();
});

it.each([
    ['a new tab', tab('sql')],
    ['a tab of a file', tab('tql', { name: 'a.tql', path: '/' })],
    ['a dashboard', tab('dsh')],
    ['a tab whose document is gone', tab('sql', { templateKey: 'workspace:d9@1' })],
])('offers to add %s, over the page in view', async (_aCase, aTab) => {
    open(aTab);
    expect(item()).toHaveTextContent('Add to My workspace');
    await press();
    expect(sDialog).toEqual({ kind: 'add', tabId: 't1' });
    expect(sView).toBe('home');
    expect(onDone.mock.calls).toEqual([[true]]);
});

it.each([
    ['at its version', { templateKey: 'workspace:d1@2' }, READ],
    ['edited since', { templateKey: 'workspace:d1@1', code: 'SELECT 9;' }, READ],
    ['while the list is not read', { templateKey: 'workspace:d9@1' }, { docs: [], loading: false }],
])('leads to the document of a tab %s', async (_aCase, aRest, aLibrary) => {
    open(tab('sql', aRest), aLibrary);
    expect(item()).toHaveTextContent('See in My workspace');
    await press();
    expect(sDialog).toBeUndefined();
    expect(sPicked).toBe(aRest.templateKey.slice('workspace:'.length, -2));
    expect(sView).toBe('library');
});

it.each(['home', 'history', 'new', 'image', 'unknown', 'term', 'appView', 'timer'])('has nothing for a tab of %s', (aType) => {
    open(tab(aType));
    expect(item()).toBeNull();
});

it('has nothing for an account that makes no documents', () => {
    (isCurUserEqualAdmin as jest.Mock).mockReturnValue(false);
    open(tab('sql'));
    expect(item()).toBeNull();
});

describe('of Analysis studio', () => {
    it('is locked until there is something to compare, then asks its name', async () => {
        open(tab('studio'));
        expect(item()).toBeDisabled();
        act(() => void addSources([SOURCE]));
        expect(item()).toBeEnabled();
        await press();
        expect(sDialog).toEqual({ kind: 'studio', tabId: 't1', name: undefined });
    });

    it('leads to its document, and saves a deleted one as a new one of that name', async () => {
        addSources([SOURCE]);
        settleStudio({ id: 'd1', name: 'lines.studio', version: 2 }, '');
        const { unmount } = open(tab('studio'));
        expect(item()).toHaveTextContent('See in My workspace');
        await press();
        expect(sPicked).toBe('d1');
        unmount();

        open(tab('studio'), { ...READ, docs: [] });
        expect(item()).toHaveTextContent('Add to My workspace');
        await press();
        expect(sDialog).toEqual({ kind: 'studio', tabId: 't1', name: 'lines.studio' });
        expect(getStudio().doc).toBeUndefined();
    });
});
