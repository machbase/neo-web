import i18n from '@/i18n';
// OpenFileBtn picked the file only when the last segment contained `.${pType}` — case-sensitive and anywhere in the
// name: `X.TQL` did nothing, `a.tqlx` was opened as a tql (issue-1544 r20 M4).
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useTabBoards, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot, TabsStateObserver, withConfirmedBaseline } from '@/features/tabs/runtime/testUtils';
import { OpenFileBtn } from './OpenFileBtn';
import { getFiles } from '@/api/repository/fileTree';
import * as fileLoader from '@/components/side/FileExplorer/loadBoardFromFile';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));

let sBoards: any[] = [];

const open = async (aPath: string, aType = 'tql') => {
    render(
        <TabsTestRoot>
            <OpenFileBtn pType={aType} pFileInfo={{ path: aPath }} />
            <TabsStateObserver onChange={({ boards }) => { sBoards = boards; }} />
        </TabsTestRoot>
    );
    await act(async () => {
        fireEvent.click(screen.getByText('Open file'));
    });
};

describe('OpenFileBtn — extension check (r20 M4)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        sBoards = [];
        (getFiles as jest.Mock).mockResolvedValue('SQL(`select 1`)');
    });

    it('opens the selected mixed-case board inside a similarly named directory', async () => {
        const file = { type: 'dsh', dashboard: { panels: [{ id: 'p', type: 'Extension', theme: 'chalk', childBoard: '002.DSH',
            extension: { installName: 'notes', typeId: 'note', settings: { custom: 'retained' } } }] } };
        jest.mocked(getFiles).mockResolvedValue(JSON.stringify(file) as any);
        await open('/003.DSH/003.DSH', 'dsh');
        expect(sBoards.find(b => b.name === '003.DSH')).toMatchObject({ path: '/003.DSH/', dashboard: { panels: file.dashboard.panels } });
    });

    it('preserves a leading space in a selected dashboard filename', async () => {
        jest.mocked(getFiles).mockResolvedValue('{"dashboard":{"panels":[]}}' as any);
        await open(' 002.DSH', 'dsh');
        expect(getFiles).toHaveBeenCalledWith('/ 002.DSH', { rawText: true });
        expect(sBoards.find(b => b.name === ' 002.DSH')).toMatchObject({ path: '/' });
    });

    it('resolves a dotted board stem using the dashboard share-link rule', async () => {
        jest.mocked(getFiles).mockResolvedValue('{"dashboard":{"panels":[]}}' as any);
        await open('group/sensor.003', 'dsh');
        expect(sBoards.find(b => b.name === 'sensor.003.dsh')).toMatchObject({ path: '/group/' });
    });

    it('refuses a malformed linked dashboard path before reading files or creating a tab', async () => {
        await open('sub/../bad.DSH', 'dsh');
        expect(getFiles).not.toHaveBeenCalled();
        expect(sBoards.some(b => b.name === 'bad.DSH')).toBe(false);
    });

    it.each(['/d/X.TQL', '/d/x.Tql', '/d/x.tql'])('%s opens as a tab', async (aPath) => {
        await open(aPath);
        expect(getFiles).toHaveBeenCalledTimes(1);
        const sName = aPath.split('/').at(-1);
        expect(sBoards.find((aB) => aB.name === sName)).toMatchObject({ path: '/d/', type: 'tql', code: 'SQL(`select 1`)' });
    });

    it.each(['/d/a.tqlx', '/d/x.sql', '/d/tql'])('%s is not a .tql file: nothing is opened', async (aPath) => {
        await open(aPath);
        expect(getFiles).not.toHaveBeenCalled();
        expect(sBoards.filter((aB) => aB.type === 'tql')).toHaveLength(0);
    });
});

describe('Open file delayed completion', () => {
    afterEach(() => jest.restoreAllMocks());
    it.each(['success', 'missing', 'transport'])('%s uses the live tab list after a late read', async outcome => {
        let update!: (value: any) => void, current: any[] = [];
        function Probe() {
            current = useTabBoards();
            update = useTabRuntimeCommands().updateBoards;
            return null;
        }
        let release!: (value: any) => void;
        const reading = jest.spyOn(fileLoader, 'loadBoardFromFile').mockImplementation(() => new Promise(resolve => {release = resolve;}));
        const closed = {id: 'closed', type: 'sql', name: 'other.sql', path: '/', code: 'OLD', savedCode: 'OLD'};
        const keep = {id: 'keep', type: 'sql', name: 'SQL', path: '', code: 'KEEP', savedCode: ''};
        const newer = {...keep, id: 'newer', code: 'NEW DRAFT'};
        const error = jest.fn();
        render(<TabsTestRoot initialBoards={[closed, keep] as any}>
            <OpenFileBtn pType="tql" pFileInfo={{path: '/d/task.tql'}} pErrorCallback={error} /><Probe />
        </TabsTestRoot>);
        fireEvent.click(screen.getByText('Open file'));
        expect(reading).toHaveBeenCalledTimes(1);
        const id = reading.mock.calls[0][1];
        act(() => { update(() => [keep, newer]); });
        const loaded = {id, type: 'tql', name: 'task.tql', path: '/d/', code: 'CURRENT FILE', savedCode: 'CURRENT FILE'};
        await act(async () => release(outcome === 'success' ? {board: loaded} : {error: 'read unavailable', transport: outcome === 'transport'}));
        expect(current).toEqual(outcome === 'success' ? [keep, newer, withConfirmedBaseline(loaded)] : [keep, newer]);
        if (outcome !== 'success') expect(error).toHaveBeenLastCalledWith('read unavailable');
    });
});

it('translates the default label while keeping the selected path, source and custom label', async () => {
    (getFiles as jest.Mock).mockResolvedValue('SQL(`select 1`)');
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<TabsTestRoot>
            <OpenFileBtn pType="tql" pFileInfo={{ path: '/d/X.TQL' }} />
            <OpenFileBtn pType="tql" pFileInfo={{ path: '' }} btnTxt="SQL custom" />
            <TabsStateObserver onChange={({ boards }) => { sBoards = boards; }} />
        </TabsTestRoot>);
        expect(screen.getByText('SQL custom')).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: '파일 열기' })); });
        expect(getFiles).toHaveBeenCalledWith('/d/X.TQL', { rawText: true });
        expect(sBoards.find(board => board.name === 'X.TQL')).toMatchObject({ path: '/d/', type: 'tql', code: 'SQL(`select 1`)' });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('reports a local file error in the language active when the read finishes and provides structured failure for live updates', async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const onError = jest.fn();
    const onFailure = jest.fn();
    (getFiles as jest.Mock).mockReturnValue(pending);
    render(
        <TabsTestRoot>
            <OpenFileBtn pType="wrk" pFileInfo={{ path: '/d/gap-03.WRK' }} pErrorCallback={onError} pFailureCallback={onFailure} />
        </TabsTestRoot>
    );
    try {
        fireEvent.click(screen.getByRole('button', { name: 'Open file' }));
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { finish('{}'); });
        expect(onError).toHaveBeenLastCalledWith('Worksheet 파일이 아닙니다: "data" 항목이 없습니다.');
        const failure = onFailure.mock.calls.at(-1)?.[0];
        expect(failure).toMatchObject({ code: 'worksheet-shape', invalid: true });
        expect(fileLoader.localizeLoadedBoardError(failure, i18n.t)).toBe('Worksheet 파일이 아닙니다: "data" 항목이 없습니다.');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(fileLoader.localizeLoadedBoardError(failure, i18n.t)).toBe('Not a worksheet file: "data" is missing.');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
