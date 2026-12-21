import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import i18n from '@/i18n';
import request from '@/api/core';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { resetFileOperationsForTests } from '@/api/repository/fileWriteQueue';
import { getUserName } from '@/utils';
import { Toast } from '@/design-system/components';
import NewBoard from '../index';
import { NEW_TAB_DIR, privateGroupsFileName, SHARED_GROUPS_FILE } from '../layout/newTabStorage';
import { gNewTabGroups } from './useNewTabGroups';

// Exercise the actual modal, hooks, file queue and repository. Only the HTTP boundary and
// unrelated widgets are replaced, so a mistaken cleanup POST would change the original file.
jest.mock('@/api/core', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), getUserName: jest.fn(() => 'SYS') }));
jest.mock('../layout/useNewTabLayout', () => ({ useNewTabLayout: () => ({ nodes: [] }) }));
jest.mock('../widgetAccess', () => ({ useStatzAccess: () => 'yes', isWidgetAvailable: () => true }));
jest.mock('../layout/LayoutBoard', () => ({
    LayoutBoard: ({ pRenderWidget }: any) => pRenderWidget({ type: 'group', groupId: 'original', size: 2 }),
}));
jest.mock('./GroupWidget', () => ({
    GroupWidget: ({ pGroup, pOnEdit }: any) => pGroup && <button onClick={() => pOnEdit(pGroup, new Set())}>{pGroup.name}</button>,
}));

const group = { id: 'original', name: 'Plant A', owner: 'SYS', updatedAt: 7, color: '#4d95f2', items: [{ kind: 'file', ref: '/Report.SQL', label: 'Report.SQL' }] };
const original = JSON.stringify({ version: 1, groups: [group] });
const other = JSON.stringify({ version: 1, groups: [{ ...group, id: 'other', name: 'Other' }] });
const privateUrl = `/api/files${NEW_TAB_DIR}/${privateGroupsFileName()}`;
const sharedUrl = `/api/files${NEW_TAB_DIR}/${SHARED_GROUPS_FILE}`;

const State = () => <output data-testid="groups">{JSON.stringify(useRecoilValue(gNewTabGroups))}</output>;

function renderGroups() {
    const board = createNewBoardTab('new-1');
    render(
        <TabsTestRoot initialBoards={[board]} initialSelectedTab={board.id}>
            <NewBoard ownerTabId={board.id} pExtentionList={[]} pGetInfo={jest.fn()} setIsOpenModal={jest.fn()} />
            <State />
        </TabsTestRoot>
    );
}

afterEach(() => {
    jest.mocked(getUserName).mockReturnValue('SYS');
    jest.restoreAllMocks();
    resetFileOperationsForTests();
});

