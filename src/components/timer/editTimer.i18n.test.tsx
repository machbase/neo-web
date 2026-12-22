import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useTranslation } from 'react-i18next';
import { detailFields, useTabById, useTabListItem } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { localizeTabTitle } from '@/i18n/tabTitle';
import { isBoardContentSaved } from '@/utils/boardSaveStatus';
import i18n from '@/i18n';
import { EditTimer } from './editTimer';
import { genTimer, getTimer } from '@/api/repository/timer';

jest.mock('@/api/repository/timer', () => ({ genTimer: jest.fn(), getTimer: jest.fn() }));
jest.mock('../buttons/SelectFileBtn', () => ({ SelectFileBtn: () => null }));
jest.mock('../buttons/OpenFileBtn', () => ({ OpenFileBtn: () => null }));

const timerDraft = { id: 'draft', type: 'timer', path: '', panels: [], range_bgn: '', range_end: '', ...detailFields('TIMER') };

function DraftRoot({ children }: React.PropsWithChildren) {
    return (
        <TabsTestRoot initialBoards={[timerDraft]}>
            {children}
            <EditTimer ownerTabId={timerDraft.id} />
        </TabsTestRoot>
    );
}

test('translates schedule help while preserving examples and the draft', async () => {
    render(<DraftRoot />);
    fireEvent.change(screen.getByTestId('timer-schedule'), { target: { value: '@every 1h30m' } });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('오류가 나도 계속 실행')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /작업이 실패해도/ })).toBeChecked();
        expect(screen.getByText('매일')).toBeInTheDocument();
        expect(screen.getAllByText('실행 일정')).toHaveLength(2);
        expect(screen.getByText('일정을 설정하는 세 가지 방법입니다')).toBeInTheDocument();
        expect(screen.getByText('실행할 TQL 스크립트 파일')).toBeInTheDocument();
        expect(screen.getByText('0 30 * * * *')).toBeInTheDocument();
        expect(screen.getByTestId('timer-schedule')).toHaveValue('@every 1h30m');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('schedule reference keeps every cron and interval example unchanged', () => {
    const english = i18n.t('timer-reference', { returnObjects: true, lng: 'en' }) as unknown as any;
    const korean = i18n.t('timer-reference', { returnObjects: true, lng: 'ko' }) as unknown as any;
    expect(korean.spec.rows.map((row: string[]) => row[1])).toEqual(english.spec.rows.map((row: string[]) => row[1]));
    expect(korean.cron.rows.map((row: string[]) => row.slice(2))).toEqual(english.cron.rows.map((row: string[]) => row.slice(2)));
    expect(korean.predefined.rows.map((row: string[]) => [row[0], row[2]])).toEqual(english.predefined.rows.map((row: string[]) => [row[0], row[2]]));
    expect(korean.interval).toEqual(english.interval);
    expect(korean.cron.rows.map((row: string[]) => row[0])).toEqual(['초', '분', '시', '일', '월', '요일']);
    expect(english.hints[1].content).toContain('3-59/15 in the 2nd field (minutes)');
    expect(english.hints[2].content).toContain('“MON,WED,FRI” in the 6th field (day of week)');
    expect(korean.hints[1].content).toContain('두 번째 필드(분)의 3-59/15');
    expect(korean.hints[2].content).toContain('여섯 번째 필드(요일)의 “MON,WED,FRI”');
});

test.each([
    [{}, 'Failed to create timer', '타이머를 만들지 못했습니다'],
    [{ reason: 'Failed to create timer' }, 'Failed to create timer', 'Failed to create timer'],
    [{ reason: 'JSON-RPC error -32603', rpcErrorCode: -32603 }, 'JSON-RPC error -32603', 'JSON-RPC 오류 -32603'],
    [{ reason: 'JSON-RPC error -32603' }, 'JSON-RPC error -32603', 'JSON-RPC error -32603'],
] as const)('updates only a local timer error while retaining the schedule (%j)', async (failure, en, ko) => {
    jest.mocked(genTimer).mockClear().mockResolvedValue({ success: false, ...failure } as never);
    jest.mocked(getTimer).mockResolvedValue({ success: false } as never);
    render(<DraftRoot />);
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'my_timer' } });
    fireEvent.change(screen.getByTestId('timer-schedule'), { target: { value: '@every 1h30m' } });
    await act(async () => { fireEvent.click(screen.getByTestId('timer-create-submit')); });
    expect(screen.getByText(en)).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(ko)).toBeInTheDocument();
        expect(screen.getByTestId('timer-schedule')).toHaveValue('@every 1h30m');
        expect(genTimer).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('a rejected timer stays an unsaved, translatable draft after a successful list refresh', async () => {
    jest.mocked(genTimer).mockClear().mockResolvedValue({ success: false, reason: 'missing tql', elapse: '' });
    jest.mocked(getTimer).mockClear().mockResolvedValue({ success: true, data: [], reason: 'success', elapse: '' });
    const { result } = renderHook(() => {
        const { t } = useTranslation();
        const board = useTabById(timerDraft.id)!;
        const item = useTabListItem(timerDraft.id, 'tabBar')!;
        return { board, title: localizeTabTitle(item, t), titleKey: item.titleKey };
    }, { wrapper: DraftRoot });
    fireEvent.change(screen.getByTestId('timer-name'), { target: { value: 'demo' } });
    fireEvent.change(screen.getByTestId('timer-schedule'), { target: { value: '@every 5s' } });
    fireEvent.change(screen.getByTestId('timer-path'), { target: { value: '/missing.tql' } });
    const draft = result.current.board.code;
    expect(draft).toMatchObject({ name: 'demo', schedule: '@every 5s', path: '/missing.tql' });
    try {
        await act(async () => { fireEvent.click(screen.getByTestId('timer-create-submit')); });
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(result.current.title).toBe(language === 'ko' ? '새 타이머' : 'TIMER: create');
            expect(result.current.titleKey).toBe('tabs.timer.create');
            expect(result.current.board.savedCode).toBe(false);
            expect(isBoardContentSaved(result.current.board)).toBe(false);
            expect(result.current.board.code).toEqual(draft);
            expect(screen.getByTestId('timer-schedule')).toHaveValue('@every 5s');
            expect(screen.getByText('missing tql')).toBeInTheDocument();
        }
        expect(genTimer).toHaveBeenCalledTimes(1);
        expect(getTimer).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
