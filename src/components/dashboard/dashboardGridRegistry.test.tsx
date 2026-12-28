import { decodeDsh, encodeDsh } from '@/features/tabs/codecs/dshCodec';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Dashboard from './index';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { useTabBoards } from '@/features/tabs/runtime';
import { requestRegistry } from '@/extensions/registryQuery';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { notifyRegistryChange } from '@/extensions/registryChanges';

jest.mock('./panels/Panel', () => ({ pPanelInfo, onRemovePanel }: any) => {
    const { useBoardTime } = jest.requireActual('@machbase/neo-web');
    const range = useBoardTime();
    return pPanelInfo.id === 'clock' ? <output>{JSON.stringify(range)}</output>
        : <button onClick={() => onRemovePanel(pPanelInfo.id)}>Remove {pPanelInfo.id}</button>;
});
jest.mock('./createPanel/CreatePanel', () => () => null);
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => false }));
jest.mock('@/api/repository/machiot', () => ({ fetchRollupVersion: async () => 'RECENT', getRollupTableList: jest.fn(async () => ({ tables: [], version: 'RECENT', db: 'MACHBASEDB' })), fetchBlockTimeMinMax: jest.fn() }));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn() }));
let mockGrid: any;
jest.mock('react-grid-layout', () => ({ __esModule: true, default: (props: any) => {
    const Grid = jest.requireActual('react-grid-layout');
    const { layout, onDragStop, onResizeStop } = props;
    const move = (id: string, stop: typeof onDragStop) => {
        const next = layout.map((item: any) => ({ ...item, i: item.id, x: item.id === id ? 5 : item.x, y: 0, w: item.id === id ? 8 : item.w }));
        stop(next, layout.find((item: any) => item.id === id), next.find((item: any) => item.id === id));
    };
    return <><Grid {...props} ref={(grid: any) => { mockGrid = grid; }} /><button onClick={() => move('ordinary', onDragStop)}>Drag neighbor</button>
        <button onClick={() => move('new', onResizeStop)}>Resize published panel</button></>;
} }));

async function renderLayout(panels: readonly unknown[]) {
    const board = { id: 'grid', type: 'dsh', name: 'grid.dsh', path: '', dashboard: { panels, timeRange: { refresh: 'Off' }, variables: [] } };
    function Board() {
        const current = useTabBoards()[0];
        return <><output data-testid="saved-layout">{JSON.stringify(current.dashboard.panels)}</output><Dashboard pInfo={current} pWidth={1450} /></>;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><Board /></TabsTestRoot>);
    await screen.findByText('Drag neighbor');
    return () => JSON.parse(screen.getByTestId('saved-layout').textContent!);
}

function notesResponse() {
    const record = { apiVersion: 1, published: true, assets: { './note.mjs': '/public/.neo-extensions-assets/notes/note.' + 'a'.repeat(64) + '.mjs' },
        features: { dashboard: { panels: [{ panelType: 'note', label: 'Note', module: './note.mjs' }] } }, previousAssets: [] };
    return { success: true, data: { rows: [JSON.stringify({ marker: REGISTRY_COMPLETION, ok: true,
        entries: [{ installName: 'notes', record }], diagnostics: [] })] } };
}

function publishNotes() {
    jest.mocked(requestRegistry).mockResolvedValueOnce(notesResponse());
}

test('the grid can push a published extension without saved coordinates out of the way', async () => {
    const pending = { id: 'A', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    const neighbor = { id: 'B', type: 'Line', x: 7, y: 0, w: 7, h: 7 };
    publishNotes();
    const read = await renderLayout([pending, neighbor]);
    await waitFor(() => expect(mockGrid.state.layout[0].static).toBe(false));
    act(() => mockGrid.onDragStart('B', 7, 0, {}));
    act(() => mockGrid.onDragStop('B', 7, 0, {}));
    expect(read()).toEqual([pending, neighbor]);
    act(() => mockGrid.onDragStart('B', 7, 0, {}));
    act(() => mockGrid.onDrag('B', 0, 0, {}));
    act(() => mockGrid.onDragStop('B', 0, 0, {}));
    expect(read()).toEqual([{ ...pending, x: 0, y: 7, w: 7, h: 7 }, { ...neighbor, x: 0 }]);
});

test('a published extension already below its neighbor keeps that row after an overlapping drag', async () => {
    const original = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const unplaced = { id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    publishNotes();
    const read = await renderLayout([original, unplaced]);
    await waitFor(() => expect(mockGrid.state.layout[1].static).toBe(false));
    expect(mockGrid.state.layout[1].y).toBe(7);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDragStop('A', 0, 0, {}));
    expect(read()).toEqual([original, unplaced]);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 0, {}));
    act(() => mockGrid.onDragStop('A', 3, 0, {}));
    expect(read()).toEqual([{ ...original, x: 3 }, { ...unplaced, x: 0, y: 7, w: 7, h: 7 }]);
    expect(mockGrid.state.layout.map(({ y }: { y: number }) => y)).toEqual([0, 7]);
});

