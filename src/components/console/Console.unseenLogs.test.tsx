import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import Console from './index';
import { CONSOLE_FOLDED_SIZE } from './consoleSize';
import { gShellList } from '@/recoil/recoil';
import { gWsLog } from '@/recoil/websocket';

jest.mock('../shell/Shell', () => () => null);

// jsdom lays nothing out, so it has no scrollTo
beforeAll(() => {
    Element.prototype.scrollTo = jest.fn();
});

const SHELL = { id: 'SHELL', type: 'term', label: 'SHELL' };
const FOLDED = ['', CONSOLE_FOLDED_SIZE];
const OPEN = ['72%', '28%'];

let addLog: (aLevel: string) => void;
let setSizes: (aSizes: (string | number)[]) => void;

const Frame = ({ pSizes }: { pSizes: (string | number)[] }) => {
    const [sSizes, setFrameSizes] = useState(pSizes);
    const setLogs = useSetRecoilState<any>(gWsLog);
    setSizes = (aSizes) => act(() => setFrameSizes(aSizes));
    addLog = (aLevel) => act(() => setLogs((aPrev: any) => [...aPrev, { timestamp: 1762412000000, level: aLevel, task: '', message: `${aLevel} line` }]));
    return (
        <>
            <output>{String(sSizes[1])}</output>
            <Console pSetTerminalSizes={setFrameSizes} pExtentionList={[]} pTerminalSizes={sSizes} />
        </>
    );
};

const renderConsole = (aSizes: (string | number)[]) =>
    render(
        <RecoilRoot initializeState={({ set }) => set<any>(gShellList, [SHELL])}>
            <Frame pSizes={aSizes} />
        </RecoilRoot>
    );

const dot = () => screen.queryByRole('img', { name: 'New logs' });
const openShell = async () => {
    fireEvent.click(screen.getByTestId('open-shell'));
    fireEvent.click(await screen.findByTestId('shell-SHELL'));
};
const height = () => screen.getByRole('status').textContent;
const consoleTab = () => screen.getByText('Console').closest('.console-tab-item') as HTMLElement;

test('a log that comes in sight leaves no dot', () => {
    renderConsole(OPEN);
    addLog('WARN');
    expect(dot()).toBeNull();
    // folded after it was seen: still nothing to point at
    setSizes(FOLDED);
    expect(dot()).toBeNull();
});

test('while folded the dot takes the worst level, stays, and goes once the lines are in sight', () => {
    jest.useFakeTimers();
    renderConsole(FOLDED);
    addLog('INFO');
    expect(dot()!.dataset.level).toBe('TRACE');
    addLog('WARN');
    addLog('INFO');
    expect(dot()!.dataset.level).toBe('WARN');
    addLog('ERROR');
    addLog('WARN');
    expect(dot()!.dataset.level).toBe('ERROR');
    act(() => void jest.advanceTimersByTime(10000));
    expect(dot()).not.toBeNull();
    jest.useRealTimers();

    fireEvent.click(consoleTab());
    expect(height()).toBe('28%');
    expect(dot()).toBeNull();
    setSizes(FOLDED);
    expect(dot()).toBeNull();
});

test('a folded console opens with the shell picked, whose tab then hides the logs that come', async () => {
    renderConsole(FOLDED);
    await openShell();
    expect(height()).toBe('28%');
    addLog('INFO');
    expect(dot()).not.toBeNull();
    fireEvent.click(consoleTab());
    expect(dot()).toBeNull();
});

test('an error moves from a shell to the console, so it leaves no dot', async () => {
    renderConsole(OPEN);
    await openShell();
    expect(consoleTab().dataset.selected).toBe('false');
    addLog('ERROR');
    expect(consoleTab().dataset.selected).toBe('true');
    expect(dot()).toBeNull();
});

test('with no logs a line says so', () => {
    renderConsole(OPEN);
    const message = 'No logs yet. New logs from the server appear here.';
    expect(screen.getByText(message)).toBeTruthy();
    addLog('INFO');
    expect(screen.queryByText(message)).toBeNull();
});
