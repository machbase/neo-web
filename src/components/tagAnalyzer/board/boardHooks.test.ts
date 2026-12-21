import type { ResolvedRangeState } from '../panel/rangeControl/rangeControlModel';
import { act, renderHook } from '@testing-library/react';
import { createNewPanelInfo, type PanelInfo } from '../panel/panelModel';

import {
    createPanelSeriesDefinition,
    DEFAULT_PANEL_SERIES_SOURCE_COLUMNS,
    PanelSeriesCalculationMode,
} from '../seriesModel';
import type { BoardInfo } from './boardModel';
import { useBoardOverlapSelection } from './useBoardOverlapSelection';
import { useBoardState } from './useBoardState';

const PANEL_RANGE_STATE: ResolvedRangeState = {
    range: {
        mainRange: { start: 10, end: 20 },
        navigatorRange: { start: 0, end: 30 },
    },
    fullRange: { start: 0, end: 30 },
    navigatorRangeInput: { start: '', end: '' },
};

function createPanel(key = 'panel-a'): PanelInfo {
    return {
        ...createNewPanelInfo([], 'Panel', 'Line'),
        key,
        time: {
            rangeInput: { start: '', end: '' },
            useLastViewedRange: true,
            lastViewedRange: undefined,
        },
    };
}

function createBoard(panel = createPanel()): BoardInfo {
    return {
        id: 'board-a',
        type: 'taz',
        name: 'Board',
        path: '',
        code: '',
        panels: [panel],
        boardTimeRange: { start: 'first', end: 'last' },
        boardNumericRange: { start: '', end: '' },
        savedCode: false,
    };
}

