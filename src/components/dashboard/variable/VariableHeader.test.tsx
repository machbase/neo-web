// Variables window (header button): every value picked before Apply is applied, not only the last (#1566 F-137).
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { VariableHeader } from './header';
import { VariableHeader as PublicVariableHeader } from '@/public-dashboard/components/variable/VariableHeader';

const variable = (id: string, label: string, key: string, values: string[]) => ({
    id,
    label,
    key,
    type: 'SELECT',
    use: { id: `${id}-0`, type: 'CSV', value: values[0] },
    valueList: values.map((value, idx) => ({ id: `${id}-${idx}`, type: 'CSV', value })),
});

const board = {
    id: 'board-1',
    dashboard: {
        variables: [variable('v-tag', 'Tag', '{{tag}}', ['tag-a', 'tag-b']), variable('v-agg', 'Aggregator', '{{agg}}', ['avg', 'max', 'min'])],
    },
};

// By visible text: the public copy carries no test ids. The trigger shows the current value.
const pick = (aCurrent: string, aValue: string) => {
    fireEvent.click(screen.getByText(aCurrent));
    const sOptions = screen.getAllByText(aValue);
    fireEvent.click(sOptions[sOptions.length - 1]);
};

describe.each([
    ['editor', (cb: jest.Mock) => <VariableHeader pBoardInfo={board} pSelectVariable="ALL" pViewMode callback={cb} />],
    ['public', (cb: jest.Mock) => <PublicVariableHeader pBoardInfo={board} pSelectVariable="ALL" callback={cb} />],
])('%s Variables window', (_, renderHeader) => {
    it('keeps an earlier pick when a second variable is changed', () => {
        const sCallback = jest.fn();
        render(<TabsTestRoot>{renderHeader(sCallback)}</TabsTestRoot>);
        pick('tag-a', 'tag-b');
        pick('avg', 'max');
        expect(screen.getByText('tag-b')).toBeInTheDocument();
        expect(screen.queryByText('tag-a')).toBeNull();
        fireEvent.click(screen.getByText('Apply'));
        const [sApplied] = sCallback.mock.calls[0];
        expect(sApplied.map((v: any) => v.use.value)).toEqual(['tag-b', 'max']);
    });
});

it.each(['switch', 'replace'])('keeps variables untouched after the owner changes by %s', change => {
    const callback = jest.fn();
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let read!: ReturnType<typeof useReadTabsTransaction>;
    function Header() {
        commands = useTabRuntimeCommands();
        read = useReadTabsTransaction();
        return <VariableHeader pBoardInfo={board} pSelectVariable="ALL" callback={callback} />;
    }
    const owner = { ...board, type: 'dsh', path: '' };
    render(<TabsTestRoot initialBoards={[owner, { ...owner, id: 'other' }] as any}><Header /></TabsTestRoot>);
    pick('tag-a', 'tag-b');
    act(() => {
        const original = read.getBoards()[0];
        if (change === 'switch') commands.selectTab('other');
        else {
            commands.replaceTabById(board.id, { ...original, type: 'new' });
            commands.replaceTabById(board.id, original);
        }
    });
    const before = read.getBoards();
    fireEvent.click(screen.getByText('Apply'));
    expect(callback).not.toHaveBeenCalled();
    expect(read.getBoards()).toBe(before);
    expect(read.getBoards()[0].dashboard.variables[0].use.value).toBe('tag-a');
});