test.each(['B', 'D'])('a published extension stays below a duplicate when dragging %s', async id => {
    const a = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const b = { ...a, id: 'B' };
    const c = { id: 'C', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    const d = { ...a, id: 'D', x: 16 };
    publishNotes();
    const read = await renderLayout([a, b, c, d]);
    await waitFor(() => expect(mockGrid.state.layout[2].static).toBe(false));
    const rows = () => mockGrid.state.layout.map(({ y }: { y: number }) => y);
    expect(rows()).toEqual([0, 7, 14, 0]);
    const [x, y] = id === 'B' ? [0, 7] : [16, 0];
    act(() => mockGrid.onDragStart(id, x, y, {}));
    act(() => mockGrid.onDrag(id, x + 3, y, {}));
    act(() => mockGrid.onDragStop(id, x + 3, y, {}));
    expect(read()).toEqual([a, { ...b, x: id === 'B' ? 3 : 0, y: 7 }, { ...c, x: 0, y: 14, w: 7, h: 7 }, { ...d, x: id === 'D' ? 19 : 16 }]);
    expect(rows()).toEqual([0, 7, 14, 0]);
});

test('moving back to the saved row also commits the fallback neighbor that pushed the panel down', async () => {
    const left = { id: 'A', type: 'Line', x: 0, y: 0, w: 4, h: 7 };
    const right = { ...left, id: 'B', x: 4, w: 9 };
    const note = { id: 'C', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    publishNotes();
    const read = await renderLayout([left, right, note]);
    await waitFor(() => expect(mockGrid.state.layout[2].static).toBe(false));
    const rows = () => mockGrid.state.layout.map(({ y }: { y: number }) => y);
    expect(rows()).toEqual([0, 14, 7]);
    act(() => mockGrid.onDragStart('B', 4, 14, {}));
    act(() => mockGrid.onDrag('B', 4, 0, {}));
    act(() => mockGrid.onDragStop('B', 4, 0, {}));
    expect(rows()).toEqual([0, 0, 7]);
    expect(read()).toEqual([left, right, { ...note, x: 0, y: 7, w: 7, h: 7 }]);
});

test('vacating a row keeps the drag order when only the extension height was omitted', async () => {
    const charts = [[10, 4, 9, 4], [0, 0, 7, 7], [0, 7, 4, 7], [10, 0, 4, 4], [4, 0, 9, 7]]
        .map(([x, y, w, h], index) => ({ id: 'ABCDE'[index], type: 'Line', x, y, w, h }));
    const note = { id: 'F', type: 'Extension', x: 0, y: 4, w: 7, extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    publishNotes();
    const read = await renderLayout([...charts, note]);
    await waitFor(() => expect(mockGrid.state.layout[5].static).toBe(false));
    expect(mockGrid.state.layout[4]).toMatchObject({ x: 4, y: 7 });
    act(() => mockGrid.onDragStart('E', 4, 7, {}));
    act(() => mockGrid.onDrag('E', 7, 0, {}));
    act(() => mockGrid.onDragStop('E', 7, 0, {}));
    expect(mockGrid.state.layout.map(({ y }: { y: number }) => y)).toEqual([11, 0, 7, 7, 0, 14]);
    expect(read()[5]).toEqual({ ...note, y: 14, h: 7 });
});

test('dragging a distant panel does not fill in an unrelated extension’s missing coordinates', async () => {
    const original = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const unplaced = { id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: {} } };
    const distant = { ...original, id: 'C', x: 16 };
    publishNotes();
    const read = await renderLayout([original, unplaced, distant]);
    await waitFor(() => expect(mockGrid.state.layout[1].static).toBe(false));
    act(() => mockGrid.onDragStart('C', 16, 0, {}));
    act(() => mockGrid.onDrag('C', 19, 0, {}));
    act(() => mockGrid.onDragStop('C', 19, 0, {}));
    expect(read()).toEqual([original, unplaced, { ...distant, x: 19 }]);
});

test('a partially overlapping drag of the original keeps a duplicate below it when reopened', async () => {
    const original = { id: 'A', type: 'Line', x: 0, y: 0, w: 17, h: 7 };
    const copy = { ...original, id: 'B' };
    const read = await renderLayout([original, copy]);
    expect(mockGrid.state.layout[1].y).toBe(7);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDragStop('A', 0, 0, {}));
    expect(read()).toEqual([original, copy]);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 0, {}));
    act(() => mockGrid.onDragStop('A', 3, 0, {}));
    expect(read()).toEqual([{ ...original, x: 3 }, { ...copy, y: 7 }]);
    expect(mockGrid.state.layout.map(({ y }: { y: number }) => y)).toEqual([0, 7]);
});