describe('board runtime hooks', () => {
    it('assigns a stable document ID to a new tab with no document metadata yet', () => {
        const board = createBoard();
        const { result, rerender } = renderHook(({ info }) => useBoardState(info), { initialProps: { info: board } });
        const id = result.current.infoForSave.documentId;
        expect(id).toBeTruthy();
        expect(id).not.toBe(board.id);
        act(() => result.current.commands.applySaveResult({ ...board, name: 'copy.taz', path: '/', savedCode: 'saved' }));
        expect(result.current.infoForSave.documentId).toBe(id);
        rerender({ info: { ...board, id: 'another-tab' } });
        expect(result.current.infoForSave.documentId).not.toBe(id);
    });

    it('keeps the format floor with surviving error cards and drops it after removing the last one', () => {
        const board: BoardInfo = {
            ...createBoard(), versionFloor: '2.2.0',
            unreadablePanels: [{ index: 0, raw: null, error: 'a' }, { index: 2, raw: {}, error: 'b' }],
        };
        const { result } = renderHook(() => useBoardState(board));
        act(() => result.current.commands.removeUnreadablePanel(0));
        expect(result.current.infoForSave.versionFloor).toBe('2.2.0');
        expect(result.current.infoForSave.unreadablePanels).toEqual([board.unreadablePanels?.[1]]);
        act(() => result.current.commands.removeUnreadablePanel(2));
        expect(result.current.infoForSave.versionFloor).toBe('2.1.0');
        expect(board.unreadablePanels).toHaveLength(2);
    });

    it('keeps runtime panels and ranges when saved metadata arrives', () => {
        const board = createBoard();
        const { result } = renderHook(() => useBoardState(board));

        act(() => {
            result.current.commands.applyPanelInfo({
                ...board.panels[0],
                title: 'Runtime title',
            });
            result.current.commands.setPanelRange(
                'panel-a',
                PANEL_RANGE_STATE,
            );
        });
        act(() => {
            result.current.commands.applySaveResult({
                ...board,
                name: 'Saved board',
                path: '/saved',
                panels: [],
                boardTimeRange: { start: 'stale', end: 'stale' },
                savedCode: 'saved-code',
            });
        });

        expect(result.current.state.info).toMatchObject({
            name: 'Saved board',
            path: '/saved',
            savedCode: 'saved-code',
            boardTimeRange: board.boardTimeRange,
            panels: [{ key: 'panel-a', title: 'Runtime title' }],
        });
        expect(result.current.state.panelRanges['panel-a']).toBe(
            PANEL_RANGE_STATE,
        );
        expect(
            result.current.infoForSave.panels[0].time.lastViewedRange,
        ).toEqual(PANEL_RANGE_STATE.range);
    });

    it('opens overlap from the selected panel and its resolved range', () => {
        const panel = {
            ...createPanel(),
            isOverlapSelected: true,
            query: {
                tagSet: [
                    createPanelSeriesDefinition({
                        key: 'series-a',
                        table: 'DATA',
                        tagName: 'TAG',
                        calculationMode: PanelSeriesCalculationMode.Average,
                        columns: DEFAULT_PANEL_SERIES_SOURCE_COLUMNS,
                    }),
                ],
                intervalType: undefined,
            },
        };
        const onSelectionChange = jest.fn();
        const { result } = renderHook(() =>
            useBoardOverlapSelection(
                [panel],
                { 'panel-a': PANEL_RANGE_STATE },
                onSelectionChange,
            ),
        );

        expect(result.current.canOpenOverlapChart).toBe(true);
        act(() => result.current.openOverlapChart());
        expect(result.current.openSession).toMatchObject({
            panels: [{
                key: 'panel-a',
                title: 'Panel',
                visibleRange: PANEL_RANGE_STATE.range.mainRange,
                query: {
                    kind: 'calculated',
                    seriesList: panel.query.tagSet,
                    range: PANEL_RANGE_STATE.range.mainRange,
                    rowLimit: 333,
                    rollupTables: {},
                },
            }],
            isNumericXAxis: false,
        });
        expect(onSelectionChange).not.toHaveBeenCalled();
    });

    it('keeps commands stable and applies queued panel changes in order', () => {
        const board = createBoard();
        const { result, rerender } = renderHook(() => useBoardState(board));
        const commands = result.current.commands;
        const appendedPanel = createPanel('panel-b');

        act(() => {
            commands.setBoardRange('numeric', { start: '1', end: '2' });
            commands.appendPanel(appendedPanel);
            commands.setPanelOverlapSelected('panel-b', true);
            commands.setPanelRange('panel-b', PANEL_RANGE_STATE);
        });

        expect(result.current.state.info.boardNumericRange).toEqual({
            start: '1',
            end: '2',
        });
        expect(result.current.state.info.panels[1]).toMatchObject({
            key: 'panel-b',
            isOverlapSelected: true,
        });
        expect(result.current.state.panelRanges['panel-b']).toBe(
            PANEL_RANGE_STATE,
        );

        rerender();
        expect(result.current.commands).toBe(commands);

        act(() => commands.removePanel('panel-a'));
        expect(result.current.state.info.panels).toHaveLength(1);
        expect(result.current.state.info.panels[0].key).toBe('panel-b');
        expect(result.current.state.panelRanges).toEqual({
            'panel-b': PANEL_RANGE_STATE,
        });
    });

    it('reconciles incoming boards without leaking runtime state across IDs', () => {
        const board = { ...createBoard(), savedCode: 'saved-a' };
        const { result, rerender } = renderHook(
            ({ boardInfo }) => useBoardState(boardInfo),
            { initialProps: { boardInfo: board } },
        );

        act(() => {
            result.current.commands.setPanelOverlapSelected('panel-a', true);
            result.current.commands.setPanelRange(
                'panel-a',
                PANEL_RANGE_STATE,
            );
        });

        rerender({
            boardInfo: {
                ...board,
                savedCode: 'saved-b',
                panels: [{ ...board.panels[0], title: 'Incoming title' }],
            },
        });
        expect(result.current.state.info.panels[0]).toMatchObject({
            title: 'Incoming title',
            isOverlapSelected: true,
        });
        expect(result.current.state.panelRanges['panel-a']).toBe(
            PANEL_RANGE_STATE,
        );

        rerender({
            boardInfo: {
                ...createBoard(),
                id: 'board-b',
                savedCode: 'saved-c',
            },
        });
        expect(result.current.state.info.id).toBe('board-b');
        expect(result.current.state.info.panels[0].isOverlapSelected).toBe(
            false,
        );
        expect(result.current.state.panelRanges['panel-a']).toBeUndefined();
    });
});


it.each(['new snapshot', false])('keeps runtime edits when incoming saved metadata changes to %s', savedCode => {
    const board = createBoard();
    const hook = renderHook(({info}) => useBoardState(info), {initialProps:{info:board}});
    act(() => {
        hook.result.current.commands.setBoardRange('time',{start:'now-3h',end:'now'});
        hook.result.current.commands.applyPanelInfo({...board.panels[0],title:'NEW EDIT'});
        hook.result.current.commands.setPanelRange('panel-a',PANEL_RANGE_STATE);
    });
    hook.rerender({info:{...board,savedCode} as BoardInfo});
    expect(hook.result.current.state.info.boardTimeRange).toEqual({start:'now-3h',end:'now'});
    expect(hook.result.current.state.info.panels[0].title).toBe('NEW EDIT');
    expect(hook.result.current.state.panelRanges['panel-a']).toBe(PANEL_RANGE_STATE);
    expect(hook.result.current.state.info.savedCode).toBe(savedCode);
});
