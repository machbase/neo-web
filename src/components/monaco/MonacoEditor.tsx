import { useTranslation } from 'react-i18next';
import './MonacoScrollBarTrack.scss';
import type { useTabOwner } from '@/features/tabs/runtime';
import { useCallback, useLayoutEffect, Dispatch, SetStateAction, useEffect, useRef, useState } from 'react';
import Editor, { useMonaco } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import type { OnChange } from '@monaco-editor/react';
import { PositionType, SelectionType } from '@/utils/sqlQueryParser';
import { registerLspLanguages } from '@/lsp/languages';
import { registerLspProviders } from '@/lsp/monacoProviders';
import { EDITOR_THEME, useEditorTheme } from './useEditorTheme';
export type EditorHandle = Pick<editor.IStandaloneCodeEditor, 'getValue' | 'getPosition' | 'getSelection'>;

export interface MonacoEditorProps {
    owner?: ReturnType<typeof useTabOwner>;
    editorRef?: React.MutableRefObject<EditorHandle | null>;
    pIsActiveTab: boolean;
    pText: string;
    pLang: string;
    pIsReadOnly?: boolean;
    onChange: OnChange;
    onRunCode: (
        aText: string,
        aLocation: {
            position: PositionType;
            selection: SelectionType;
        }
    ) => void;
    onSelectLine: (aLocation: { position: PositionType; selection: SelectionType }) => void;
    onBlur?: () => void;
    setLineHeight?: Dispatch<SetStateAction<number>>;
    /** Lines underlined as wrong, until the text changes. Another object underlines them again. */
    errorLines?: Readonly<{ begin: number; end: number }>;
}

export const MonacoEditor = (props: MonacoEditorProps) => {
    const { editorRef, pIsActiveTab, pText, pLang, pIsReadOnly = false, onChange, onRunCode, onSelectLine, onBlur, setLineHeight, errorLines } = props;
    const { t } = useTranslation();
    const sMonaco = useMonaco();
    const [sEditor, setEditor] = useState<editor.IStandaloneCodeEditor | null>(null);
    const [sCurrentLang, setCurrentLang] = useState<string>('');
    const monacoRef = useRef<HTMLDivElement>(null);

    // Monaco can deliver edits (including a paste) after a focus change.
    // Keep the mounted document as the target, and reject a disposed editor.
    const live = useRef(false);
    useLayoutEffect(() => {
        live.current = true;
        return () => { live.current = false; };
    }, []);
    const handleChange: OnChange = (value, event) => {
        if (!live.current || (props.owner && !props.owner.read())) return;
        onChange(value, event);
    };

    const callbacks = useRef({ onRunCode, onSelectLine, onBlur });
    callbacks.current = { onRunCode, onSelectLine, onBlur };

    // Refocusing the same position doesn't emit a cursor change in Monaco.
    const notifySelection = useCallback(() => {
        if (!sEditor) return;
        const position = sEditor.getPosition(), selection = sEditor.getSelection();
        if (position && selection) callbacks.current.onSelectLine({ position, selection });
    }, [sEditor]);

    const monacoOptions = {
        minimap: {
            enabled: false,
        },
        fontSize: 14,
        fontFamily: 'D2Coding',
        scrollBeyondLastLine: false,
        // The ruler's 1px left border runs right beside the split-pane line next to the editor.
        overviewRulerBorder: false,
        readOnly: pIsReadOnly,
        hover: {
            enabled: !pIsReadOnly,
        },
        fixedOverflowWidgets: true,
        scrollbar: {
            vertical: 'auto' as const,
            horizontal: 'auto' as const,
            verticalScrollbarSize: 5,
            horizontalScrollbarSize: 5,
            alwaysConsumeMouseWheel: false,
        },
    };

    useEffect(() => {
        if (!sMonaco) return;
        setCurrentLang(pLang);
    }, [pLang]);

    useEffect(() => {
        if (!sMonaco) return;
        registerLspLanguages(sMonaco);
        registerLspProviders(sMonaco);

        new sMonaco.Position(0, 0);
        new sMonaco.Selection(0, 0, 0, 0);
        setCurrentLang(pLang);
    }, [sMonaco]);

    useEditorTheme(sMonaco);

    useEffect(() => {
        if (!sEditor) return;
        if (editorRef) editorRef.current = sEditor;
        const cursor = sEditor.onDidChangeCursorSelection(notifySelection);
        const focus = sEditor.onDidFocusEditorText(notifySelection);
        const blur = sEditor.onDidBlurEditorText(() => callbacks.current.onBlur?.());
        return () => {
            cursor.dispose();
            focus.dispose();
            blur.dispose();
            if (editorRef?.current === sEditor) editorRef.current = null;
        };
    }, [sEditor, editorRef, notifySelection]);

    // Register on this editor. A hidden tab must never handle another editor's shortcut.
    useEffect(() => {
        if (!sMonaco || !sEditor || !pIsActiveTab || pIsReadOnly) return;
        const action = sEditor.addAction({
            id: 'run-code',
            label: t('monaco-editor.run-code.label'),
            keybindings: [sMonaco.KeyMod.CtrlCmd | sMonaco.KeyCode.Enter],
            run: () => {
                const position = sEditor.getPosition(), selection = sEditor.getSelection();
                if (position && selection) callbacks.current.onRunCode(sEditor.getValue(), { position, selection });
            },
        });
        return () => action.dispose();
    }, [sEditor, sMonaco, pIsActiveTab, pIsReadOnly, t]);

    useEffect(() => {
        if (!sEditor || !errorLines) return;
        const model = sEditor.getModel();
        if (!model || errorLines.end > model.getLineCount()) return;
        const { begin, end } = errorLines;
        const lines = sEditor.createDecorationsCollection([
            {
                range: { startLineNumber: begin, startColumn: model.getLineFirstNonWhitespaceColumn(begin) || 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end) },
                options: { className: 'squiggly-error' },
            },
        ]);
        const change = sEditor.onDidChangeModelContent(() => lines.clear());
        return () => {
            change.dispose();
            lines.clear();
        };
    }, [sEditor, errorLines]);

    useEffect(() => {
        if (sEditor) {
            if (monacoRef.current && monacoRef.current.querySelector('.view-line')) {
                const height = Number((monacoRef.current.querySelector('.view-line') as HTMLDivElement).style.height.replace(/[^0-9.]/g, ''));
                if (setLineHeight) {
                    setLineHeight(height);
                }
            }
        }
    }, [sEditor]);

    const handleMount = (editor: any) => {
        setEditor(editor);
        if (pIsActiveTab && !pIsReadOnly) editor.focus();
    };

    useEffect(() => {
        if (pIsActiveTab && sEditor && !pIsReadOnly) sEditor.focus();
    }, [pIsActiveTab]);

    return (
        <div data-testid="monaco-editor" ref={monacoRef} onClick={notifySelection} style={{ width: '100%', height: '100%' }}>
            <Editor height="100%" width="100%" language={sCurrentLang} value={pText} theme={EDITOR_THEME} onChange={handleChange} onMount={handleMount} options={monacoOptions} />
        </div>
    );
};
