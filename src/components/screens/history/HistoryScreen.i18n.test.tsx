import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getQueryHistory, type QueryRun } from '@/api/repository/queryHistory';
import i18n from '@/i18n';
import { LANGUAGE_KEY } from '@/i18n/languages';
import { HistoryScreen } from '../HistoryScreen';
import { formatRows, lastDays, maskedNote } from './historyModel';

jest.mock('@/api/repository/queryHistory', () => ({ PHASES: ['parse', 'execute', 'receive', 'render'], getQueryHistory: jest.fn(), getRecordFailure: () => '' }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: () => true }));
jest.mock('@/features/tabs/runtime', () => ({ useActiveTabKind: () => 'history' }));
jest.mock('../home/useHomeOpen', () => ({ useHomeOpen: () => ({}) }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: ({ text }: { text: string }) => <pre>{text}</pre> }));

const language = i18n.language;
const saved = localStorage.getItem(LANGUAGE_KEY);
const changeLanguage = (code: string) => act(async () => {
    await i18n.changeLanguage(code);
});

// The four local days cross a year boundary and stay fixed if the test runs at midnight.
const now = new Date(2026, 0, 2, 9).getTime();
const days = lastDays(now, 4);
beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(async () => {
    await changeLanguage(language);
    if (saved === null) localStorage.removeItem(LANGUAGE_KEY);
    else localStorage.setItem(LANGUAGE_KEY, saved);
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

const run = (fields: Partial<QueryRun>): QueryRun => ({
    id: 'r',
    sql: 'SELECT NAME FROM LOG',
    masked: false,
    status: 'completed',
    error: '',
    plan: false,
    at: days[3],
    elapsedMs: 10,
    file: 'daily.sql',
    database: 'MACHBASEDB',
    zone: 'Asia/Seoul',
    partial: false,
    ...fields,
});
const show = async (runs: QueryRun[]) => {
    jest.mocked(getQueryHistory).mockResolvedValue({ status: 'ok', runs });
    render(<HistoryScreen />);
    return screen.findAllByTestId('history-row');
};

it.each([
    ['ko', '날짜별 실행 수', '오늘 2건', '어제 1건, 실패 1건', '계획', '실행 계획', '실패', '취소', '걸린 시간 10 ms', '1,234행(일부만 받음)', '일부만 받음'],
    ['ja', '日別の実行回数', '今日：2回実行', '昨日：1回実行、1回失敗', '計画', '実行計画', '失敗', '中止', '所要時間 10 ms', '1,234行（一部）', '一部'],
    ['zh', '每日执行次数', '今天：执行 2 次', '昨天：执行 1 次，失败 1 次', '计划', '执行计划', '失败', '取消', '耗时 10 ms', '1,234 行（部分）', '部分'],
])('translates day and time tooltips, run types and counts in %s', async (code, group, today, yesterday, plan, planTitle, failed, cancel, elapsed, rows, partial) => {
    const [planned, limited, bad, stopped] = await show([
        run({ id: 'plan', plan: true, sql: 'EXPLAIN SELECT NAME FROM LOG' }),
        run({ id: 'cut', rows: 1234, partial: true }),
        run({ id: 'bad', at: days[2], status: 'failed', error: 'Table LOG does not exist.' }),
        run({ id: 'stop', at: days[0], status: 'cancelled' }),
    ]);
    expect(screen.getByTestId('history-day-0')).toHaveAccessibleName('Today: 2 runs');
    expect(screen.getByTestId('history-day-2')).toHaveAccessibleName('Dec 31: 0 runs');
    expect(limited).toHaveTextContent('1,234 rows (partial)');
    await changeLanguage(code);
    expect(screen.getByTestId('history-days')).toHaveAccessibleName(expect.stringContaining(group));
    for (const [element, name] of [
        [screen.getByTestId('history-day-0'), today],
        [screen.getByTestId('history-day-1'), yesterday],
        [within(planned).getByTestId('history-time-bar'), elapsed],
    ] as const) {
        expect(element).toHaveAccessibleName(name);
        expect(element).toHaveAttribute('title', name);
    }
    expect(planned).toHaveTextContent(plan);
    expect(bad).toHaveTextContent(failed);
    expect(stopped).toHaveTextContent(cancel);
    expect(limited).toHaveTextContent(rows);
    fireEvent.click(planned);
    expect(screen.getByTestId('history-detail')).toHaveTextContent(planTitle);
    fireEvent.click(limited);
    expect(screen.getByTestId('history-figures')).toHaveTextContent('1,234' + partial);
});

it('keeps the selected day, status, search, expanded SQL and server message while changing languages', async () => {
    const sql = 'SELECT NAME\nFROM LOG\nWHERE A = ? AND B = ?…';
    const error = 'ERR-123, Table LOG does not exist.';
    await show([run({ id: 'other' }), run({ at: days[0], status: 'failed', sql, masked: true, error })]);
    fireEvent.click(screen.getByTestId('history-day-3'));
    fireEvent.click(screen.getByTestId('history-status-failed'));
    fireEvent.change(screen.getByTestId('history-search'), { target: { value: 'LoG' } });
    fireEvent.click(screen.getByTestId('history-row'));
    const detail = screen.getByTestId('history-detail');
    for (const [code, values, truncated] of [
        ['ko', '값 2개가 가려진 SQL입니다. 편집기에서 채워 실행하세요.', 'SQL이 길어 끝부분은 저장되지 않았습니다.'],
        ['ja', '2個の値が ? として保存されました。', 'SQLが長いため、末尾は保存されませんでした。'],
        ['zh', '有 2 个值保存为 ?。', 'SQL 过长，末尾部分未保存。'],
        ['en', '2 values are saved as ?.', 'The end of this long SQL was not saved.'],
    ]) {
        await changeLanguage(code);
        const day = new Date(days[0]).toLocaleDateString(code, { month: 'short', day: 'numeric' });
        expect(screen.getByTestId('history-period')).toHaveTextContent(day);
        expect(screen.getByTestId('history-day-row')).toHaveTextContent(day);
        expect(screen.getByTestId('history-status-failed')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('history-search')).toHaveValue('LoG');
        expect(screen.getByTestId('history-detail')).toBe(detail);
        expect(detail).toHaveTextContent(day);
        expect(detail).toHaveTextContent(values);
        expect(detail).toHaveTextContent(truncated);
        expect(detail).toHaveTextContent(error);
        expect(detail.querySelector('pre')?.textContent).toBe(sql);
    }
    expect(getQueryHistory).toHaveBeenCalledTimes(1);
});

it('preserves singular, zero and missing row counts and explains which SQL text is missing', async () => {
    expect(formatRows(run({ rows: 1 }))).toBe('1 row');
    expect(formatRows(run({ rows: 0 }))).toBe('0 rows');
    expect(formatRows(run({}))).toBe('');
    await changeLanguage('ko');
    expect(formatRows(run({ rows: 1 }))).toBe('1행');
    expect(maskedNote(run({ masked: true }))).toBe('주석은 저장되지 않습니다.');
    expect(maskedNote(run({ sql: '', masked: true }))).toBe('이 SQL의 내용은 저장되지 않았습니다.');
    expect(maskedNote(run({ sql: 'SELECT ?', masked: false }))).toBe('');
});

it('translates local account errors and keeps identically worded server errors unchanged', async () => {
    const serverText = 'The account SYS was not found.';
    jest.mocked(getQueryHistory)
        .mockResolvedValueOnce({ status: 'error', reason: { code: 'account-missing', account: 'SYS' } })
        .mockResolvedValueOnce({ status: 'error', reason: serverText })
        .mockResolvedValueOnce({ status: 'error', reason: { code: 'no-response' } });
    render(<HistoryScreen />);
    await screen.findByTestId('history-retry');
    expect(screen.getByText(serverText)).toBeInTheDocument();
    await changeLanguage('ko');
    expect(screen.getByText('SYS 계정을 찾을 수 없습니다.')).toBeInTheDocument();
    expect(getQueryHistory).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('history-retry'));
    expect(await screen.findByText(serverText)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('history-retry'));
    expect(await screen.findByText('서버가 응답하지 않습니다.')).toBeInTheDocument();
});
