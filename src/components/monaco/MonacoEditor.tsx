import { useTranslation } from 'react-i18next';
import './MonacoScrollBarTrack.scss';
import type { useTabOwner } from '@/features/tabs/runtime';
import { useCallback, useLayoutEffect, Dispatch, SetStateAction, useEffect, useRef, useState } from 'react';
import Editor, { useMonaco } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import type { OnChange } from '@monaco-editor/react';
import { PositionType, SelectionType } from '@/utils/sqlQueryParser';
import scrollbar from '@/design-system/tokens/scrollbar.module.scss';
import { currentScheme, resolveCssColor, resolvePageColor, useThemeVersion } from '@/design-system/theme';
import { registerLspLanguages } from '@/lsp/languages';
import { registerLspProviders } from '@/lsp/monacoProviders';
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
}

export const MonacoEditor = (props: MonacoEditorProps) => {
    const { editorRef, pIsActiveTab, pText, pLang, pIsReadOnly = false, onChange, onRunCode, onSelectLine, onBlur, setLineHeight } = props;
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

    // Monaco takes hex colours, not CSS variables: resolve the tokens against the theme in
    // force, again whenever it changes. The editor theme is global to Monaco, so every editor
    // defining it once per change is the same definition.
    const sThemeVersion = useThemeVersion();
    useEffect(() => {
        if (!sMonaco) return;
        const sMenuBorder = resolveCssColor('var(--neo-menu-border, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)))', '#ffffff21');
        sMonaco.editor.defineTheme('my-theme', {
            base: currentScheme() === 'light' ? 'vs' : 'vs-dark',
            inherit: true,
            rules: [],
            colors: {
                'editor.background': resolvePageColor('var(--neo-bg-secondary, #252525)', '#252525'),
                // the box around the current line: a small step from the editor's colour toward its text, faint under
                // any theme (left to Monaco, a fixed #eeeeee showed as a white box on a gray editor); with no theme both
                // sides fall back to the line the dark screen has
                'editor.lineHighlightBorder': resolveCssColor('color-mix(in srgb, var(--neo-text-primary, #282828) 4%, var(--neo-bg-secondary, #282828))', '#282828'),
                // the right-click menu is a menu: the app's menu colours (left to Monaco, white on every light theme)
                'menu.background': resolveCssColor('var(--neo-menu-bg, #2d2d2d)', '#2d2d2d'),
                'menu.foreground': resolveCssColor('var(--neo-text-primary, #f1f1f1)', '#f1f1f1'),
                'menu.selectionBackground': resolveCssColor('var(--neo-menu-item-hover-bg, #3d3d3d)', '#3d3d3d'),
                'menu.selectionForeground': resolveCssColor('var(--neo-text-primary, #f1f1f1)', '#f1f1f1'),
                'menu.border': sMenuBorder,
                'menu.separatorBackground': sMenuBorder,
                'scrollbarSlider.background': resolveCssColor(scrollbar.thumb, '#5c5c5c'),
                'scrollbarSlider.hoverBackground': resolveCssColor(scrollbar.thumbHover, '#868686'),
                'scrollbarSlider.activeBackground': resolveCssColor(scrollbar.thumbHover, '#868686'),
                // the command palette and the suggest list are menus: the menu's colours, a chosen row the selection's
                // (left to Monaco, a light theme got Monaco's blue row under the app's dark text)
                'quickInput.background': resolveCssColor('var(--neo-menu-bg, #2d2d2d)', '#2d2d2d'),
                'quickInput.foreground': resolveCssColor('var(--neo-text-primary, #f1f1f1)', '#f1f1f1'),
                'quickInputList.focusBackground': resolveCssColor('var(--neo-selected-bg, rgb(0, 83, 160))', '#0053a0'),
                'quickInputList.focusForeground': resolveCssColor('var(--neo-selected-text, rgb(243, 243, 243))', '#f3f3f3'),
                'list.activeSelectionBackground': resolveCssColor('var(--neo-selected-bg, rgb(0, 83, 160))', '#0053a0'),
                'list.activeSelectionForeground': resolveCssColor('var(--neo-selected-text, rgb(243, 243, 243))', '#f3f3f3'),
                'editorSuggestWidget.background': resolveCssColor('var(--neo-menu-bg, #2d2d2d)', '#2d2d2d'),
                'editorSuggestWidget.foreground': resolveCssColor('var(--neo-text-primary, #f1f1f1)', '#f1f1f1'),
                'editorSuggestWidget.selectedBackground': resolveCssColor('var(--neo-selected-bg, rgb(0, 83, 160))', '#0053a0'),
                'editorSuggestWidget.selectedForeground': resolveCssColor('var(--neo-selected-text, rgb(243, 243, 243))', '#f3f3f3'),
            },
        });
        sMonaco.editor.setTheme('my-theme');
    }, [sMonaco, sThemeVersion]);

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
            <Editor height="100%" width="100%" language={sCurrentLang} value={pText} theme="my-theme" onChange={handleChange} onMount={handleMount} options={monacoOptions} />
        </div>
    );
};
