import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import { useTabBoards } from '@/features/tabs/runtime';
import Tab from '@/design-system/components/Tabs/Tab';
import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import NewBoard from './index';

const initial = createNewBoardTab('new-1');
const mockRefresh = jest.fn().mockResolvedValue({ ok: true, nodes: [] });

const mockSaveLayout = jest.fn();
const mockSaveGroup = jest.fn();
const mockLayoutError = jest.fn();
jest.mock('./layout/useNewTabLayout', () => ({ useNewTabLayout: () => ({ nodes: [], save: mockSaveLayout, refresh: mockRefresh, loadError: mockLayoutError() }) }));
jest.mock('./groups/groupResources', () => ({ listDirectory: jest.fn().mockResolvedValue([{ name: 'Plant.tql', isDir: false }]), listResources: jest.fn() }));
jest.mock('./groups/useNewTabGroups', () => ({ useNewTabGroups: () => ({ groups: [], isPartial: false, saveGroup: mockSaveGroup, deleteGroup: jest.fn() }) }));
jest.mock('./widgetAccess', () => ({ useStatzAccess: () => 'yes', isWidgetAvailable: () => true }));
jest.mock('./layout/LayoutBoard', () => ({ LayoutBoard: ({ pRenderWidget, pNodes, pOnRemove, pOnSelect }: any) => <>{pRenderWidget({ type: 'create', size: 2 })}{pRenderWidget({ type: 'examples', size: 2 })}{pNodes[0] && <><button data-testid="select-section" onClick={(event) => { event.stopPropagation(); pOnSelect(pNodes[0].id); }}>select section</button><button data-testid="remove-section" onClick={() => pOnRemove(pNodes[0].id)}>remove section</button></>}{pNodes[0]?.children?.[0] && <button data-testid="remove-widget" onClick={() => pOnRemove(pNodes[0].children[0].id)}>remove widget</button>}</> }));
jest.mock('./BoardPreview', () => ({ BoardPreview: () => null }));
jest.mock('./ServerPulse', () => ({ ServerPulse: () => null }));
jest.mock('./ShellCards', () => ({ ShellCards: () => null }));
jest.mock('@/components/side/Shell/useOpenShellCreate', () => ({ useOpenShellCreate: () => jest.fn() }));

function renderBoard(extensions: { id: string; type: string; label: string }[] = []) {
    return render(
        <TabsTestRoot initialBoards={[initial]} initialSelectedTab={initial.id}>
            <NewBoard ownerTabId={initial.id} pExtentionList={extensions} pGetInfo={jest.fn()} setIsOpenModal={jest.fn()} />
        </TabsTestRoot>
    );
}

test('translates the new tab while keeping SQL and TQL examples intact', async () => {
    renderBoard([
        { id: 'dsh', type: 'dsh', label: 'Dashboard' },
        { id: 'wrk', type: 'wrk', label: 'Worksheet' },
        { id: 'sql', type: 'sql', label: 'SQL' },
        { id: 'tql', type: 'tql', label: 'TQL' },
    ]);
    expect(screen.getByText('Open a file')).toBeInTheDocument();
    const snippet = screen.getByText(/SELECT TIME, VALUE FROM _NEO_STATZ/).textContent;
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('파일 열기')).toBeInTheDocument();
        expect(screen.getByText('대시보드')).toBeInTheDocument();
        expect(screen.getByText('워크시트')).toBeInTheDocument();
        expect(i18n.t('new-board.widget-title.examples.title')).toBe('예제 실행');
        expect(i18n.t('widget-panel.builtin.examples.title')).toBe('예제 실행');
        expect(i18n.t('new-board.template.wave-tql.title')).toBe('가상 데이터로 차트 그리기 (TQL)');
        expect(i18n.t('new-board.template.wave-tql.summary')).toBe('가상 데이터를 만들어 선 그래프로 표시합니다');
        expect(i18n.t('new-board.template.cpu-sql.title')).toBe('SQL로 서버 CPU 사용률 조회');
        expect(screen.getByText('neo_statz.dsh · _NEO_STATZ · 최근 1시간')).toBeInTheDocument();
        expect(screen.getByText('SQL')).toBeInTheDocument();
        expect(screen.getByText('TQL')).toBeInTheDocument();
        expect(screen.getByText(/SELECT TIME, VALUE FROM _NEO_STATZ/).textContent).toBe(snippet);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});


