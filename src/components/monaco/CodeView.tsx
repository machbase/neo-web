import { useEffect, useMemo, useState } from 'react';
import { useMonaco } from '@monaco-editor/react';
import { registerLspLanguages } from '@/lsp/languages';
import { EDITOR_THEME, useEditorTheme } from './useEditorTheme';
import styles from './CodeView.module.scss';

export interface CodeLine {
    text: string;
    /** In a comparison: a line added or taken out. */
    mark?: '+' | '-';
}

export interface CodeViewProps {
    /** Monaco's language id: sql, tql, json… */
    language: string;
    /** The text, or a comparison's lines. */
    text: string | readonly CodeLine[];
    /** The numbers in front of the lines (a comparison shows + and − there). */
    numbered?: boolean;
    /** Runs of lines, as [from, to), kept behind a button until they are asked for. */
    folds?: readonly (readonly [number, number])[];
    'data-testid'?: string;
}

/** Monaco draws a space as a no-break one; as an ordinary one the lines wrap and copy as they were written. */
const plainSpaces = (aHtml: string) => aHtml.replace(/\u00a0|&#160;|&nbsp;/g, ' ');

/** Read-only code in the editor's colours, as tall as its lines: a preview, a comparison, a statement in a list. */
export const CodeView = ({ language, text, numbered = true, folds, 'data-testid': testId }: CodeViewProps) => {
    const sMonaco = useMonaco();
    useEditorTheme(sMonaco);
    const sLines = useMemo<readonly CodeLine[]>(() => (typeof text === 'string' ? text.split(/\r\n|\r|\n/).map((aText) => ({ text: aText })) : text), [text]);
    const [sColored, setColored] = useState<{ lines: readonly CodeLine[]; html: string[] }>();

    useEffect(() => {
        if (!sMonaco) return;
        let sLive = true;
        registerLspLanguages(sMonaco);
        // the token colours are put in the page with the first element Monaco colours itself
        void sMonaco.editor.colorizeElement(document.createElement('div'), { theme: EDITOR_THEME, mimeType: 'text/plain' });
        sMonaco.editor
            .colorize(sLines.map((aLine) => aLine.text).join('\n'), language, {})
            .then((aHtml) => sLive && setColored({ lines: sLines, html: aHtml.split('<br/>').map(plainSpaces) }))
            .catch(() => undefined);
        return () => {
            sLive = false;
        };
    }, [sMonaco, sLines, language]);

    const [sOpened, setOpened] = useState<readonly number[]>([]);
    const sHtml = sColored?.lines === sLines ? sColored.html : undefined;
    const sIsDiff = typeof text !== 'string';

    return (
        <div className={styles.code} data-code data-testid={testId}>
            {sLines.map((aLine, aIndex) => {
                const sFold = folds?.find(([aFrom, aTo]) => aIndex >= aFrom && aIndex < aTo && !sOpened.includes(aFrom));
                if (sFold && aIndex !== sFold[0]) return null;
                if (sFold)
                    return (
                        <div key={aIndex}>
                            <i />
                            <button type="button" onClick={() => setOpened([...sOpened, sFold[0]])}>{`Show ${sFold[1] - sFold[0]} unchanged lines`}</button>
                        </div>
                    );
                return (
                    <div key={aIndex} className={aLine.mark === '+' ? styles.added : aLine.mark === '-' ? styles.removed : undefined}>
                        {sIsDiff ? <i>{aLine.mark === '-' ? '−' : aLine.mark}</i> : numbered ? <i>{aIndex + 1}</i> : null}
                        {sHtml?.[aIndex] === undefined ? <span>{aLine.text}</span> : <span dangerouslySetInnerHTML={{ __html: sHtml[aIndex] }} />}
                    </div>
                );
            })}
        </div>
    );
};