test('dragging back to the starting cell can change the final compacted layout', async () => {
    const a = { id: 'A', type: 'Line', x: 9, y: 6, w: 9, h: 3 };
    const b = { id: 'B', type: 'Line', x: 0, y: 0, w: 6, h: 3 };
    const c = { id: 'C', type: 'Line', x: 6, y: 0, w: 6, h: 6 };
    const read = await renderLayout([a, b, c]);
    act(() => mockGrid.onDragStart('A', 9, 6, {}));
    act(() => mockGrid.onDrag('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 9, 6, {}));
    act(() => mockGrid.onDragStop('A', 9, 6, {}));
    expect(read()).toEqual([{ ...a, y: 0 }, b, { ...c, y: 3 }]);
});

test.each([false, true])('a drag before the first registry result keeps the displayed order after unlocking (initial error %s)', async failed => {
    const chart = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const note = { ...chart, id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    jest.mocked(requestRegistry).mockImplementationOnce(async () => {
        await pending;
        if (failed) throw Error('offline');
        return notesResponse();
    });
    if (failed) publishNotes();
    const read = await renderLayout([chart, note]);
    if (failed) await act(async () => release());
    const rows = () => mockGrid.state.layout.map(({ y }: { y: number }) => y);
    expect(mockGrid.state.layout[1].static).toBe(true);
    expect(rows()).toEqual([0, 7]);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 0, {}));
    act(() => mockGrid.onDragStop('A', 3, 0, {}));
    expect(rows()).toEqual([0, 7]);
    await act(async () => { if (failed) notifyRegistryChange('publish'); else release(); });
    await waitFor(() => expect(mockGrid.state.layout[1].static).toBe(false));
    expect(rows()).toEqual([0, 7]);
    expect(read()).toEqual([{ ...chart, x: 3 }, { ...note, y: 7 }]);
});

test.each([false, true])('saving before registry confirmation preserves the original overlapping extension (published %s)', async published => {
    const chart = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const note = { ...chart, id: 'B', type: 'Extension', extension: {
        installName: 'notes', typeId: published ? 'note' : 'gone', settings: { text: 'keep' },
    } };
    let release!: () => void;
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(notesResponse()); }));
    const read = await renderLayout([chart, note]);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 0, {}));
    act(() => mockGrid.onDragStop('A', 3, 0, {}));
    const saved = encodeDsh({ panels: read(), variables: [], timeRange: { refresh: 'Off' } } as any);
    await act(async () => release());
    expect(decodeDsh(saved).document.panels[1]).toEqual(note);
    expect(read()).toEqual([{ ...chart, x: 3 }, published ? { ...note, y: 7 } : note]);
});

test('a second drag frees a pending overlap before the extension is published', async () => {
    const a = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const b = { ...a, id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    let release!: () => void;
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(notesResponse()); }));
    const read = await renderLayout([a, b]);
    for (const [from, to] of [[0, 3], [3, 10]]) {
        act(() => mockGrid.onDragStart('A', from, 0, {}));
        act(() => mockGrid.onDrag('A', to, 0, {}));
        act(() => mockGrid.onDragStop('A', to, 0, {}));
    }
    await act(async () => release());
    expect(read()).toEqual([{ ...a, x: 10 }, b]);
});

