import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import type { GBoardListType } from '@/features/tabs/runtime/types';
import Tab from './Tab';
import OpenFile from '@/components/side/FileExplorer/OpenFile';

const props = { pSelectedTab: '1', pIdx: 0, pTabDragInfo: {}, pSetSelectedTab: jest.fn(), pSetTabDragInfo: jest.fn(), pOnCloseTab: jest.fn(), pOnContextMenu: jest.fn() };

const base = (extra: Partial<GBoardListType>): GBoardListType => ({
    id: '1', type: 'new', name: 'new', path: '', code: undefined, panels: [], range_bgn: '', range_end: '', savedCode: false, ...extra,
});

const renderTabs = (board: GBoardListType) => (
    <TabsTestRoot initialBoards={[board]} initialSelectedTab="1">
        <Tab {...props} tabId="1" />
        <OpenFile tabId="1" pSetSelectedTab={jest.fn()} />
    </TabsTestRoot>
);

test.each([
    ['bridge', 'BRIDGE: create', '새 브리지'],
    ['timer', 'TIMER: create', '새 타이머'],
    ['token', 'TOKEN: create', '새 토큰'],
    ['key', 'CERT: create', '새 인증서'],
    ['new', 'new', '새 탭'],
    ['home', 'Home', '홈'],
    ['library', 'My workspace', '내 작업 공간'],
    ['history', 'Query history', '쿼리 이력'],
    ['catalog', 'Data explorer', '데이터 탐색기'],
    ['stages', 'Stages', '스테이지'],
    ['import', 'Import data', '데이터 가져오기'],
    ['loads', 'Load history', '적재 이력'],
    ['studio', 'Analysis studio', '분석 스튜디오'],
    ['system', 'System status', '시스템 상태'],
    ['collect', 'Collection health', '수집 상태'],
    ['subscriber', 'SUBR: create', '새 구독자'],
    ['shell-manage', 'SHELL: create', '새 셸'],
    ['camera', 'CAMERA: New', '새 카메라'],
    ['backupdb', 'DATABASE: backup', '데이터베이스 백업'],
    ['ssh-key', 'SSH KEYS', 'SSH 키'],
    ['language', 'Language', '언어'],
    ['blackboxsvr', 'BLACKBOX SERVER', '블랙박스 서버'],
] as const)('translates the fixed or create title for %s in both tab lists', async (type, name, expected) => {
    const draft = base({ type, name, ...(type === 'camera' ? { mode: 'create', code: { alias: 'srv', camera_id: '' } } : {}) });
    render(renderTabs(draft));
    try {
        expect(screen.getAllByText(name)).toHaveLength(2);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getAllByText(expected)).toHaveLength(2);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

const literalName = '센서 &$& {{name}} $t(tabs.new.title) <A>';

test.each([
    ['bridge', 'BRIDGE', '브리지', 'create', { id: 1, name: 'create' }],
    ['timer', 'TIMER', '타이머', 'create', { id: 1, name: 'create' }],
    ['token', 'TOKEN', '토큰', 'create', { id: 1, name: 'create' }],
    ['key', 'CERT', '인증서', 'create', { id: 1, name: 'create' }],
    ['subscriber', 'SUBR', '구독자', 'create', { bridge: { name: 'b' }, subr: { id: 1, name: 'create' } }],
    ['shell-manage', 'SHELL', '셸', 'create', { id: '1', label: 'create' }],
    ['camera', 'CAMERA', '카메라', 'New', { camera_id: 'New', alias: 'srv' }],
    ['appStore', 'PKG', '패키지', 'neo-pkg-a', { app: { name: 'neo-pkg-a' } }],
    ['appView', 'APP', '앱', 'My App', { appName: 'My App' }],
    ['DBTable', 'TABLE', '테이블', 'SENSORS', { tableInfo: [0, 1, 2, 'SENSORS'] }],
    ['DataViewer', 'DATA', '데이터', 'SYS.tag', { tableName: 'SYS.tag' }],
    ['event', 'EVENT', '이벤트', literalName, { alias: literalName }],
] as const)('translates the %s label while preserving the exact name in both tab lists', async (type, prefix, label, name, code) => {
    const english = `${prefix}: ${name}`;
    const board = base({ type, name: english, mode: type === 'camera' ? 'edit' : 'detail', code, savedCode: code });
    render(renderTabs(board));
    try {
        expect(screen.getAllByText(english)).toHaveLength(2);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getAllByText(`${label}: ${name}`)).toHaveLength(2);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
    expect(screen.getAllByText(english)).toHaveLength(2);
    expect(board.name).toBe(english);
});

test('keeps plain file names untouched even when matching i18n keys or English placeholders', async () => {
    const sqlBoard = base({ type: 'sql', name: 'tabs.new.title', path: '/dir/', code: 'SELECT 1', savedCode: 'SELECT 1' });
    const view = render(
        <TabsTestRoot initialBoards={[sqlBoard]} initialSelectedTab="1">
            <Tab {...props} tabId="1" />
            <OpenFile tabId="1" pSetSelectedTab={jest.fn()} pIdx={0} />
        </TabsTestRoot>
    );
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getAllByText('tabs.new.title')).toHaveLength(2);
    } finally {
        view.unmount();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('the pinned tab has no cross and does not move, on the bar or among the open tabs', () => {
    const onClose = jest.fn();
    const tab = (isPinned: boolean) => (
        <TabsTestRoot initialBoards={[base({ type: isPinned ? 'home' : 'new' })]} initialSelectedTab="1">
            <Tab {...props} tabId="1" pOnCloseTab={onClose} pIsPinned={isPinned} />
        </TabsTestRoot>
    );
    const { unmount } = render(tab(true));
    const home = screen.getByRole('tab');
    fireEvent.mouseEnter(home);
    expect(screen.queryByTestId('close')).toBeNull();
    fireEvent(home.firstElementChild!, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onClose).not.toHaveBeenCalled();
    expect(home.firstElementChild).toHaveAttribute('draggable', 'false');
    unmount();
    render(tab(false));
    fireEvent.mouseEnter(screen.getByRole('tab'));
    expect(screen.getByTestId('close')).toBeInTheDocument();
});

test('the open tab has its cross without the pointer, unless it is not saved: then the dot, and the cross under the pointer', () => {
    const tab = (isOpen: boolean, isSaved: boolean) => (
        <TabsTestRoot initialBoards={[base({ type: 'sql', name: 'a.sql', path: '/', code: 'select 1', savedCode: isSaved ? 'select 1' : 'select' })]} initialSelectedTab="1">
            <Tab {...props} pSelectedTab={isOpen ? '1' : '2'} tabId="1" />
        </TabsTestRoot>
    );
    const told = () => ['close', 'saved', 'unsaved'].filter((id) => screen.queryByTestId(id));
    for (const [isOpen, isSaved, atRest] of [[true, true, ['close', 'saved']], [true, false, ['unsaved']], [false, true, ['saved']], [false, false, ['unsaved']]] as const) {
        const { unmount } = render(tab(isOpen, isSaved));
        expect(told()).toEqual(atRest);
        fireEvent.mouseEnter(screen.getByRole('tab'));
        expect(told()).toEqual(['close']);
        fireEvent.mouseLeave(screen.getByRole('tab'));
        expect(told()).toEqual(atRest);
        unmount();
    }
});
