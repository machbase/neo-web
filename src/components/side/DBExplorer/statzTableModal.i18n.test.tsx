import { act, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { fetchQuery } from '@/api/repository/database';
import { StatzTableModal } from './statzTableModal';
import { buildStatzCountQuery, buildStatzTableQuery } from './statzTableQuery';

jest.mock('@/api/repository/database', () => ({ fetchQuery: jest.fn() }));
jest.mock('@/hooks/useSchedule', () => ({ useSchedule: jest.fn() }));

it('translates headings while preserving the filter, SQL and server rows', async () => {
    const info = { state: true, filter: 'sensor_01%', filterMode: 'exact' as const, table: ['DB_A', 'SYS', 1, 'MyTable', 6], recordCnt: 1 };
    (fetchQuery as jest.Mock).mockImplementation(async (query: string) => query.startsWith('SELECT COUNT')
        ? { svrState: true, svrData: { rows: [[1]] } }
        : { svrState: true, svrData: { columns: ['NAME', 'ROW_COUNT'], types: ['string', 'uint64'], rows: [['sensor_01%', 42]] } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<StatzTableModal pModalInfo={info} pSetModalInfo={jest.fn()} />);
        expect(screen.getByText('MyTable')).toBeInTheDocument();
        expect(screen.getByText(/테이블 실시간 통계/)).toBeInTheDocument();
        expect(screen.getByText("검색 조건: 'sensor_01%'")).toBeInTheDocument();
        expect(await screen.findByText('42')).toBeInTheDocument();
        await waitFor(() => expect(fetchQuery).toHaveBeenCalledWith(buildStatzTableQuery(info, 0, 10)));
        expect(fetchQuery).toHaveBeenCalledWith(buildStatzCountQuery(info));
        expect(info.filter).toBe('sensor_01%');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
