import { act, fireEvent, render, screen } from '@testing-library/react';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTabStoreApi } from '@/features/tabs/store';
import TimeRangeModal from './TimeRangeModal';

const board = (id: string, start: string) => ({
    id, type: 'dsh', path: '', name: id,
    dashboard: { panels: [], variables: [], timeRange: { start, end: 'now', refresh: 'Off' }, distanceRange: { start: 10, end: 20 } },
});

function setup(kind: 'time' | 'distance' | 'viewer' = 'time') {
    const save = jest.fn();
    const close = jest.fn();
    const setTime = jest.fn();
    const initial = { ...board('a', 'now-1h'), type: kind === 'viewer' ? 'DataViewer' : 'dsh' };
    const other = board('b', 'now-2h');
    let store!: ReturnType<typeof useTabStoreApi>;
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let read!: ReturnType<typeof useReadTabsTransaction>;
    function Dialog() {
        store = useTabStoreApi();
        commands = useTabRuntimeCommands();
        read = useReadTabsTransaction();
        const props = { ownerTabId: 'a', pSetTimeRangeModal: close, pSaveCallback: save };
        return kind === 'viewer'
            ? <TimeRangeModal {...props} selectedTableRevision={0} pStartTime="now-1h" pEndTime="now" pSetTime={setTime} />
            : <TimeRangeModal {...props} pUseRecoil pInitialTab={kind} />;
    }
    render(<TabsTestRoot initialBoards={[initial, other] as any}><Dialog /></TabsTestRoot>);
    const apply = screen.getByText('Apply');
    return { apply, commands, read, save, close, setTime, other, store };
}

it('changes only the owning dashboard and preserves other fields', () => {
    const { apply, read, other, save } = setup();
    fireEvent.change(screen.getByDisplayValue('now-1h'), { target: { value: 'now-3h' } });
    fireEvent.click(apply);
    expect(save).toHaveBeenCalledWith('now-3h', 'now');
    expect(read.getBoards()).toEqual([board('a', 'now-3h'), other]);
});

it.each(['time', 'distance'] as const)('rejects %s Apply on a Ctrl+2 switch before React rerenders', kind => {
    const { apply, commands, read, save, close } = setup(kind);
    const before = read.getBoards();
    act(() => {
        commands.selectTabAt(1);
        fireEvent.click(apply);
    });
    expect(read.getBoards()).toEqual(before);
    expect(save).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Apply')).toBeNull();
});

it.each(['close', 'replace', 'table change'])('refuses old callbacks after %s even when the ID is reused', action => {
    const { apply, commands, read, save, setTime, store } = setup(action === 'table change' ? 'viewer' : 'time');
    act(() => {
        const original = read.getBoards()[0];
        if (action === 'close') commands.closeTab('a');
        else if (action === 'replace') {
            commands.replaceTabById('a', { ...original, type: 'new' });
            commands.replaceTabById('a', original);
        } else {
            const id = store.getState().activeTabId;
            store.commands.bumpSelectedTableRevision(id, { tableName: 'B' });
            store.commands.bumpSelectedTableRevision(id, { tableName: 'A' });
            expect(read.getTabMeta('a')?.selectedTableRevision).toBe(2);
        }
        const before = read.getBoards();
        fireEvent.click(apply);
        expect(read.getBoards()).toBe(before);
    });
    expect(save).not.toHaveBeenCalled();
    expect(setTime).not.toHaveBeenCalled();
    expect(screen.queryByText('Apply')).toBeNull();
});

it.each([true, false])('applies the distance reset only while its owner stays active (switch %s)', switchTab => {
    const { commands, read, other } = setup('distance');
    const reset = screen.getByTestId('reset-button');
    act(() => {
        if (switchTab) commands.selectTabAt(1);
        fireEvent.click(reset);
    });
    expect(read.getBoards()[0].dashboard.distanceRange).toEqual(switchTab ? { start: 10, end: 20 } : { start: '', end: '' });
    expect(read.getBoards()[1]).toBe(other);
});
