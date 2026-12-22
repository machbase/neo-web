import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { getTqlChart } from '@/api/repository/machiot';
import { postSplitter } from '@/api/repository/api';
import { WorkSheetEditor } from './WorkSheetEditor';

let mockEditor: any;
jest.mock('@/components/monaco/MonacoEditor', () => ({
    MonacoEditor: (props: any) => {
        mockEditor = props;
        return <div data-testid="editor" />;
    },
}));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('../tql/ShowVisualization', () => ({ ShowVisualization: () => null }));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }), isExperimentOn: () => false }));
jest.mock('@/components/database/targetDatabase', () => ({ isKnownDatabase: () => true }));
jest.mock('@/api/repository/api', () => ({ postSplitter: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

const split = postSplitter as jest.Mock;
const fetchTql = getTqlChart as jest.Mock;
const COMMENT = 'Nothing was run: the cursor is on a comment.';
const statements = [
    { beginLine: 1, endLine: 1, isComment: true, env: {}, text: '-- note' },
    { beginLine: 2, endLine: 2, isComment: false, env: { error: 'unknown env: foo' }, text: 'select a' },
    { beginLine: 4, endLine: 4, isComment: false, env: {}, text: 'select b' },
    { beginLine: 5, endLine: 5, isComment: false, env: {}, text: 'select bad' },
];

const location = (start: number, end = start, endColumn = 1) => ({
    position: { lineNumber: end, column: endColumn },
    selection: {
        startLineNumber: start,
        startColumn: 1,
        endLineNumber: end,
        endColumn,
        positionLineNumber: end,
        positionColumn: endColumn,
        selectionStartLineNumber: start,
        selectionStartColumn: 1,
    },
});
const data = { id: 'c1', contents: '-- note\nselect a\n\nselect b\nselect bad\n', height: 200, type: 'sql' };
const allRunCallback = jest.fn();
const cell = (props: any = {}) => (
    <RecoilRoot>
        <WorkSheetEditor
            pTimeRange=""
            pTimeZone=""
            pTargetDb={null}
            pIsActiveTab
            pData={data as any}
            pIdx={0}
            pWrkId="w"
            pViewKey="v"
            pCellCount={1}
            pRunQueue={[]}
            pOnProcessing={jest.fn()}
            pAllRunCodeCallback={allRunCallback}
            pCallback={jest.fn()}
            pScrollToElement={jest.fn()}
            pScrollContainerRef={{ current: null }}
            {...props}
        />
    </RecoilRoot>
);
const runAt = async (start: number, end?: number, endColumn?: number) => {
    await act(async () => mockEditor.onRunCode(data.contents, location(start, end, endColumn)));
};
const notice = () => screen.queryByTestId('sql-notice')?.textContent ?? null;

beforeEach(() => {
    allRunCallback.mockReset();
    split.mockReset().mockImplementation(async () => ({ success: true, data: { statements } }));
    fetchTql.mockReset().mockImplementation(async (script: string) => {
        if (script.includes('select bad')) return { status: 500, data: { success: false, reason: 'bad table' } };
        return { status: 200, headers: { 'content-type': 'text/html' }, data: `<b>result of ${script.includes('select a') ? 'a' : 'b'}</b>` };
    });
});

describe('Worksheet SQL cell: a run with nothing to run (#1606)', () => {
    test.each([
        ['on a comment line', [1], COMMENT],
        ['on a blank line', [3], 'Nothing was run: no SQL at the cursor.'],
        ['with only a comment selected', [1, 1, 8], 'Nothing was run: no SQL in the selection.'],
    ])('%s: the result stays and the reason is shown', async (_name, where, text) => {
        render(cell());
        await runAt(2);
        await runAt(...(where as [number, number?, number?]));
        expect(notice()).toBe(text);
        expect(screen.getByText('result of a')).toBeTruthy();
        expect(screen.getByText('env directive ignored: unknown env: foo')).toBeTruthy();
        expect(fetchTql).toHaveBeenCalledTimes(1);
    });

    test('translates an existing notice without running the query or clearing its result', async () => {
        render(cell());
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(notice()).toBe('커서가 주석에 있어 실행하지 않았습니다.');
            expect(screen.getByText('result of a')).toBeTruthy();
            expect(fetchTql).toHaveBeenCalledTimes(1);
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('the first run shows the reason, and the next run removes it', async () => {
        render(cell());
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        // Only the notice: no empty result row under it.
        expect(document.querySelectorAll('.result-worksheet-total')).toHaveLength(1);
        await runAt(4);
        expect(notice()).toBeNull();
        expect(screen.getByText('result of b')).toBeTruthy();
    });

    test('an error in the cell stays', async () => {
        render(cell());
        await runAt(5);
        await runAt(1);
        expect(screen.getByText('bad table')).toBeTruthy();
        expect(notice()).toBe(COMMENT);
    });

    test('a failed split shows its error only', async () => {
        render(cell());
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        split.mockResolvedValueOnce({ success: false, reason: 'Network Error', data: { statements: undefined } });
        await runAt(1);
        expect(screen.getByText('Network Error')).toBeTruthy();
        expect(screen.queryByText('result of a')).toBeNull();
        expect(notice()).toBeNull();
    });

    test('a stopped split leaves the result as it was, without the notice of the run before', async () => {
        render(cell());
        await runAt(2);
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        split.mockImplementationOnce(
            (_text: string, signal: AbortSignal) =>
                new Promise((resolve) => signal.addEventListener('abort', () => resolve({ success: false, reason: 'canceled', data: { statements: undefined } })))
        );
        await runAt(4);
        await act(async () => {
            fireEvent.click(screen.getByText('Processing...').closest('.worksheet-editor')!.querySelectorAll('.worksheet-ctr button')[2]);
        });
        expect(screen.queryByText('Processing...')).toBeNull();
        expect(screen.getByText('result of a')).toBeTruthy();
        expect(notice()).toBeNull();
    });

    test('Clear removes the notice', async () => {
        render(cell());
        await runAt(1);
        expect(notice()).toBe(COMMENT);
        await act(async () => {
            fireEvent.click(screen.getByTestId('result').querySelector('button')!);
        });
        expect(notice()).toBeNull();
    });

    test('the Run button runs where the cursor was moved with the keyboard', async () => {
        render(cell());
        const run = async () => {
            const button = document.querySelectorAll('.worksheet-ctr button')[2];
            fireEvent.mouseDown(button);
            await act(async () => {
                fireEvent.click(button);
            });
        };
        split.mockResolvedValue({ success: true, data: { statements: statements.slice(0, 3) } });
        act(() => mockEditor.onSelectLine(location(2)));
        await run();
        expect(fetchTql).toHaveBeenCalledTimes(1);
        expect(screen.getByText('result of a')).toBeTruthy();
        act(() => mockEditor.onSelectLine(location(1)));
        await run();
        expect(fetchTql).toHaveBeenCalledTimes(1);
        expect(notice()).toBe(COMMENT);
    });

    test('a cursor moved while the split is pending is where the next run happens', async () => {
        render(cell());
        const button = document.querySelectorAll('.worksheet-ctr button')[2];
        const run = async () => {
            fireEvent.click(screen.getByTestId('editor'));
            fireEvent.mouseDown(button);
            await act(async () => {
                fireEvent.click(button);
            });
        };
        let answer!: () => void;
        split.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ success: true, data: { statements } }))));
        act(() => mockEditor.onSelectLine(location(2)));
        await run();
        act(() => mockEditor.onSelectLine(location(4)));
        await act(async () => answer());
        expect(screen.getByText('result of a')).toBeTruthy();
        await run();
        expect(screen.getByText('result of b')).toBeTruthy();
    });

    test('running every cell passes over a comment-only cell as before', async () => {
        split.mockResolvedValue({ success: true, data: { statements: [statements[0]] } });
        const view = render(cell());
        await act(async () => {
            view.rerender(cell({ pRunQueue: ['v'] }));
        });
        expect(allRunCallback).toHaveBeenCalledWith(true);
        expect(notice()).toBeNull();
        expect(fetchTql).not.toHaveBeenCalled();
    });
});