test('the CPU example points to the visible SQL chart tab in every language', async () => {
    renderBoard();
    const example = screen.getByTestId('new-board-template-cpu-sql');
    const sql = example.querySelector('pre')?.textContent;
    try {
        for (const language of ['en', 'ja', 'zh', 'ko']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(example.querySelector('.new-board-template-summary')).toHaveTextContent(i18n.t('sql-ui.chart.label'));
            expect(example.querySelector('pre')?.textContent).toBe(sql);
        }
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('updates reset notice on language change and still undoes the edit', async () => {
    renderBoard();
    try {
        fireEvent.click(screen.getByTestId('new-board-customize'));
        fireEvent.click(await screen.findByTestId('new-board-reset'));
        expect(screen.getByTestId('new-board-undo-toast')).toHaveTextContent('Back to the default New tab.');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('new-board-undo-toast')).toHaveTextContent('새 탭을 기본 상태로 되돌렸습니다.');
        fireEvent.click(screen.getByTestId('new-board-undo'));
        expect(screen.queryByTestId('new-board-undo-toast')).not.toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('uses the translated default section name in widget add guidance', async () => {
    renderBoard();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByTestId('new-board-customize'));
        fireEvent.click(await screen.findByTestId('new-board-reset'));
        fireEvent.click(screen.getByTestId('select-section'));
        expect(screen.getAllByTitle('서버 현황에 추가').length).toBeGreaterThan(0);
        fireEvent.click(screen.getByTestId('remove-section'));
        expect(screen.getByTestId('new-board-undo-toast')).toHaveTextContent('서버 현황을(를) 제거했습니다.');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByTestId('new-board-undo-toast')).toHaveTextContent('Removed Server pulse.');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});


test.each(['section', 'widget'])('updates the removed %s notice while preserving user names and undo', async (kind) => {
    const nodes = [{ id: 'section', kind: 'section', title: 'SQL user name', size: 4, children: [{ id: 'widget', kind: 'widget', type: 'pulse', size: 4 }] }];
    mockRefresh.mockResolvedValueOnce({ ok: true, nodes });
    renderBoard();
    try {
        fireEvent.click(screen.getByTestId('new-board-customize'));
        fireEvent.click(await screen.findByTestId(`remove-${kind}`));
        expect(screen.getByTestId('new-board-undo-toast')).toHaveTextContent(kind === 'section' ? 'Removed SQL user name.' : 'Removed Server pulse.');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('new-board-undo-toast')).toHaveTextContent(kind === 'section' ? 'SQL user name을(를) 제거했습니다.' : '서버 현황을(를) 제거했습니다.');
        fireEvent.click(screen.getByTestId('new-board-undo'));
        expect(screen.getByTestId(`remove-${kind}`)).toBeInTheDocument();
        expect(nodes[0].title).toBe('SQL user name');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

const BoardState = () => {
    const [board] = useTabBoards();
    return <output data-testid="current-board">{JSON.stringify(board)}</output>;
};

test.each(['dsh', 'sql', 'taz', 'wrk', 'template-wave-tql'])('replaces the translated new tab title with the original %s name', async type => {
    render(<TabsTestRoot initialBoards={[initial]} initialSelectedTab={initial.id}>
        <Tab tabId={initial.id} pIdx={0} pTabDragInfo={{}} pSetSelectedTab={jest.fn()} pSetTabDragInfo={jest.fn()} pOnCloseTab={jest.fn()} pOnContextMenu={jest.fn()} />
        <BoardState />
        <NewBoard ownerTabId={initial.id} pExtentionList={type.startsWith('template-') ? [] : [{ id: type, type, label: type }]} pGetInfo={jest.fn()} setIsOpenModal={jest.fn()} />
    </TabsTestRoot>);
    const board = () => JSON.parse(screen.getByTestId('current-board').textContent!);
    const tab = screen.getByTestId(`main-tab-${initial.id}`);
    expect(tab).toHaveTextContent(i18n.t('tab-names.new.title'));
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(tab).toHaveTextContent('새 탭');
        fireEvent.click(screen.getByTestId(`new-board-${type}`));
        const converted = board();
        const template = type === 'template-wave-tql';
        expect(converted).toMatchObject({ id: initial.id, type: template ? 'tql' : type, name: template ? 'wave-chart.tql' : type });
        expect(tab).toHaveTextContent(converted.name);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(tab).toHaveTextContent(converted.name);
        expect(board()).toEqual(converted);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    [{ invalidJsonFile: 'layout.SYS.json' }, 'layout.SYS.json 파일이 올바른 JSON이 아닙니다.'],
    [{ localUnknown: true }, '알 수 없는 오류'],
    [{ reason: 'layout.SYS.json is not valid JSON.' }, 'layout.SYS.json is not valid JSON.'],
])('translates only app-generated layout errors without refreshing %#', async (failure, expected) => {
    mockLayoutError.mockReturnValue({ ok: false, ...failure });
    const calls = mockRefresh.mock.calls.length;
    try {
        renderBoard();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('new-board-layout-error')).toHaveTextContent(expected);
        expect(mockRefresh).toHaveBeenCalledTimes(calls);
    } finally {
        mockLayoutError.mockReset();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    [{ reason: 'SERVER DISK FULL' }, 'SERVER DISK FULL'],
    [{ reason: 'Unknown error' }, 'Unknown error'],
    [{ reason: 'Unknown error', localUnknown: true }, '알 수 없는 오류'],
])('shows the layout save failure in the UI and keeps the draft open %#', async (failure, expected) => {
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    let finish!: () => void;
    mockSaveLayout.mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ ok: false, ...failure });
    }));
    try {
        renderBoard();
        fireEvent.click(screen.getByTestId('new-board-customize'));
        fireEvent.click(await screen.findByTestId('new-board-reset'));
        fireEvent.click(screen.getByTestId('new-board-done'));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { finish(); });
        expect(error).toHaveBeenCalledWith(`새 탭 배치를 저장하지 못했습니다: ${expected}`, expect.objectContaining({ id: 'new-tab-layout-save', position: 'bottom-right' }));
        expect(screen.getByTestId('new-board-done')).toBeInTheDocument();
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('a failed save keeps both the group form and item picker open for retry', async () => {
    const error = jest.spyOn(Toast, 'error').mockImplementation(jest.fn());
    let finish!: () => void;
    mockSaveGroup.mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ ok: false, unreadable: true });
    })).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, reason: 'disk full' });
    try {
        renderBoard();
        fireEvent.click(screen.getByTestId('new-board-customize'));
        fireEvent.click(await screen.findByTestId('new-board-new-group'));
        fireEvent.change(screen.getByTestId('name'), { target: { value: 'Plant' } });
        fireEvent.click(screen.getByTestId('new-board-group-save'));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { finish(); });
        expect(error).toHaveBeenCalledWith('"Plant"을 저장하지 못했습니다: 저장된 그룹을 읽지 못했습니다.', expect.objectContaining({ id: 'new-tab-group-save' }));
        expect(screen.getByTestId('name')).toHaveValue('Plant');
        expect(screen.queryByTestId('new-board-group-picker')).toBeNull();
        await act(async () => { fireEvent.click(screen.getByTestId('new-board-group-save')); });
        fireEvent.click(await screen.findByTestId('select'));
        await act(async () => { fireEvent.click(screen.getByTestId('new-board-picker-add')); });
        expect(screen.getByTestId('select')).toBeChecked();
        expect(error).toHaveBeenCalledTimes(2);
        expect(error).toHaveBeenLastCalledWith(expect.stringContaining('disk full'), expect.objectContaining({ id: 'new-tab-group-save' }));
    } finally {
        error.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
