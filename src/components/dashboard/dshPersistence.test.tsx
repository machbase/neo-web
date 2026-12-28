import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AxiosRequestConfig } from 'axios';
import { readFileSync } from 'node:fs';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import request from '@/api/core';
import { parseOpenedFile } from '@/components/newBoard/openFileContent';
import { createEmptyDshDocument } from '@/features/tabs/codecs/dshCodec';
import { saveBoardFile } from '@/utils/boardFileSave';
import { applyBoardSaveResult, getBoardSaveData } from '@/utils/boardSaveResult';
import { isBoardContentSaved } from '@/utils/boardSaveStatus';
import { rememberFileIdentity } from '@/utils/fileIdentity';
import Dashboard from './index';

jest.mock('@/api/core', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({
    fetchRollupVersion: async () => 'RECENT',
    getRollupTableList: async () => ({ tables: [], version: 'RECENT', db: 'MACHBASEDB' }),
    getTqlScripts: async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'ok' }),
}));
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => false }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('./createPanel/CreatePanel', () => () => null);
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));

const panel = { id: 'p1', type: 'Tql chart', h: 1, w: 6, x: 0, y: 0, timeRange: { refresh: 'Off' }, tqlInfo: { path: 'test.tql', params: [] } };
const values = [{ id: '1', type: 'CSV', value: 'A' }, { id: '2', type: 'CSV', value: 'B' }];
const variable = { id: 'v1', type: 'SELECT', label: 'Tag', key: '{{tag}}', use: values[0], valueList: values };
const dashboard = { ...createEmptyDshDocument(), title: 'Keep', panels: [panel], variables: [variable], extra: { rev: 3 } };
const board = {
    id: 'tab', type: 'dsh', name: 'file.dsh', path: '/', code: 'old', savedCode: false, isSaved: false,
    range_bgn: '', range_end: '', panels: [], sheet: [], shell: { id: 'dsh' }, dashboard,
};

const http = jest.mocked<(config: AxiosRequestConfig) => Promise<unknown>>(request);
beforeEach(() => {
    http.mockReset().mockResolvedValue({ success: true });
    rememberFileIdentity('/file.dsh', '/file.dsh');
});

function renderBoard(info = board) {
    render(
        <TabsTestRoot initialBoards={[info] as any}>
            <Dashboard pInfo={info} pWidth={1200} />
        </TabsTestRoot>
    );
}

it('posts only the document and compares against the same snapshot after a direct save', async () => {
    const legacy = { ...board, panelHeader: true, dashboard: { ...dashboard, id: 'tab', savedCode: 'old' } };
    const onSuccess = jest.fn();
    await saveBoardFile({ board: legacy, fileType: 'dsh', onSuccess, onUncertain: jest.fn() });
    expect(http).toHaveBeenCalledTimes(1);
    expect(http.mock.calls[0][0].data).toStrictEqual({ dashboard });
    const saved = applyBoardSaveResult(legacy, 'dsh', onSuccess.mock.calls[0][0]);
    expect(saved.savedCode).toBe(JSON.stringify(dashboard));
    expect(isBoardContentSaved(saved)).toBe(true);
    expect(isBoardContentSaved({ ...saved, dashboard: { ...dashboard, title: 'edited' } })).toBe(false);
});

it('auto-saves a duplicate without stripping either panel ID or leaking tab fields', async () => {
    renderBoard();
    fireEvent.click(await screen.findByTestId('menu-trigger'));
    fireEvent.click(screen.getByTestId('duplicate'));
    await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
    const posted = http.mock.calls[0][0].data;
    expect(posted).toStrictEqual({ dashboard: { ...dashboard, panels: [panel, { ...panel, id: expect.any(String) }] } });
    expect(posted.dashboard.panels[1].id).not.toBe(panel.id);
});

it('auto-saves the new variable value and keeps the rest of the dashboard intact', async () => {
    renderBoard();
    fireEvent.click(await screen.findByTestId('variables-toggle'));
    fireEvent.click(await screen.findByTestId('variable-v1'));
    fireEvent.click(screen.getByTestId('variable-option-B'));
    fireEvent.click(screen.getByTestId('variables-apply'));
    await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
    expect(http.mock.calls[0][0].data).toStrictEqual({ dashboard: { ...dashboard, variables: [{ ...variable, use: values[1] }] } });
});

it('reopens an h=1 panel without a header so the 30px row leaves 20px for the chart', async () => {
    const saved = getBoardSaveData({ ...board, panelHeader: true });
    const opened = parseOpenedFile('dsh', JSON.stringify(saved), board.name, board.id);
    if (!opened.ok || opened.mode !== 'replace') throw new Error('Expected a dashboard');
    renderBoard(opened.board as typeof board);
    expect(await screen.findByTestId('chart')).toHaveClass('chart-non-header');
    // jsdom has no layout engine. Check the grid size and the SCSS rules that determine the usable height.
    const rowHeight = parseFloat(screen.getByTestId('panel-p1').style.height);
    const wrapper = readFileSync(`${__dirname}/panels/Panel.scss`, 'utf8');
    expect(wrapper).toMatch(/\.panel-wrap\s*\{[^}]*border: t\.\$border-default;[^}]*padding: 4px;/);
    expect(readFileSync(`${__dirname}/../../design-system/tokens/_borders.scss`, 'utf8')).toContain('$border-default: solid 1px');
    expect(readFileSync(`${__dirname}/panels/chart/LineChart.scss`, 'utf8')).toMatch(/\.chart-non-header\s*\{\s*height: 100%/);
    expect(rowHeight - 2 * (4 + 1)).toBe(20);
});
