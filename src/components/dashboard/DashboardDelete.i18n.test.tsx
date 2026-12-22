import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import i18n from '@/i18n';
import { useTabById } from '@/features/tabs/runtime';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import Dashboard from './index';

jest.mock('./panels/Panel', () => ({ __esModule: true, default: () => null }));
jest.mock('./createPanel/CreatePanel', () => ({ __esModule: true, default: () => null }));
jest.mock('react-grid-layout', () => ({ __esModule: true, default: ({ children }: any) => <div>{children}</div> }));
jest.mock('@/api/repository/machiot', () => ({ ...jest.requireActual('@/api/repository/machiot'), getRollupTableList: jest.fn().mockResolvedValue([]) }));

const first = { id: 'bad-1', title: 'SQL user title', x: 0, y: 0, w: 4, h: 4 };
const second = { id: 'bad-2', title: 'Other', x: 4, y: 0, w: 4, h: 4 };
const board = {
    ...createNewBoardTab('board-1'),
    type: 'dsh',
    name: 'test.dsh',
    panelHeader: true,
    dashboard: { title: 'User dashboard', panels: [first, second], variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' } },
};
const View = () => {
    const current = useTabById(board.id);
    return <Dashboard pInfo={current} pWidth={800} pDragStat={false} />;
};

test('translates the delete confirmation and removes only the confirmed panel', async () => {
    render(<TabsTestRoot initialBoards={[board]} initialSelectedTab={board.id}><View /></TabsTestRoot>);
    try {
        const firstPanel = await screen.findByTestId('panel-bad-1');
        fireEvent.click(within(firstPanel).getByTestId('delete-panel'));
        const dialog = screen.getByTestId('dashboard-panel-delete-confirm');
        expect(dialog).toHaveTextContent('Do you want to delete this panel?');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(dialog).toHaveTextContent('이 패널을 삭제하시겠습니까?');
        expect(firstPanel).toHaveTextContent('필수 항목이 없습니다: type');
        fireEvent.click(within(dialog).getByTestId('cancel'));
        expect(screen.getByTestId('panel-bad-1')).toBeInTheDocument();
        fireEvent.click(within(firstPanel).getByTestId('delete-panel'));
        fireEvent.click(within(screen.getByTestId('dashboard-panel-delete-confirm')).getByTestId('confirm'));
        expect(screen.queryByTestId('panel-bad-1')).not.toBeInTheDocument();
        expect(screen.getByTestId('panel-bad-2')).toBeInTheDocument();
        expect(board.dashboard.panels).toEqual([first, second]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
