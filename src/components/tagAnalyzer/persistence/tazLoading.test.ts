import { createNewPanelInfo, type PanelInfo } from '../panel/panelModel';
import { PanelSeriesCalculationMode, type PanelSeriesDefinition } from '../seriesModel';
import { loadTazBoard as loadBoardDocument, saveTazBoard as saveBoardDocument } from '../board/boardDocuments';
import { isTazBoardSaved, loadTazBoard, saveTazBoard } from './tazDocumentService';
import { tazFileApi } from './tazFileApi';
import { encodeTazBoard } from './tazFormat';
import * as tazFormat from './tazFormat';
import { parseTazDocument } from './tazMigrations';
import * as tazCodec from '@/features/tabs/codecs/tazCodec';
import { createTazBoardFromTimeRange } from '../board/boardModel';

const TIME_SERIES: PanelSeriesDefinition = {
    key: 'time-series', table: 'TAG', sourceTagName: 'TAG_A', alias: 'Tag A',
    calculationMode: PanelSeriesCalculationMode.Average,
    useSecondaryAxis: false, id: undefined, useRollupTable: false,
    sourceColumns: { name: 'NAME', time: 'TIME', value: 'VALUE', timeType: 6, timeBaseTime: true },
};
const NUMERIC_SERIES: PanelSeriesDefinition = {
    ...TIME_SERIES,
    key: 'numeric-series',
    sourceColumns: { ...TIME_SERIES.sourceColumns, time: 'ODOMETER', timeType: 4 },
};
const LEGACY_NUMERIC_RANGE = {
    start: { kind: 'numeric_data_start', value: -12 },
    end: { kind: 'numeric_data_end', value: -5 },
};

function createV200NumericPanel() {
    const axis = {
        valueRange: { min: undefined, max: undefined },
        rawDataValueRange: { min: undefined, max: undefined },
        upperControlLimit: { enabled: false, value: 0 },
        lowerControlLimit: { enabled: false, value: 0 },
    };
    return {
        meta: { panelKey: 'numeric-panel', chartTitle: 'Distance' },
        data: { seriesList: [{
            seriesKey: NUMERIC_SERIES.key,
            tableName: NUMERIC_SERIES.table,
            sourceTagName: NUMERIC_SERIES.sourceTagName,
            alias: NUMERIC_SERIES.alias,
            calculationMode: 'avg',
            sourceColumns: {
                nameColumn: 'NAME', timeColumn: 'ODOMETER', valueColumn: 'VALUE',
                timeType: 4, timeBaseTime: true,
            },
        }] },
        toolbar: { isRaw: false },
        time: { rangeConfig: LEGACY_NUMERIC_RANGE },
        axes: { xAxis: {}, leftYAxis: axis, rightYAxis: axis },
        display: { chartType: 'Line' },
    };
}

function createV204NumericPanel() {
    const axis = {
        zero_base: false, show_tickline: true,
        value_range: { min: undefined, max: undefined },
        raw_data_value_range: { min: undefined, max: undefined },
        upper_control_limit: { enabled: false, value: 0 },
        lower_control_limit: { enabled: false, value: 0 },
    };
    return {
        general: {
            chart_title: 'Distance', use_zoom: true, use_last_viewed_range: false,
            is_raw: false, use_normalize: false,
        },
        data: { index_key: 'numeric-panel', tag_set: [NUMERIC_SERIES] },
        time: { range_config: LEGACY_NUMERIC_RANGE },
        axes: {
            x_axis: { show_tickline: true, calculated_data_pixels_per_tick: 3 },
            left_y_axis: axis, right_y_axis: axis, right_y_axis_enabled: false,
        },
        display: {
            show_legend: true, chart_type: 'Line', show_point: true,
            point_radius: 0, fill: 0, stroke: 1,
        },
    };
}

