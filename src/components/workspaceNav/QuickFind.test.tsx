import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRecoilValue } from 'recoil';
import { listWorkspaceDocs } from '@/api/repository/workspaceDocs';
import { listStageEntries, listStages } from '@/api/repository/stages';
import { StatementError } from '@/api/repository/sysTable';
import type { GBoardListType } from '@/features/tabs/runtime';
import { TabsStateObserver, TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { gCatalogTarget, type CatalogTarget } from '@/recoil/catalog';
import { gStageTarget, type StageFileRef } from '@/recoil/stages';
import { findColumns, findTags, readFindTables } from './findCatalog';
import { NAV_ITEMS } from './menu';
import { QuickFind } from './QuickFind';

jest.mock('./findCatalog', () => ({ FOUND_LIMIT: 50, SEARCHED_TABLES: 100, readFindTables: jest.fn(), findTags: jest.fn(), findColumns: jest.fn() }));
jest.mock('@/api/repository/workspaceDocs', () => ({ ...jest.requireActual('@/api/repository/workspaceDocs'), listWorkspaceDocs: jest.fn() }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn(), listStageEntries: jest.fn() }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: () => true }));

const mockTables = readFindTables as jest.Mock;
const mockTags = findTags as jest.Mock;
const mockColumns = findColumns as jest.Mock;

const TABLE = { key: '1.7', database: 'MACHBASEDB', user: 'SYS', table: 'VIBRATION', kind: 'TAG', label: 'VIBRATION', tagColumn: 'NAME' };
const tags = (aCount: number, aName = 'motor_') => ({ items: Array.from({ length: aCount }, (_, i) => ({ table: TABLE, tag: `${aName}${i}` })), more: false });

let sLatest: { boards: GBoardListType[]; selectedTabId: string };
let sTarget: CatalogTarget | null;
let sFile: StageFileRef | null;
const Observer = () => {
    sTarget = useRecoilValue(gCatalogTarget);
    sFile = useRecoilValue(gStageTarget);
    return <TabsStateObserver onChange={(aState) => (sLatest = aState)} />;
};

const BOARDS = ['one.sql', 'motor.sql'].map((name, i) => ({
    id: `t${i}`,
    type: 'sql',
    name,
    path: '',
    code: '',
    savedCode: false,
})) as unknown as GBoardListType[];
const setup = () => {
    const sProps = { onRun: jest.fn(), onClose: jest.fn() };
    render(
        <TabsTestRoot initialBoards={BOARDS} initialSelectedTab="t0">
            <Observer />
            <QuickFind items={NAV_ITEMS} {...sProps} />
        </TabsTestRoot>,
    );
    return sProps;
};
const input = () => screen.getByRole('combobox');
const type = (aValue: string) => fireEvent.change(input(), { target: { value: aValue } });
const pause = () => act(async () => void (await jest.advanceTimersByTimeAsync(300)));
const options = () => screen.queryAllByRole('option').map((aOption) => aOption.textContent);
const picked = () => screen.getByRole('option', { selected: true }).textContent;

beforeEach(() => {
    jest.useFakeTimers();
    mockTables.mockReset().mockResolvedValue([TABLE]);
    mockTags.mockReset().mockResolvedValue(tags(0));
    mockColumns.mockReset().mockResolvedValue({ items: [], more: false });
    (listStages as jest.Mock).mockReset().mockResolvedValue({ ok: false, reason: 'syntax error near SHOW STAGES' });
    (listWorkspaceDocs as jest.Mock).mockReset().mockResolvedValue({ ok: true, data: { docs: [], workspaces: [{ id: 'default' }] } });
});
afterEach(() => jest.useRealTimers());

it('shows the open tabs and the menu before anything is typed, and asks the server for nothing', async () => {
    const { onClose } = setup();
    await pause();
    expect(options().slice(0, 3)).toEqual(['one.sql', 'motor.sql', 'Home']);
    expect(mockTables).not.toHaveBeenCalled();
    expect(listWorkspaceDocs).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onClose).toHaveBeenCalled();
    expect(sLatest.selectedTabId).toBe('t1');
});

it('shows five of a group and the rest on request, and opens a tag in the data explorer', async () => {
    mockTags.mockResolvedValue(tags(8));
    setup();
    type('mot');
    type('motor');
    await pause();
    expect(mockTags).toHaveBeenCalledTimes(1);
    expect(options()).toEqual(['motor.sql', ...[0, 1, 2, 3, 4].map((i) => `motor_${i}VIBRATION`), 'Show 3 more tags']);
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(options()).toHaveLength(9);
    expect(picked()).toBe('motor_5VIBRATION');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(sTarget).toEqual({ database: 'MACHBASEDB', user: 'SYS', table: 'VIBRATION', tags: ['motor_5'] });
    expect(sLatest.boards.find(({ id }) => id === sLatest.selectedTabId)?.type).toBe('catalog');
});

it('drops an answer that comes after the text changed', async () => {
    let sAnswerFirst: (aFound: unknown) => void = () => {};
    mockTags.mockImplementationOnce(() => new Promise((aResolve) => (sAnswerFirst = aResolve)));
    setup();
    type('zz');
    await pause();
    mockTags.mockResolvedValue(tags(1, 'zzz-new-'));
    type('zzz');
    await pause();
    await act(async () => sAnswerFirst(tags(1, 'zzz-old-')));
    expect(options()).toEqual(['zzz-new-0VIBRATION']);
});

it('keeps the columns when the tags could not be read, and says why', async () => {
    mockTags.mockRejectedValue(new StatementError('no privilege'));
    mockColumns.mockResolvedValue({ items: [{ table: TABLE, column: 'VALUE', type: 'DOUBLE' }], more: false });
    setup();
    type('val');
    await pause();
    expect(options()).toEqual(['VALUEVIBRATION · DOUBLE']);
    expect(screen.getByText('Some results are missing. no privilege')).toBeInTheDocument();
});

it('says when only some of the TAG tables were searched', async () => {
    mockTables.mockResolvedValue(Array.from({ length: 130 }, (_, i) => ({ ...TABLE, key: `1.${i}` })));
    setup();
    type('nothing');
    await pause();
    expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
    expect(screen.getByText('Tags were searched in the first 100 of 130 TAG tables.')).toBeInTheDocument();
});

it('says nothing of stages on a server without them', async () => {
    setup();
    type('robot');
    await pause();
    expect(options()).toEqual([]);
    expect(screen.queryByText(/Some results are missing/)).toBeNull();
});

it('opens a stage file in Stages', async () => {
    const sEntry = { stage: 'SYS.PLC', path: 'line/robot.csv', size: 10, modified: 1, format: 'CSV' };
    (listStages as jest.Mock).mockResolvedValue({ ok: true, data: [{ stage: 'SYS.PLC', canRead: true, canWrite: false }] });
    (listStageEntries as jest.Mock).mockResolvedValue({ ok: true, data: { files: [sEntry], isCut: false } });
    setup();
    type('robot');
    await pause();
    expect(options()).toHaveLength(1);
    expect(options()[0]).toContain('line/robot.csv');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(sFile).toEqual({ stage: 'SYS.PLC', path: 'line/robot.csv' });
    expect(sLatest.boards.find(({ id }) => id === sLatest.selectedTabId)?.type).toBe('stages');
});
