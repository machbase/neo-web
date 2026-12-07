import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Dashboard from './index';
import { useTabBoards } from '@/features/tabs/runtime';
import { requestRegistry } from '@/extensions/registryQuery';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { notifyRegistryChange } from '@/extensions/registryChanges';

jest.mock('./panels/Panel', () => () => null);
jest.mock('./createPanel/CreatePanel', () => () => null);
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => false }));
jest.mock('@/api/repository/machiot', () => ({ getRollupTableList: jest.fn(async () => []) }));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn() }));
jest.mock('react-grid-layout', () => ({ __esModule: true, default: ({ children, layout, onDragStop, onResizeStop }: any) => {
    const move = (id: string, stop: typeof onDragStop) => {
        const next = layout.map((item: any) => ({ ...item, i: item.id, x: item.id === id ? 5 : item.x, y: 0, w: item.id === id ? 8 : item.w }));
        stop(next, layout.find((item: any) => item.id === id), next.find((item: any) => item.id === id));
    };
    return <>{children}<button onClick={() => move('ordinary', onDragStop)}>Drag neighbor</button>
        <button onClick={() => move('new', onResizeStop)}>Resize published panel</button></>;
} }));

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