function encodePanels(panels: PanelInfo[]) {
    return encodeTazBoard({
        id: 'persisted-id', type: 'taz', name: 'original.taz', path: '/original/',
        code: '', savedCode: false, panels,
        boardTimeRange: { start: 'now-1h', end: 'now' },
        boardNumericRange: { start: 'first+10', end: 'last-5' },
    });
}

afterEach(() => jest.restoreAllMocks());

describe('public TAZ loading and reconstruction', () => {
    it.each([
        ['2.0.0', createV200NumericPanel],
        ['2.0.4', createV204NumericPanel],
    ] as const)('decodes numeric range expressions after identifying the %s panel axis', (version, createPanel) => {
        const loaded = loadTazBoard({ version, panels: [createPanel()] }, 'opened-id', 'distance.taz', '/work/');

        expect(loaded.panels[0].time.rangeInput).toEqual({ start: 'first+12', end: 'last-5' });
        expect(loaded.panels[0].query.tagSet[0]).toMatchObject({
            key: 'numeric-series', calculationMode: 'AVG',
            sourceColumns: { time: 'ODOMETER', timeType: 4, timeBaseTime: true },
        });
        expect(loaded.version).toBe(version);
        expect(loaded.loadWarning).toEqual({ code: 'outdated-format', params: { version } });
        expect(loaded.savedCode).not.toContain('loadWarning');
        expect(isTazBoardSaved(loaded)).toBe(true);
    });

    it('loads time and numeric panels while keeping file identity separate from the tab', () => {
        const timePanel = createNewPanelInfo([TIME_SERIES], 'Time', 'Line');
        timePanel.time.rangeInput = { start: 'first+1h', end: 'last-1h' };
        timePanel.time.navigatorRangeInput = { start: 'first', end: 'last' };
        const numericPanel = createNewPanelInfo([NUMERIC_SERIES], 'Distance', 'Line');
        numericPanel.time.rangeInput = { start: 'FIRST + 1e1', end: 'last - .25e+2' };
        numericPanel.time.navigatorRangeInput = { start: 'first-10', end: 'last+10' };
        const document = { ...encodePanels([timePanel, numericPanel]), code: 'persisted transient code' };

        const loaded = loadTazBoard(document, 'opened-id', 'opened.taz', '/work/');

        expect(loaded).toMatchObject({
            id: 'opened-id', documentId: 'persisted-id', name: 'opened.taz', path: '/work/', type: 'taz', code: '',
            version: '2.1.0',
            boardTimeRange: { start: 'now-1h', end: 'now' },
            boardNumericRange: { start: 'first+10', end: 'last-5' },
        });
        expect(loaded.loadWarning).toBeUndefined();
        expect(loaded.panels.map(({ title, time }) => ({ title, time }))).toEqual([
            { title: 'Time', time: timePanel.time },
            { title: 'Distance', time: numericPanel.time },
        ]);
        expect(loaded.panels.map(({ query }) => query.tagSet[0].sourceColumns.timeType)).toEqual([6, 4]);
        expect(isTazBoardSaved(loaded)).toBe(true);
        expect(document.code).toBe('persisted transient code');
    });

    it('snapshots repaired panel keys on load and upgrades an older Board only after saving', async () => {
        const panel = createV204NumericPanel();
        const panels = [panel, { ...panel }, { ...panel, data: { ...panel.data, index_key: '' } }];
        const loaded = loadTazBoard({ version: '2.0.4', panels }, 'opened-id', 'repaired.taz', '/work/');
        const keys = loaded.panels.map(({ key }) => key);

        expect(keys[0]).toBe('numeric-panel');
        expect(new Set(keys).size).toBe(3);
        expect(keys.every((key) => key.trim().length > 0)).toBe(true);
        expect(panels.map(({ data }) => data.index_key)).toEqual(['numeric-panel', 'numeric-panel', '']);
        expect(loaded.version).toBe('2.0.4');
        expect(loaded.loadWarning).toEqual({ code: 'outdated-format', params: { version: '2.0.4' } });
        expect(isTazBoardSaved(loaded)).toBe(true);
        expect(isTazBoardSaved({
            ...loaded,
            panels: loaded.panels.map((item, index) => index === 0 ? { ...item, title: 'Edited' } : item),
        })).toBe(false);

        const saveFile = jest.spyOn(tazFileApi, 'saveTazFile').mockResolvedValue(true);
        const saved = await saveTazBoard(loaded);

        expect(saved).toBeDefined();
        expect(saved?.version).toBe('2.1.0');
        expect(saved?.loadWarning).toBeUndefined();
        expect(saved?.panels.map(({ key }) => key)).toEqual(keys);
        expect(isTazBoardSaved(saved!)).toBe(true);
        expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({
            directoryPath: '/work/', fileName: 'repaired.taz',
            payload: expect.objectContaining({ version: '2.1.0' }),
        }));
        const reopened = loadTazBoard(saveFile.mock.calls[0][0].payload, 'reopened-id', 'repaired.taz', '/work/');
        expect(reopened.panels.map(({ key }) => key)).toEqual(keys);
        expect(reopened.loadWarning).toBeUndefined();
        expect(isTazBoardSaved(reopened)).toBe(true);
        expect(loaded.version).toBe('2.0.4');
        expect(loaded.loadWarning).toEqual({ code: 'outdated-format', params: { version: '2.0.4' } });
    });
});

