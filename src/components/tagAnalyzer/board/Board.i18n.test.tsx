import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import * as boardSave from '@/utils/boardFileSave';
import Board from './Board';
import type { BoardInfo } from './boardModel';
import { loadTazBoard } from './boardDocuments';
import { encodeTazBoard, TazVersion } from '../persistence/tazFormat';
import { createNewPanelInfo } from '../panel/panelModel';

jest.mock('@/components/dashboard/RangeChips', () => ({ __esModule: true, default: () => null }));
jest.mock('../panel/Panel', () => ({ __esModule: true, default: ({ panelInfo }: any) => <div data-testid="mock-panel" data-panel-key={panelInfo.key} data-stored-title={panelInfo.title}>{panelInfo.title}</div> }));
jest.mock('../panel/series/PanelSeriesEditor', () => ({ PanelSeriesEditor: ({ onSeriesListChange }: any) => <button onClick={() => onSeriesListChange([{ key: 's', table: 'T', sourceTagName: 'A', sourceColumns: { name: 'NAME', time: 'TIME', value: 'VALUE' } }])}>select series</button> }));

it('translates board actions while preserving unreadable panel data and error details', async () => {
    const raw = { title: 'Plant A', content: 'original' };
    const info: BoardInfo = { id: 'b1', type: 'taz', name: 'Plant', path: '', code: '', panels: [], boardTimeRange: { start: '', end: '' }, boardNumericRange: { start: '', end: '' }, savedCode: false, unreadablePanels: [{ index: 0, raw, error: 'Engine: bad setting' }] };
    render(<Board info={info} isActiveTab onSavedBoard={jest.fn()} onFileSaved={jest.fn()} rollupTableList={{}} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('button', { name: '도움말 열기' })).toBeInTheDocument();
        expect(screen.getByText(/Engine: bad setting/)).toBeInTheDocument();
        expect(raw).toEqual({ title: 'Plant A', content: 'original' });
        fireEvent.click(screen.getByTestId('delete-panel'));
        const dialog = screen.getByTestId('tag-analyzer-delete-panel-dialog');
        expect(within(dialog).getByText('이 패널을 삭제하시겠습니까?')).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates a locally detected broken panel without modifying saved panel data', async () => {
    const raw = { title: 'SQL panel', unknown: 'TQL' };
    const info = loadTazBoard({ version: TazVersion.V210, panels: [raw] }, 'b', 'board.taz', '/');
    render(<Board info={info} isActiveTab onSavedBoard={jest.fn()} onFileSaved={jest.fn()} rollupTableList={{}} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(/Tag Analyzer v2.1 패널 구조가 올바르지 않습니다/)).toBeInTheDocument();
        expect(encodeTazBoard(info).panels).toEqual([raw]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps user-editable panel titles verbatim across language changes', async () => {
    const saved = createNewPanelInfo([], 'New chart', 'Line');
    const info: BoardInfo = { id: 'b1', type: 'taz', name: 'Plant', path: '', code: '', panels: [saved], boardTimeRange: { start: '', end: '' }, boardNumericRange: { start: '', end: '' }, savedCode: false };
    const before = JSON.stringify(saved);
    render(<Board info={info} isActiveTab onSavedBoard={jest.fn()} onFileSaved={jest.fn()} rollupTableList={{}} />);
    try {
        fireEvent.click(screen.getByTestId('create-panel-button'));
        fireEvent.click(screen.getByRole('button', { name: 'select series' }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await act(async () => { await i18n.changeLanguage('ko'); });
        const panels = screen.getAllByTestId('mock-panel');
        expect(panels.map((panel) => panel.textContent)).toEqual(['New chart', 'New chart']);
        expect(panels.map((panel) => panel.getAttribute('data-stored-title'))).toEqual(['New chart', 'New chart']);
        expect(JSON.stringify(saved)).toBe(before);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('localizes board save notices at the UI boundary using live language and preserves raw server errors', async () => {
    let resolveSave!: (value: boolean) => void;
    let captureFailure: Parameters<typeof boardSave.saveBoardFile>[0]['onFailure'];
    jest.spyOn(boardSave, 'saveBoardFile').mockImplementation(async (options) => {
        captureFailure = options.onFailure;
        return new Promise<boolean>((resolve) => { resolveSave = resolve; });
    });
    const successSpy = jest.spyOn(Toast, 'success').mockImplementation(() => '');
    const errorSpy = jest.spyOn(Toast, 'error').mockImplementation(() => '');
    const info: BoardInfo = {
        id: 'b-save', type: 'taz', name: 'board.taz', path: '/', code: '', panels: [],
        boardTimeRange: { start: '', end: '' }, boardNumericRange: { start: '', end: '' }, savedCode: false,
    };
    render(
        <TabsTestRoot initialBoards={[info] as any} initialSelectedTab={info.id}>
            <Board info={info} isActiveTab onSavedBoard={jest.fn()} onFileSaved={jest.fn()} rollupTableList={{}} />
        </TabsTestRoot>,
    );
    try {
        fireEvent.click(screen.getByTestId('save-button'));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { resolveSave(true); });
        await waitFor(() => expect(successSpy).toHaveBeenCalledWith('TAZ 파일을 저장했습니다.', { content: expect.anything(), testId: 'tag-analyzer-save-success-toast' }));

        fireEvent.click(screen.getByTestId('save-button'));
        await act(async () => {
            captureFailure?.('Disk quota exceeded on /board.taz');
            resolveSave(false);
        });
        await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Disk quota exceeded on /board.taz'));

        const raw = 'The earlier file request is not confirmed. Save the draft to a different path.';
        fireEvent.click(screen.getByTestId('save-button'));
        await act(async () => {
            captureFailure?.(raw, { fallbackUsed: true, code: 'unconfirmed' });
            resolveSave(false);
        });
        await waitFor(() => expect(errorSpy).toHaveBeenLastCalledWith(
            '이전 저장 요청의 처리 결과를 확인할 수 없습니다. 초안을 다른 경로에 저장하세요.',
            expect.objectContaining({ content: expect.anything() }),
        ));
        fireEvent.click(screen.getByTestId('save-button'));
        await act(async () => {
            captureFailure?.(raw);
            resolveSave(false);
        });
        await waitFor(() => expect(errorSpy).toHaveBeenCalledWith(raw));

        fireEvent.click(screen.getByTestId('save-button'));
        await act(async () => { resolveSave(false); });
        await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('TAZ 파일을 저장하지 못했습니다. 다시 시도해 주세요.', { content: expect.anything() }));
    } finally {
        jest.restoreAllMocks();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