test('deleting the overlapping chart before discovery restores the extension’s original row', async () => {
    const a = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const b = { ...a, id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    let release!: () => void;
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(notesResponse()); }));
    const read = await renderLayout([a, b]);
    expect(mockGrid.state.layout[1]).toMatchObject({ y: 7, static: true });
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 0, {}));
    act(() => mockGrid.onDragStop('A', 3, 0, {}));
    expect(read()).toEqual([{ ...a, x: 3 }, b]);
    expect(mockGrid.props.layout[1].y).toBe(7);
    fireEvent.click(screen.getByText('Remove A'));
    expect(read()).toEqual([b]);
    expect(mockGrid.state.layout[0]).toMatchObject({ i: 'B', y: 0, static: true });
    await act(async () => release());
    await waitFor(() => expect(mockGrid.state.layout[0].static).toBe(false));
    expect(read()).toEqual([b]);
    const file = encodeDsh({ panels: read(), variables: [], timeRange: { refresh: 'Off' } } as any);
    expect(decodeDsh(file).document.panels).toEqual([b]);
});

test('removing one chart invalidates only its own pending row across multiple drags', async () => {
    const a = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const b = { ...a, id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { text: 'keep' } } };
    const c = { ...a, id: 'C', x: 16 };
    const d = { ...b, id: 'D', x: 16 };
    // This chart touches B from below but neither drag moved it.
    const untouched = { ...a, id: 'E', y: 14 };
    let release!: () => void;
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(notesResponse()); }));
    const read = await renderLayout([a, b, c, d, untouched]);
    for (const chart of [a, c]) {
        act(() => mockGrid.onDragStart(chart.id, chart.x, 0, {}));
        act(() => mockGrid.onDrag(chart.id, chart.x + 3, 0, {}));
        act(() => mockGrid.onDragStop(chart.id, chart.x + 3, 0, {}));
    }
    fireEvent.click(screen.getByText('Remove A'));
    expect(read()).toEqual([b, { ...c, x: 19 }, d, untouched]);
    await act(async () => release());
    await waitFor(() => expect(mockGrid.state.layout[2].static).toBe(false));
    expect(read()).toEqual([b, { ...c, x: 19 }, { ...d, y: 7 }, untouched]);
});

test.each(['early', 'late', 'between drags'])('vacating a cell preserves the withdrawn panel when the registry resolves %s', async timing => {
    const chart = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const note = { ...chart, id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'gone', settings: { text: 'keep' } } };
    let release!: () => void;
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(notesResponse()); }));
    const read = await renderLayout([chart, note]);
    if (timing === 'early') await act(async () => release());
    expect(mockGrid.state.layout[1]).toMatchObject({ y: 7, static: true });
    if (timing === 'between drags') {
        act(() => mockGrid.onDragStart('A', 0, 0, {}));
        act(() => mockGrid.onDrag('A', 3, 0, {}));
        act(() => mockGrid.onDragStop('A', 3, 0, {}));
        await act(async () => release());
        expect(read()[1]).toEqual(note);
    }
    act(() => mockGrid.onDragStart('A', timing === 'between drags' ? 3 : 0, 0, {}));
    act(() => mockGrid.onDrag('A', 10, 0, {}));
    act(() => mockGrid.onDragStop('A', 10, 0, {}));
    if (timing === 'late') await act(async () => release());
    expect(read()).toEqual([{ ...chart, x: 10 }, note]);
    expect(mockGrid.state.layout[1]).toMatchObject({ y: 0, static: true });
});

async function dragUnderPendingExtension(typeId: string) {
    const a = { id: 'A', type: 'Line', x: 0, y: 0, w: 4, h: 7 };
    const b = { ...a, id: 'B', x: 8 };
    const c = { ...a, id: 'C', x: 4, w: 7, type: 'Extension', extension: { installName: 'notes', typeId, settings: { text: 'keep' } } };
    let release!: () => void;
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(notesResponse()); }));
    const read = await renderLayout([a, b, c]);
    const rows = () => mockGrid.state.layout.map(({ y }: { y: number }) => y);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 14, {}));
    act(() => mockGrid.onDragStop('A', 3, 14, {}));
    expect(rows()).toEqual([14, 0, 7]);
    return { a, b, c, read, rows, release };
}

