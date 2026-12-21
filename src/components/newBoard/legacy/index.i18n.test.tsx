import { Toast } from '@/design-system/components';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import i18n from '@/i18n';
import { useTabBoards, useTabListItem } from '@/features/tabs/runtime';
import { localizeTabTitle } from '@/i18n/tabTitle';
import { useTranslation } from 'react-i18next';
import LegacyNewBoard from './index';

jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() } }));

const initial = createNewBoardTab('new-1');

const Observer = () => {
    const { t } = useTranslation();
    const item = useTabListItem(initial.id, 'tabBar');
    const boards = useTabBoards();
    return <>
        <output data-testid="tab-title">{item && localizeTabTitle(item, t)}</output>
        <pre data-testid="boards">{JSON.stringify(boards)}</pre>
    </>;
};

function renderLegacy() {
    const keep = { ...createNewBoardTab('keep'), type: 'sql', name: 'other.sql', code: 'SELECT 1' };
    return render(
        <TabsTestRoot initialBoards={[initial, keep]} initialSelectedTab={initial.id}>
            <LegacyNewBoard ownerTabId={initial.id} pExtentionList={[{ id: 'sql', type: 'sql', label: 'SQL' }]} pGetInfo={jest.fn()} setIsOpenModal={jest.fn()} />
            <Observer />
        </TabsTestRoot>
    );
}

it('translates the legacy new tab and opens SQL without changing its content', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const { container } = renderLegacy();
        expect(screen.getByTestId('tab-title')).toHaveTextContent('새 탭');
        expect(screen.getByText('새로 만들기...')).toBeInTheDocument();
        expect(screen.getByText('끌어 놓아 열기')).toBeInTheDocument();
        expect(screen.getByText('SQL')).toBeInTheDocument();
        const file = new File(['SELECT * FROM my_table;'], 'Sample.SQL', { type: 'text/plain' });
        fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
        await waitFor(() => expect(screen.getByTestId('boards')).toHaveTextContent('SELECT * FROM my_table;'));
        expect(screen.getByTestId('boards')).toHaveTextContent('Sample.SQL');
        expect(screen.getByTestId('tab-title')).toHaveTextContent('Sample.SQL');
        expect(screen.getByTestId('boards')).toHaveTextContent('SELECT 1');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('reports a malformed dashboard without replacing existing tab data', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const { container } = renderLegacy();
        const before = screen.getByTestId('boards').textContent;
        fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['{}'], 'bad.DSH')] } });
        await waitFor(() => expect(Toast.error).toHaveBeenCalledWith('Dashboard 파일이 아닙니다: "dashboard" 항목이 없습니다.', expect.any(Object)));
        expect(screen.getByTestId('boards').textContent).toBe(before);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
