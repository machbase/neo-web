import { act, fireEvent, render, screen } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import { localizeTabTitle } from '@/i18n/tabTitle';
import { useTabById, useTabListItem } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { subscriberFields } from './useSubscriberTabActions';
import i18n from '@/i18n';
import { commandSubr, getSubrItem } from '@/api/repository/bridge';
import { gBridgeList } from '@/recoil/recoil';
import { Subscriber } from './index';

jest.mock('@/api/repository/bridge', () => ({ commandSubr: jest.fn(), getSubrItem: jest.fn() }));
jest.mock('./createSubr', () => ({ CreateSubr: () => null }));

const Detail = () => {
    const { t } = useTranslation();
    const board = useTabById('detail')!;
    const item = useTabListItem(board.id, 'tabBar')!;
    return (
        <>
            <output data-testid="title">{localizeTabTitle(item, t)}</output>
            <Subscriber ownerTabId={board.id} mode={board.mode} pCode={board.code} />
            <output data-testid="raw">{board.code.subr.state}</output>
        </>
    );
};

test('maps known subscriber states at display time, translates fetch failures, and keeps unknown server states verbatim', async () => {
    const bridge = { type: 'MQTT' as const, name: 'BridgeA', path: '' };
    const subr = { id: 1, name: 'A', state: 'RUNNING', bridge: bridge.name, autoStart: false, topic: 'topic', task: '/job.tql' };
    const board = { id: 'detail', type: 'subscriber', path: '', panels: [], range_bgn: '', range_end: '', ...subscriberFields(bridge, subr) };
    const success = { success: true, reason: 'success', elapse: '' };
    (commandSubr as jest.Mock).mockResolvedValue(success);
    (getSubrItem as jest.Mock)
        .mockResolvedValueOnce({ success: false, reason: 'offline', elapse: '', data: { reason: 'offline' }, statusText: 'offline' })
        .mockResolvedValueOnce({ ...success, data: { ...subr, state: 'UNKNOWN' } })
        .mockResolvedValueOnce({ ...success, data: { ...subr, state: 'STOPPED' } })
        .mockResolvedValueOnce({ ...success, data: { ...subr, state: 'RAW_STATE' } });
    const { container } = render(
        <TabsTestRoot initialBoards={[board]} initializeState={({ set }) => set(gBridgeList, [{ ...bridge, childs: [subr] }])}>
            <Detail />
        </TabsTestRoot>
    );
    const toggle = () => fireEvent.click(container.querySelector('label[data-checked]')!);
    try {
        // Known server enum RUNNING keeps raw state intact while localizing the badge text.
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('raw')).toHaveTextContent('RUNNING');
        expect(screen.getByText('실행 중')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getAllByText('RUNNING')).toHaveLength(2);

        await act(async () => { toggle(); });
        for (const lang of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getByTestId('title')).toHaveTextContent(lang === 'ko' ? '구독자: A' : 'SUBR: A');
            expect(screen.getByTestId('raw')).toHaveTextContent('UNKNOWN');
            expect(screen.getByText(lang === 'ko' ? '알 수 없음' : 'Unknown')).toBeInTheDocument();
        }
        // Successful fetch whose server state is literally "UNKNOWN" must never be translated.
        await act(async () => { toggle(); });
        for (const lang of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getAllByText('UNKNOWN')).toHaveLength(2);
            expect(screen.queryByText('알 수 없음')).not.toBeInTheDocument();
            expect(screen.queryByText('Unknown')).not.toBeInTheDocument();
        }
        // Unlisted server state "STOPPED" must stay verbatim in both English and Korean.
        await act(async () => { toggle(); });
        for (const lang of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getAllByText('STOPPED')).toHaveLength(2);
        }
        await act(async () => { toggle(); });
        expect(screen.getAllByText('RAW_STATE')).toHaveLength(2);
        expect(getSubrItem).toHaveBeenCalledTimes(4);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