test('a save during a drag under a withdrawn extension retains its original row and settings', async () => {
    const { a, b, c, read, release } = await dragUnderPendingExtension('gone');
    const saved = encodeDsh({ panels: read(), variables: [], timeRange: { refresh: 'Off' } } as any);
    await act(async () => release());
    const expected = [{ ...a, x: 3, y: 14 }, b, c];
    expect(JSON.parse(saved).dashboard.panels).toEqual(expected);
    expect(decodeDsh(saved).document.panels[2]).toEqual(c);
    expect(read()).toEqual(expected);
});

test('dragging directly under a displaced extension preserves the displayed rows on first registry load', async () => {
    const { a, b, c, read, rows, release } = await dragUnderPendingExtension('note');
    // A pending row is already part of the grid, but publication cannot be
    // inferred from a saved type ID. Only confirmation can commit that row.
    const displayed = mockGrid.props.layout;
    expect(displayed).toEqual([{ ...a, x: 3, y: 14 }, b, { ...c, y: 7 }]);
    expect(read()).toEqual([{ ...a, x: 3, y: 14 }, b, c]);
    await act(async () => release());
    await waitFor(() => expect(mockGrid.state.layout[2].static).toBe(false));
    const saved = read();
    expect(saved).toEqual([{ ...a, x: 3, y: 14 }, b, { ...c, y: 7 }]);
    expect(rows()).toEqual([14, 0, 7]);
    expect(saved).toEqual(displayed);
    const file = encodeDsh({ panels: saved, variables: [], timeRange: { refresh: 'Off' } } as any);
    const reopened = decodeDsh(file).document.panels;
    expect(reopened[2]).toEqual({ ...c, y: 7 });
    cleanup();
    publishNotes();
    const readAgain = await renderLayout(reopened);
    await waitFor(() => expect(mockGrid.state.layout[2].static).toBe(false));
    expect(rows()).toEqual([14, 0, 7]);
    expect(readAgain()).toEqual(reopened);
});

test('a failed refresh still preserves a known withdrawn extension in an overlapping row', async () => {
    const chart = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const note = { ...chart, id: 'B', type: 'Extension', extension: { installName: 'notes', typeId: 'gone', settings: { text: 'keep' } } };
    publishNotes();
    const read = await renderLayout([chart, note]);
    jest.mocked(requestRegistry).mockRejectedValueOnce(Error('offline'));
    await act(async () => { notifyRegistryChange('publish'); });
    expect(mockGrid.state.layout[1].static).toBe(true);
    act(() => mockGrid.onDragStart('A', 0, 0, {}));
    act(() => mockGrid.onDrag('A', 3, 0, {}));
    act(() => mockGrid.onDragStop('A', 3, 0, {}));
    expect(read()).toEqual([{ ...chart, x: 3 }, note]);
});

test('pending and initially failed reads lock neighbors, and a failed re-fetch retains published panels', async () => {
    const ordinary = { id: 'ordinary', type: 'Line', x: 0, y: 0, w: 3, h: 4 };
    const unplaced = { id: 'new', type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: {} } };
    const withdrawn = { ...unplaced, id: 'gone', x: 16, y: 12, w: 4, h: 4, extension: { ...unplaced.extension, typeId: 'gone' } };
    const board = { id: 'b', type: 'dsh', name: 'b.dsh', path: '', dashboard: { panels: [ordinary, unplaced, withdrawn], timeRange: { refresh: 'Off' }, variables: [] } };
    const read = jest.mocked(requestRegistry);
    let reject!: (error: Error) => void;
    read.mockImplementationOnce(() => new Promise((_resolve, rej) => { reject = rej; }));
    function Board() {
        const current = useTabBoards()[0];
        return <><output data-testid="board-panels">{JSON.stringify(current.dashboard.panels)}</output>
            <Dashboard pInfo={current} pWidth={900} pSetIsSaveModal={jest.fn()} /></>;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><Board /></TabsTestRoot>);
    const panels = () => JSON.parse(screen.getByTestId('board-panels').textContent!);
    fireEvent.click(await screen.findByText('Drag neighbor'));
    expect(panels()[0].x).toBe(5);
    expect(panels().slice(1)).toEqual([unplaced, withdrawn]);
    await act(async () => { await Promise.resolve(); reject(Error('offline')); });
    fireEvent.click(screen.getByText('Resize published panel'));
    expect(panels().slice(1)).toEqual([unplaced, withdrawn]);

    const record = { apiVersion: 1, published: true, assets: { './note.mjs': '/public/.neo-extensions-assets/notes/note.' + 'a'.repeat(64) + '.mjs' },
        features: { dashboard: { panels: [{ panelType: 'note', label: 'Note', module: './note.mjs' }] } }, previousAssets: [] };
    read.mockResolvedValueOnce({ success: true, data: { rows: [JSON.stringify({ marker: REGISTRY_COMPLETION, ok: true,
        entries: [{ installName: 'notes', record }], diagnostics: [] })] } });
    await act(async () => notifyRegistryChange('publish'));
    read.mockRejectedValueOnce(Error('offline again'));
    await act(async () => notifyRegistryChange('publish'));
    fireEvent.click(screen.getByText('Resize published panel'));
    expect(panels().slice(1)).toEqual([{ ...unplaced, x: 5, y: 0, w: 8, h: 7 }, withdrawn]);
});