describe('Board document lifecycle', () => {
    it('preserves the same file ID and encoded bytes across Save As copies and tab changes', async () => {
        const file = encodePanels([createNewPanelInfo([], 'Keep', 'Line')]);
        const original = loadTazBoard(file, 'tab-a', 'a.taz', '/');
        const write = jest.spyOn(tazFileApi, 'saveTazFile').mockResolvedValue(true);
        const copy = await saveTazBoard({ ...original, name: 'b.TAZ', path: '/reports/' });
        const reopened = loadTazBoard(write.mock.calls[0][0].payload, 'tab-c', 'b.TAZ', '/reports/');
        const second = await saveTazBoard({ ...reopened, name: 'c.taz' });

        expect(copy).toMatchObject({ id: 'tab-a', documentId: 'persisted-id', name: 'b.TAZ', path: '/reports/' });
        expect(second).toMatchObject({ id: 'tab-c', documentId: 'persisted-id', name: 'c.taz' });
        expect(original).toMatchObject({ id: 'tab-a', name: 'a.taz', path: '/' });
        expect(write.mock.calls.map(([request]) => JSON.stringify(request.payload))).toEqual([original.savedCode, original.savedCode]);
        expect(copy?.savedCode).toBe(original.savedCode);
        expect(second?.savedCode).toBe(original.savedCode);
        const sameContent = { ...original, id: 'tab-d', documentId: 'unrelated-id' };
        expect(isTazBoardSaved(sameContent)).toBe(true);
        expect(isTazBoardSaved({ ...original, savedCode: JSON.stringify(original.panels) })).toBe(false);
    });

    it('assigns independent IDs to new boards and old files missing an ID', () => {
        const makeNew = () => createTazBoardFromTimeRange({
            id: 'tab', name: 'new.taz', path: '', chartTitle: 'Chart', seriesList: [],
            timeRange: { start: '', end: '' },
        });
        const boards = [makeNew(), makeNew(), loadTazBoard({ id: ' ', panels: [] }, 'tab', 'old.taz', '/')];
        const ids = boards.map(board => board.documentId);
        expect(ids.every(id => id && id.trim() && id !== 'tab')).toBe(true);
        expect(new Set(ids).size).toBe(boards.length);
        expect(encodeTazBoard(boards[0]).id).toBe(ids[0]);
    });

    it('ignores recovery metadata and editor fields supplied by a file', () => {
        const file = {
            ...encodePanels([]), documentId: 'spoof', versionFloor: '2.2.0',
            unreadablePanels: [{ index: 0, raw: 'injected' }], hasUnsavedTazChanges: true,
        };
        const parsed = parseTazDocument(file);
        expect(parsed.unreadablePanels ?? []).toEqual([]);
        expect(parsed).not.toHaveProperty('versionFloor', '2.2.0');
        const board = loadTazBoard(file, 'tab', 'mine.taz', '/');
        expect(board).not.toHaveProperty('hasUnsavedTazChanges');
        expect(board).toMatchObject({ documentId: 'persisted-id', versionFloor: '2.1.0', unreadablePanels: [] });
        expect(JSON.parse(String(board.savedCode))).toEqual(encodePanels([]));
    });

    it('compares damaged slots as encoded data and keeps 2.2.0 until the last damaged slot is gone', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const write = jest.spyOn(tazFileApi, 'saveTazFile').mockResolvedValue(true);
        const good = encodePanels([createNewPanelInfo([], 'Keep', 'Line')]).panels[0];
        const damaged = { time: { raw: 7 } };
        const file = { ...encodePanels([]), version: '2.2.0', panels: [[], good, damaged] };
        const input = { ...file, unreadablePanels: [], versionFloor: '2.1.0' };
        expect(parseTazDocument(input)).toMatchObject({
            versionFloor: '2.2.0', unreadablePanels: [{ index: 0, raw: [] }, { index: 2, raw: damaged }],
        });
        const board = loadTazBoard(input, 'tab', 'a.taz', '/');
        expect(isTazBoardSaved(board)).toBe(true);
        expect(board).toMatchObject({ versionFloor: '2.2.0' });
        expect(isTazBoardSaved({ ...board, savedCode: JSON.stringify({ ...file, panels: [{}, good, damaged] }) })).toBe(false);
        const saved = await saveTazBoard(board);
        expect(write.mock.calls[0][0].payload).toEqual(JSON.parse(JSON.stringify(file)));
        expect(saved?.version).toBe('2.2.0');
        const partial = await saveTazBoard({ ...board, unreadablePanels: board.unreadablePanels?.slice(1) });
        expect(partial).toMatchObject({ versionFloor: '2.2.0', version: '2.2.0' });
        expect(write.mock.calls[1][0].payload).toMatchObject({ panels: [{ title: 'Keep' }, damaged] });
        const clean = await saveTazBoard({ ...board, unreadablePanels: [] });
        expect(clean).toMatchObject({ version: '2.1.0', versionFloor: '2.1.0' });
        expect(write.mock.calls[2][0].payload).toMatchObject({ version: '2.1.0', panels: [{ title: 'Keep' }] });
    });

    it('saves edited markup and view ranges to a new destination and reopens through the existing facade', async () => {
        const panel = createNewPanelInfo([TIME_SERIES], 'Original', 'Line');
        panel.time = {
            rangeInput: { start: 'first', end: 'last' },
            navigatorRangeInput: { start: 'first', end: 'last' },
            useLastViewedRange: true,
            lastViewedRange: {
                mainRange: { start: 20, end: 40 },
                navigatorRange: { start: 10, end: 50 },
            },
        };
        panel.highlights = [{
            text: 'Window', timeRange: { start: 20, end: 40 },
            fillColor: '#112233', textColor: '#445566',
        }];
        panel.annotations = [{
            text: 'Peak', seriesKey: TIME_SERIES.key, timeRange: { start: 30, end: 30 },
            fillColor: '#abcdef', textColor: '#123456', clip: true,
        }];
        const opened = loadBoardDocument(encodePanels([panel]), 'opened-id', 'original.taz', '/original/');
        expect(opened.panels[0]).toMatchObject({
            time: panel.time, highlights: panel.highlights, annotations: panel.annotations,
            isOverlapSelected: false,
        });
        const edited = {
            ...opened,
            name: 'copy.taz', path: '/reports/', code: 'transient editor code',
            panels: opened.panels.map((item) => ({ ...item, title: 'Edited', isOverlapSelected: true })),
        };
        const original = JSON.stringify(edited);
        const writeFile = jest.spyOn(tazFileApi, 'saveTazFile').mockResolvedValue(true);

        const saved = await saveBoardDocument(edited);

        expect(saved).toBeDefined();
        expect(saved?.code).toBe('');
        expect(isTazBoardSaved(saved!)).toBe(true);
        expect(writeFile).toHaveBeenCalledTimes(1);
        const request = writeFile.mock.calls[0][0];
        expect(request).toMatchObject({
            directoryPath: '/reports/', fileName: 'copy.taz',
            payload: {
                version: '2.1.0',
                panels: [{
                    title: 'Edited',
                    timeRange: { start: 'first', end: 'last', useLastViewedRange: true },
                    highlights: [{ text: 'Window', timeRange: { startTime: 20, endTime: 40 } }],
                    annotations: [{ text: 'Peak', seriesKey: TIME_SERIES.key, timeRange: { startTime: 30, endTime: 30 }, clip: true }],
                }],
            },
        });
        expect(request.payload).not.toHaveProperty('savedCode');
        expect(request.payload).not.toHaveProperty('panels.0.isOverlapSelected');
        expect(JSON.stringify(edited)).toBe(original);

        const reopened = loadTazBoard(request.payload, 'reopened-id', 'copy.taz', '/reports/');
        expect(reopened.panels[0]).toMatchObject({
            title: 'Edited', time: panel.time, highlights: panel.highlights,
            annotations: panel.annotations, isOverlapSelected: false,
        });
        expect(isTazBoardSaved(reopened)).toBe(true);
    });

    it.each(['rejected', 'unsuccessful'])('returns undefined for a %s write without upgrading or mutating the board', async (outcome) => {
        const board = loadTazBoard({ version: '2.0.4', panels: [createV204NumericPanel()] }, 'opened-id', 'original.taz', '/original/');
        board.code = 'unsaved editor code';
        const original = JSON.stringify(board);
        const writeFile = jest.spyOn(tazFileApi, 'saveTazFile');
        if (outcome === 'rejected') writeFile.mockRejectedValue(new Error('Write failed'));
        else writeFile.mockResolvedValue(false);

        await expect(saveBoardDocument(board)).resolves.toBeUndefined();

        expect(writeFile).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(board)).toBe(original);
        expect(board.version).toBe('2.0.4');
        expect(board.loadWarning).toEqual({ code: 'outdated-format', params: { version: '2.0.4' } });
    });

    it('returns undefined without writing or mutating when serialization fails', async () => {
        const board = loadTazBoard(encodePanels([]), 'opened-id', 'original.taz', '/original/');
        const original = JSON.stringify(board);
        const writeFile = jest.spyOn(tazFileApi, 'saveTazFile');
        jest.spyOn(tazFormat, 'encodeTazBoard').mockImplementation(() => { throw new Error('Cannot serialize board'); });

        await expect(saveBoardDocument(board)).resolves.toBeUndefined();

        expect(writeFile).not.toHaveBeenCalled();
        expect(JSON.stringify(board)).toBe(original);
    });

    it('stops before saveTazFile if the document codec fails', async () => {
        const board = loadTazBoard(encodePanels([]), 'tab', 'a.taz', '/');
        const original = structuredClone(board);
        const write = jest.spyOn(tazFileApi, 'saveTazFile').mockResolvedValue(true);
        jest.spyOn(tazCodec, 'encodeTaz').mockImplementation(() => { throw new Error('Cannot encode'); });
        await expect(saveTazBoard(board)).resolves.toBeUndefined();
        expect(write).not.toHaveBeenCalled();
        expect(board).toEqual(original);
    });
});
