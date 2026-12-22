import { act, render } from '@testing-library/react';
import { MonacoEditor } from './MonacoEditor';

let mockCursorMoved: () => void;
const mockEditor = {
    onDidChangeCursorSelection: jest.fn((listener: () => void) => {
        mockCursorMoved = listener;
        return { dispose: jest.fn() };
    }),
    onDidFocusEditorText: jest.fn(() => ({ dispose: jest.fn() })),
    onDidBlurEditorText: jest.fn(() => ({ dispose: jest.fn() })),
    getPosition: jest.fn(),
    getSelection: jest.fn(),
    focus: jest.fn(),
};
jest.mock('@monaco-editor/react', () => {
    const { useEffect } = jest.requireActual('react');
    return {
        __esModule: true,
        useMonaco: () => null,
        default: function Editor({ onMount }: any) {
            useEffect(() => onMount(mockEditor), []);
            return null;
        },
    };
});
jest.mock('@/lsp/languages', () => ({ registerLspLanguages: jest.fn() }));
jest.mock('@/lsp/monacoProviders', () => ({ registerLspProviders: jest.fn() }));

const view = (onSelectLine: jest.Mock) => <MonacoEditor pIsActiveTab pText="" pLang="sql" onChange={jest.fn()} onRunCode={jest.fn()} onSelectLine={onSelectLine} />;

test('reports a cursor moved without a click, to the callback of the latest render (#1606)', () => {
    const first = jest.fn();
    const latest = jest.fn();
    const { rerender } = render(view(first));
    rerender(view(latest));
    mockEditor.getPosition.mockReturnValue({ lineNumber: 2, column: 1 });
    mockEditor.getSelection.mockReturnValue({ startLineNumber: 2, endLineNumber: 2 });
    act(() => mockCursorMoved());
    expect(latest).toHaveBeenCalledWith({ position: { lineNumber: 2, column: 1 }, selection: { startLineNumber: 2, endLineNumber: 2 } });
    expect(first).not.toHaveBeenCalled();
    expect(mockEditor.onDidChangeCursorSelection).toHaveBeenCalledTimes(1);
});
