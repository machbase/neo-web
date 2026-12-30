import { act, fireEvent, render, screen } from '@testing-library/react';
import { exportToStage } from '@/api/repository/resultExport';
import { listStageFolders, listStages } from '@/api/repository/stages';
import { SaveResultModal } from './SaveResultModal';

jest.mock('@/api/repository/resultExport', () => ({ ...jest.requireActual('@/api/repository/resultExport'), exportToStage: jest.fn() }));
jest.mock('@/api/repository/stages', () => ({ ...jest.requireActual('@/api/repository/stages'), listStages: jest.fn(), listStageFolders: jest.fn() }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: () => null }));
jest.mock('../stages/useFileActions', () => ({ useFileActions: () => ({ showInStages: jest.fn() }) }));

const mock = (aFn: unknown) => aFn as jest.Mock;
const stage = (aName: string, canRead = true) => ({ stage: `SYS.${aName}`, owner: 'SYS', name: aName, canRead, canWrite: true });
const good = (data?: unknown) => ({ ok: true, data });
const source = { name: 'r', table: { columns: ['A'], rows: [] }, statement: { text: 'SELECT 1', env: {}, beginLine: 1, endLine: 1, isComment: false } } as any;
const show = async (...aStages: unknown[]) => {
    mock(listStages).mockResolvedValue(good(aStages));
    await act(async () => void render(<SaveResultModal source={source} onClose={jest.fn()} />));
};
const field = () => screen.getByTestId('library-export-folder') as HTMLInputElement;
const pick = (aName: string) => fireEvent.click(screen.getByRole('option', { name: aName }));
const savedTo = async () => {
    await act(async () => void fireEvent.click(screen.getByTestId('library-export-confirm')));
    return mock(exportToStage).mock.calls.at(-1)?.[1].path;
};

beforeEach(() => {
    jest.resetAllMocks();
    mock(exportToStage).mockResolvedValue({ ok: false, cause: 'unanswered' });
});

it('has the folder picked from those the stage has, or its own again', async () => {
    mock(listStageFolders).mockResolvedValue(good(['2026', '2026/line a']));
    await show(stage('OUT'));
    expect(field()).toHaveValue('Top folder');
    fireEvent.focus(field());
    expect(screen.getAllByRole('option').map((aOne) => aOne.textContent)).toEqual(['Top folder', '2026', '2026/line a']);
    pick('2026/line a');
    expect(await savedTo()).toBe('2026/line a/r.parquet');
    fireEvent.click(screen.getByRole('button', { name: /dropdown/i }));
    pick('Top folder');
    expect(await savedTo()).toBe('r.parquet');
});

it('stays at the top of a stage with no folders', async () => {
    mock(listStageFolders).mockResolvedValue(good([]));
    await show(stage('OUT'));
    expect(field()).toBeDisabled();
    expect(field()).toHaveValue('Top folder');
    expect(await savedTo()).toBe('r.parquet');
});

it.each([
    ['this account cannot read the stage', stage('OUT', false), undefined],
    ['the folders could not be read', stage('OUT'), { ok: false, reason: 'IO_ERROR' }],
    ['there are too many of them', stage('OUT'), good()],
])('has it typed when %s', async (_, aStage, aAnswer) => {
    mock(listStageFolders).mockResolvedValue(aAnswer);
    await show(aStage);
    expect(screen.getByText('Only a folder that exists can be used.')).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: ' 2026 / a/' } });
    expect(await savedTo()).toBe('2026/a/r.parquet');
    fireEvent.change(field(), { target: { value: '../a' } });
    await savedTo();
    expect(exportToStage).toHaveBeenCalledTimes(1);
    expect(screen.getByText('This folder cannot be used.')).toBeInTheDocument();
});

it('goes back to the top with another stage, whose folders come instead', async () => {
    let late!: (aValue: unknown) => void;
    mock(listStageFolders).mockImplementation((aStage: string) => (aStage === 'SYS.OUT' ? Promise.resolve(good(['a'])) : new Promise((aResolve) => (late = aResolve))));
    await show(stage('OUT'), stage('NEXT'));
    fireEvent.focus(field());
    pick('a');
    fireEvent.click(screen.getByRole('button', { name: /OUT$/ }));
    await act(async () => fireEvent.click(screen.getByText(/NEXT$/)));
    expect(field()).toHaveValue('Top folder');
    expect(field()).toBeDisabled();
    await act(async () => late(good(['b'])));
    fireEvent.click(screen.getByRole('button', { name: /dropdown/i }));
    expect(screen.getAllByRole('option').map((aOne) => aOne.textContent)).toEqual(['Top folder', 'b']);
});