test.each(['empty-500', 'missing-success', 'login-during-read', 'login-during-write', 'account-during-read', 'cleanup-failed', 'success'])(
    'moves a group only after the destination is confirmed (%s)', async scenario => {
        const files = new Map([[privateUrl, original], [sharedUrl, other]]);
        const writes: string[] = [];
        const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
        const warning = jest.spyOn(Toast, 'warning').mockImplementation(jest.fn());
        let editing = false;
        (request as unknown as jest.Mock).mockImplementation(async ({ method, url, data }) => {
            if (method === 'GET') {
                if (url === `/api/files${NEW_TAB_DIR}/`) return { success: true, data: { isDir: true, children: [] } };
                if (editing && scenario === 'login-during-read' && url === sharedUrl) invalidateRequestSession();
                if (editing && scenario === 'account-during-read' && url === sharedUrl) jest.mocked(getUserName).mockReturnValue('OTHER');
                return JSON.parse(files.get(url)!);
            }
            if (method !== 'POST') throw new Error(`Unexpected ${method} ${url}`);
            writes.push(url);
            if (url === sharedUrl) {
                if (scenario === 'empty-500') return { status: 500, headers: {}, config: {}, data: { success: false, reason: '' } };
                if (scenario === 'missing-success') return { status: 200, headers: {}, data: {} };
                if (scenario === 'login-during-write') invalidateRequestSession();
            }
            if (url === privateUrl && scenario === 'cleanup-failed') return { status: 500, headers: {}, config: {}, data: { success: false, reason: '' } };
            files.set(url, data);
            return { success: true, reason: 'success' };
        });
        renderGroups();
        const edit = await screen.findByRole('button', { name: 'Plant A' });
        const before = screen.getByTestId('groups').textContent;
        editing = true;
        fireEvent.click(edit);
        fireEvent.change(screen.getByTestId('name'), { target: { value: 'Renamed' } });
        fireEvent.click(screen.getByTestId('visibility-shared'));
        await act(async () => { fireEvent.click(screen.getByTestId('new-board-group-save')); });

        if (scenario === 'success' || scenario === 'cleanup-failed') {
            expect(writes).toEqual([sharedUrl, privateUrl]);
            if (scenario === 'cleanup-failed') {
                expect(files.get(privateUrl)).toBe(original);
                expect(warning).toHaveBeenCalledTimes(1);
            } else {
                expect(JSON.parse(files.get(privateUrl)!).groups).toEqual([]);
                expect(warning).not.toHaveBeenCalled();
            }
            expect(JSON.parse(files.get(sharedUrl)!).groups).toEqual([JSON.parse(other).groups[0], expect.objectContaining({ ...group, name: 'Renamed', updatedAt: expect.any(Number) })]);
            expect(screen.queryByTestId('new-board-group-modal')).toBeNull();
            expect(screen.getByRole('button', { name: 'Renamed' })).toBeInTheDocument();
            return;
        }
        expect(writes).toEqual(scenario === 'login-during-read' || scenario === 'account-during-read' ? [] : [sharedUrl]);
        expect(files.get(privateUrl)).toBe(original);
        if (scenario !== 'login-during-write') expect(files.get(sharedUrl)).toBe(other);
        expect(screen.getByTestId('groups').textContent).toBe(before);
        expect(screen.getByTestId('name')).toHaveValue('Renamed');
        expect(screen.getByTestId('visibility-shared')).toBeChecked();
        expect(screen.getByTestId('new-board-group-save')).toBeEnabled();
        if (scenario === 'empty-500') expect(error).toHaveBeenCalledTimes(1);
    }
);

test('그룹 삭제 실패는 응답 시점의 언어로 알리고 저장된 그룹과 편집 창을 유지한다', async () => {
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    const writes: string[] = [];
    let finish!: () => void;
    const started = new Promise<void>(notify => {
        (request as unknown as jest.Mock).mockImplementation(async ({ method, url }) => {
            if (method === 'GET') {
                if (url === `/api/files${NEW_TAB_DIR}/`) return { success: true, data: { isDir: true, children: [] } };
                if (url === privateUrl) return JSON.parse(original);
                if (url === sharedUrl) return JSON.parse(other);
            }
            if (method !== 'POST' || url !== privateUrl) throw new Error(`Unexpected ${method} ${url}`);
            writes.push(url);
            return new Promise(resolve => {
                finish = () => resolve({ status: 403, headers: {}, config: {}, data: { success: false, reason: 'Access denied' } });
                notify();
            });
        });
    });
    try {
        renderGroups();
        fireEvent.click(await screen.findByRole('button', { name: 'Plant A' }));
        const before = screen.getByTestId('groups').textContent;
        fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
        fireEvent.click(screen.getByTestId('new-board-group-delete-confirm'));
        await act(async () => { await started; await i18n.changeLanguage('ko'); });
        await act(async () => { finish(); });
        expect(writes).toEqual([privateUrl]);
        expect(error).toHaveBeenCalledWith('"Plant A"을 삭제하지 못했습니다: Access denied', expect.objectContaining({ id: 'new-tab-group-save' }));
        expect(screen.getByTestId('groups').textContent).toBe(before);
        expect(screen.getByTestId('name')).toHaveValue('Plant A');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
