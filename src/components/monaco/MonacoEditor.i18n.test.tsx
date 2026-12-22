import { act, render } from '@testing-library/react';
import i18n from '@/i18n';
import { MonacoEditor } from './MonacoEditor';

type MockEditorAction = { id: string; label: string; keybindings: number[]; run: () => void };
const mockDispose = jest.fn();
const mockAddAction = jest.fn<{ dispose: jest.Mock }, [MockEditorAction]>(() => ({ dispose: mockDispose }));
const mockMonaco = {
    KeyMod: { CtrlCmd: 1 }, KeyCode: { Enter: 2 },
    Position: jest.fn(), Selection: jest.fn(),
    editor: { defineTheme: jest.fn(), setTheme: jest.fn() },
};
jest.mock('@monaco-editor/react', () => {
    const React = jest.requireActual<typeof import('react')>('react');
    function MockEditor({ value, onMount }: { value?: string; onMount?: (editor: unknown) => void }) {
        const valueRef = React.useRef(value ?? '');
        valueRef.current = value ?? '';
        const mountRef = React.useRef(onMount);
        mountRef.current = onMount;
        React.useEffect(() => {
            mountRef.current?.({
                addAction: mockAddAction,
                focus: jest.fn(),
                getValue: () => valueRef.current,
                getPosition: () => ({ column: 1, lineNumber: 1 }),
                getSelection: () => ({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1, positionLineNumber: 1, positionColumn: 1, selectionStartLineNumber: 1, selectionStartColumn: 1 }),
                onDidChangeCursorSelection: () => ({ dispose: jest.fn() }),
                onDidFocusEditorText: () => ({ dispose: jest.fn() }),
                onDidBlurEditorText: () => ({ dispose: jest.fn() }),
            });
        }, []);
        return <div>Editor</div>;
    }
    return {
        __esModule: true,
        default: MockEditor,
        useMonaco: () => mockMonaco,
    };
});
jest.mock('@/lsp/languages', () => ({ registerLspLanguages: jest.fn() }));
jest.mock('@/lsp/monacoProviders', () => ({ registerLspProviders: jest.fn() }));

it('translates the run action without changing code or shortcut', async () => {
    mockAddAction.mockClear();
    mockDispose.mockClear();
    const run = jest.fn();
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<MonacoEditor pIsActiveTab pText="SELECT * FROM TAG" pLang="sql" onChange={jest.fn()} onRunCode={run} onSelectLine={jest.fn()} />);
        const action = mockAddAction.mock.calls.at(-1)?.[0];
        expect(action?.label).toBe('코드 실행');
        expect(action?.id).toBe('run-code');
        expect(action?.keybindings).toEqual([3]);
        action?.run();
        expect(run).toHaveBeenCalledWith('SELECT * FROM TAG', expect.any(Object));
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(mockDispose).toHaveBeenCalled();
        expect(mockAddAction.mock.calls.at(-1)?.[0]?.label).toBe('Run Code');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
