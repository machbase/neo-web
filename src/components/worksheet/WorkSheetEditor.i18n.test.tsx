import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { WorkSheetEditor } from './WorkSheetEditor';
import { getTqlChart } from '@/api/repository/machiot';

jest.mock('@/api/repository/currentDatabase', () => ({
    ...jest.requireActual('@/api/repository/currentDatabase'),
    getDatabases: () => [{ name: 'ACTIVE' }],
    findDatabaseByName: (name: string) => name === 'ACTIVE' ? { name } : undefined,
}));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/components/monaco/MonacoEditor', () => ({
    MonacoEditor: ({ pText, onRunCode }: { pText: string; onRunCode?: (text: string) => void }) => (
        <>
            <textarea aria-label="editor" value={pText} readOnly />
            <button type="button" onClick={() => onRunCode?.(pText)}>Shortcut run</button>
        </>
    ),
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

it('translates cell controls while preserving SQL and move actions', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const callback = jest.fn();
        const sheet = { id: 'cell-1', type: 'sql', contents: 'SELECT * FROM TAG', height: 200 };
        render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={callback} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);
        expect(screen.getByLabelText('editor')).toHaveValue('SELECT * FROM TAG');
        fireEvent.click(screen.getByRole('button', { name: '위로 이동' }));
        expect(callback).toHaveBeenCalledWith({ event: 'LocUp' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([
    ['tql', new Error(), '오류'],
    ['tql', new Error('Error'), 'Error'],
    ['shell', new Error(), '오류'],
    ['shell', new Error('Error'), 'Error'],
])('keeps %s text and distinguishes a missing error from a server error', async (type, error, expected) => {
    jest.mocked(getTqlChart).mockReset().mockRejectedValue(error);
    const sheet = { id: 'cell-1', type, contents: type === 'tql' ? 'FAKE(linspace(1,2,3))' : 'echo SQL', height: 200 };
    render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={jest.fn()} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByRole('button', { name: '코드 실행' }));
        expect(await screen.findByText(expected)).toBeInTheDocument();
        expect(screen.getByLabelText('editor')).toHaveValue(sheet.contents);
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('Error')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(expected)).toBeInTheDocument();
        expect(getTqlChart).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each(['tql', 'shell'])('updates a cancelled %s result after language changes without rerunning code', async type => {
    jest.mocked(getTqlChart).mockReset().mockRejectedValue({ code: 'ERR_CANCELED' });
    const sheet = { id: 'cell-1', type, contents: type === 'tql' ? 'FAKE(linspace(1,2,3))' : 'echo SQL', height: 200 };
    render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={jest.fn()} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);
    fireEvent.click(screen.getByRole('button', { name: 'Run code' }));
    expect(await screen.findByText('Cancelled.')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('취소되었습니다.')).toBeInTheDocument();
        expect(screen.getByLabelText('editor')).toHaveValue(sheet.contents);
        expect(getTqlChart).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([
    ['cancelled', 'Cancelled.', '취소되었습니다.'],
    ['missing', 'Request failed.', '요청에 실패했습니다.'],
    ['fallback', 'Request failed.', '요청에 실패했습니다.'],
    ['missing-db', 'MACHCLI-ERR-2839, Database (GONE) does not exist.', 'MACHCLI-ERR-2839, 데이터베이스(GONE)가 존재하지 않습니다.'],
    ['server-db', 'MACHCLI-ERR-2839, Database (GONE) does not exist.', 'MACHCLI-ERR-2839, Database (GONE) does not exist.'],
    ['server', 'Request failed.', 'Request failed.'],
    ['query', 'Request failed.', '요청에 실패했습니다.'],
])('translates empty-reason SQL fallbacks and cancellation while keeping server diagnostics raw (%s)', async (kind, english, korean) => {
    const api = await import('@/api/repository/api');
    const split = jest.spyOn(api, 'postSplitter');
    const sheet = { id: 'cell-1', type: 'sql', contents: 'SELECT * FROM TAG', height: 200 };
    const query = jest.mocked(getTqlChart).mockReset();
    if (kind === 'cancelled') split.mockRejectedValueOnce({ code: 'ERR_CANCELED' });
    else if (kind === 'query') {
        const statement = { text: sheet.contents, beginLine: 1, endLine: 1, isComment: false, env: { error: 'unknown env: use' } };
        split.mockResolvedValueOnce({ success: true, reason: 'success', elapse: '', data: { statements: [statement] } });
        query.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/json' }, data: { success: false } } as any);
    } else if (kind !== 'missing-db') {
        split.mockResolvedValueOnce({ success: false, reason: kind === 'missing' ? '' : english, fallbackUsed: kind === 'fallback', elapse: '', data: { statements: undefined } });
    }
    render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={kind === 'missing-db' ? 'GONE' : null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={jest.fn()} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);
    fireEvent.click(screen.getByRole('button', { name: 'Run code' }));
    try {
        expect(await screen.findByText(english)).toBeInTheDocument();
        if (kind === 'query') expect(screen.getByText('env directive ignored: unknown env: use')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(korean)).toBeInTheDocument();
        if (kind === 'query') expect(screen.getByText('환경 지시문이 무시되었습니다: unknown env: use')).toBeInTheDocument();
        expect(screen.getByLabelText('editor')).toHaveValue('SELECT * FROM TAG');
        expect(split).toHaveBeenCalledTimes(kind === 'missing-db' ? 0 : 1);
        expect(query).toHaveBeenCalledTimes(kind === 'query' ? 1 : 0);
    } finally { split.mockRestore(); await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps a server error that matches the cancellation text unchanged', async () => {
    jest.mocked(getTqlChart).mockReset().mockRejectedValue(new Error('Cancelled.'));
    const sheet = { id: 'cell-1', type: 'tql', contents: 'FAKE(linspace(1,2,3))', height: 200 };
    render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={jest.fn()} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);
    fireEvent.click(screen.getByRole('button', { name: 'Run code' }));
    expect(await screen.findByText('Cancelled.')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('Cancelled.')).toBeInTheDocument();
        expect(screen.getByLabelText('editor')).toHaveValue(sheet.contents);
        expect(getTqlChart).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each(['tql', 'shell'] as const)('an aborted earlier %s run never hides a later successful result', async (type) => {
    let resolveSecond!: (value: any) => void;
    let rejectFirst!: (reason: any) => void;
    jest.mocked(getTqlChart)
        .mockReset()
        .mockImplementationOnce((_q, _k, signal) => new Promise((_resolve, reject) => {
            rejectFirst = reject;
            signal?.addEventListener('abort', () => reject({ code: 'ERR_CANCELED' }));
        }))
        .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const sheet = { id: 'cell-1', type, contents: type === 'tql' ? 'FAKE(once(1))' : 'echo SECOND_OK', height: 200 };
    render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={jest.fn()} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);

    const trigger = screen.getByRole('button', { name: 'Shortcut run' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    await act(async () => { await Promise.resolve(); });
    void rejectFirst;
    await act(async () => {
        resolveSecond(
            type === 'tql'
                ? { status: 200, headers: { 'content-type': 'text/plain' }, data: 'SECOND_OK', request: { response: 'SECOND_OK' } }
                : { status: 200, headers: { 'content-type': 'application/json' }, data: { success: true, data: { rows: ['echo SECOND_OK', 'SECOND_OK'] } } },
        );
    });
    expect(await screen.findByText('SECOND_OK')).toBeInTheDocument();
    expect(screen.queryByText('Cancelled.')).not.toBeInTheDocument();
});

it.each([
    [{ success: false, reason: '$t(login.user.placeholder) {{name}} <b>raw</b> STOP', headers: {}, status: 400, data: {} }, '$t(login.user.placeholder) {{name}} <b>raw</b> STOP'],
    [{ success: false, reason: '$t(login.user.placeholder) {{name}} <b>raw</b> STOP', isAxiosError: true }, '$t(login.user.placeholder) {{name}} <b>raw</b> STOP'],
    [{ success: true, reason: 1001 }, '1001'],
])('preserves raw SQL 200 JSON diagnostic reason verbatim regardless of extra properties', async (payload, expected) => {
    const api = await import('@/api/repository/api');
    const split = jest.spyOn(api, 'postSplitter').mockResolvedValueOnce({
        success: true, reason: 'success', elapse: '',
        data: { statements: [{ text: 'SELECT 1', beginLine: 1, endLine: 1, isComment: false }] },
    });
    jest.mocked(getTqlChart).mockReset().mockResolvedValueOnce({
        status: 200, headers: { 'content-type': 'application/json' }, data: payload,
    } as any);
    const sheet = { id: 'cell-1', type: 'sql', contents: 'SELECT 1', height: 200 };
    render(<RecoilRoot><WorkSheetEditor pTimeRange="" pTimeZone="UTC" pTargetDb={null} pIsActiveTab pData={sheet} pIdx={0} pWrkId="w" pViewKey="cell-1" pCellCount={1} pRunQueue={[]} pOnProcessing={jest.fn()} pAllRunCodeCallback={jest.fn()} pCallback={jest.fn()} pScrollToElement={jest.fn()} pScrollContainerRef={{ current: null }} /></RecoilRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByRole('button', { name: '코드 실행' }));
        expect(await screen.findByText(expected)).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText(expected)).toBeInTheDocument();
    } finally {
        split.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