test('a slow previous picker request cannot replace a newer selection', async () => {
    const board = { id: 'race', type: 'dsh', name: 'race.dsh', path: '', dashboard: {
        panels: [{ id: 'clock', type: 'Line', blockList: [{ tag: 'sensor', type: 'tag', table: 'SYS.T', time: 'TIME', timeType: 6, filter: [] }] }],
        timeRange: { start: 'last-2s', end: 'last', refresh: 'Off' }, variables: [],
    } };
    const data = [[1000000000, 3000000000]];
    const fetchBounds = jest.mocked(fetchBlockTimeMinMax);
    fetchBounds.mockResolvedValueOnce(data);
    function Board() {
        const current = useTabBoards()[0];
        return <Dashboard pInfo={current} pWidth={900} />;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><Board /></TabsTestRoot>);
    await screen.findByText('{"start":1000,"end":3000}');
    let finishFirst!: (value: typeof data) => void;
    fetchBounds.mockClear().mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }));
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.click(await screen.findByTestId('apply-button'));
    expect(fetchBounds).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'TIME next' }));
    fireEvent.click(screen.getByRole('button', { name: 'TIME next' }));
    await screen.findByText('{"start":3000,"end":5000}');
    expect(fetchBounds).toHaveBeenCalledTimes(1);
    await act(async () => finishFirst(data));
    expect(screen.getByText('{"start":3000,"end":5000}')).toBeVisible();
});

test('an extension missing its ID stays visible and keeps its settings across saves', async () => {
    publishNotes();
    const input = { type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { id: 'bytes_SI', outFormat: 'keep' } } };
    const board = decodeDsh({ dashboard: { panels: [input] } }).document;
    const read = await renderLayout(board.panels);
    await waitFor(() => expect(document.querySelectorAll('.react-grid-item')).toHaveLength(1));
    const panel = read()[0];
    expect(panel).toEqual({ ...input, id: expect.any(String) });
    expect(decodeDsh(encodeDsh(board)).document.panels).toEqual([panel]);
});

test('duplicate file IDs receive distinct static grid keys without changing any stored ID', async () => {
    const a = { id: 'same', type: 'Line', x: 0, y: 0, w: 4, h: 4 };
    const panels = [a, { ...a, x: 4 }, { ...a, x: 8, id: 'duplicate-0' }];
    const read = await renderLayout(panels);
    const layout = mockGrid.state.layout;
    expect(new Set(layout.map((item: any) => item.i)).size).toBe(3);
    expect(layout.map((item: any) => item.static)).toEqual([true, true, false]);
    expect(read()).toEqual(panels);
});

test('an extension suspended after drag start cannot be covered by a newly moved neighbor', async () => {
    const a = { id: 'A', type: 'Line', x: 0, y: 0, w: 7, h: 7 };
    const b = { ...a, id: 'B', type: 'Extension', x: 7, extension: { installName: 'notes', typeId: 'note', settings: {} } };
    publishNotes();
    const read = await renderLayout([a, b]);
    await waitFor(() => expect(mockGrid.state.layout[1].static).toBe(false));
    const stop = mockGrid.props.onDragStop;
    act(() => mockGrid.props.onDragStart(mockGrid.state.layout));
    jest.mocked(requestRegistry).mockImplementationOnce(() => new Promise(() => {}));
    act(() => {
        notifyRegistryChange('unpublish', 'notes');
        stop([{ ...a, i: 'A', x: 7 }, { ...b, i: 'B', y: 7 }], a, { i: 'A' });
    });
    expect(read()).toEqual([a, b]);
});
