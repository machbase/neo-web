import { act, fireEvent, render, screen } from '@testing-library/react';
import { getFiles } from '@/api/repository/fileTree';
import { EditTimer } from '@/components/timer/editTimer';
import { useTabBoards, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gBridgeList } from '@/recoil/recoil';
import { CreateSubr } from './createSubr';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/components/buttons/SelectFileBtn', () => ({ SelectFileBtn: () => null }));

test.each(['timer', 'subscriber'])('%s 생성 탭을 닫은 뒤 읽기가 끝난 파일은 열지 않는다', async type => {
    jest.clearAllMocks();
    const bridge = { name: 'demo', type: 'mqtt', path: 'broker=127.0.0.1:1883' };
    const draft = { id: 'keep', type: 'sql', code: 'select 42', savedCode: '' };
    const initial = [{ id: 'form', type, mode: 'create' }, draft];
    const init = { bridge, subr: {} };
    let boards!: ReturnType<typeof useTabBoards>, commands!: ReturnType<typeof useTabRuntimeCommands>;
    function Workspace() {
        boards = useTabBoards();
        commands = useTabRuntimeCommands();
        if (boards[0].id !== 'form') return null;
        return type === 'timer' ? <EditTimer ownerTabId="form" /> : <CreateSubr ownerTabId="form" pInit={init} />;
    }
    let finish!: () => void;
    (getFiles as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve('SQL(\x60select 1\x60)'); }));
    render(<TabsTestRoot initialBoards={initial as any} initialSelectedTab="form" initializeState={({ set }) => set(gBridgeList, [bridge])}>
        <Workspace />
    </TabsTestRoot>);
    if (type === 'subscriber') {
        fireEvent.click(screen.getAllByText('Writing Descriptor')[0]);
        fireEvent.click(screen.getByText('TQL Script'));
    }
    const field = type === 'timer' ? screen.getByTestId('timer-path') : screen.getAllByRole('textbox').at(-1)!;
    fireEvent.change(field, { target: { value: '/jobs/A.TQL' } });
    await act(async () => { fireEvent.click(screen.getByText('Open file')); });
    expect(getFiles).toHaveBeenCalledWith('/jobs/A.TQL', { rawText: true });
    act(() => commands.closeTab('form'));
    await act(async () => finish());
    expect(boards).toEqual([draft]);
    expect(boards[0]).toBe(draft);
});
