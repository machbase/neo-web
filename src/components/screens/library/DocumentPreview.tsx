import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useMemo, type ReactNode } from 'react';
import { CodeView } from '@/components/monaco/CodeView';
import { classifyTazDocumentError, localizeTazDocumentError } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import { boardContentError, localizeOpenFileError, readDshContent } from '@/components/newBoard/openFileContent';
import { decodeTaz } from '@/features/tabs/codecs/tazCodec';
import { languageOf } from './documentKinds';
import styles from './Library.module.scss';

const CELL_LANGUAGES: Readonly<Record<string, string>> = { sql: 'sql', tql: 'tql', shell: 'go' };
const textOf = (aValue: unknown) => (typeof aValue === 'string' ? aValue : aValue == null ? '' : JSON.stringify(aValue, null, 4));

const Parts = ({ items }: { items: { title: string; kind?: string; detail?: string }[] }) => (
    <ul className={styles.parts}>
        {items.map((aItem, aIndex) => (
            <li key={aIndex}>
                <b>{aItem.title}</b>
                {aItem.kind ? <span>{aItem.kind}</span> : null}
                {aItem.detail ? <code>{aItem.detail}</code> : null}
            </li>
        ))}
    </ul>
);

const unique = (aValues: unknown[]) => [...new Set(aValues.filter((aValue): aValue is string => typeof aValue === 'string' && aValue !== ''))].join(', ');

/** What a version holds: its text in the editor's colours, or the panels, charts and cells it is made of. */
const contentOf = (aKind: string, aContent: string, t: TFunction): ReactNode => {
    const parseBoard = () => {
        const parsed = JSON.parse(aContent);
        const error = boardContentError(aKind, parsed);
        if (error) throw new Error(localizeOpenFileError(error, t));
        return parsed;
    };
    if (aKind === 'dsh') {
        const sPanels = readDshContent(parseBoard()).dashboard.panels as any[];
        if (!sPanels.length) return <p className={styles.note}>{t('workspace.library.no-panels.message')}</p>;
        return <Parts items={sPanels.map((aPanel) => ({ title: aPanel?.title || t('workspace.library.untitled.label'), kind: aPanel?.type, detail: unique((aPanel?.blockList ?? []).map((aBlock: any) => aBlock?.table)) }))} />;
    }
    if (aKind === 'taz') {
        const { panels } = decodeTaz(aContent);
        if (!panels.length) return <p className={styles.note}>{t('workspace.library.no-charts.message')}</p>;
        return (
            <Parts
                items={panels.map((aPanel) => ({
                    title: aPanel.title,
                    kind: unique(aPanel.query.tagSet.map((aSeries) => aSeries.table)),
                    detail: unique(aPanel.query.tagSet.map((aSeries) => aSeries.sourceTagName)),
                }))}
            />
        );
    }
    if (aKind === 'wrk') {
        const sCells: { type: string; contents?: unknown }[] = parseBoard().data;
        if (!sCells.length) return <p className={styles.note}>{t('workspace.library.no-cells.message')}</p>;
        return (
            <div className={styles.cells}>
                {sCells.map((aCell, aIndex) => {
                    const sLanguage = CELL_LANGUAGES[aCell?.type];
                    const sText = textOf(aCell?.contents);
                    return sLanguage ? <CodeView key={aIndex} language={sLanguage} text={sText} /> : <p key={aIndex}>{sText}</p>;
                })}
            </div>
        );
    }
    return <CodeView language={languageOf(aKind) ?? 'json'} text={aContent} />;
};

export const DocumentPreview = ({ kind, content }: { kind: string; content: string }) => {
    const { t } = useTranslation();
    const sBody = useMemo(() => {
        try {
            return contentOf(kind, content, t);
        } catch (aError) {
            const tazError = classifyTazDocumentError(aError);
            const reason = tazError ? localizeTazDocumentError(tazError, t) : aError instanceof Error ? aError.message : String(aError);
            // damaged, or not of its kind: what it holds, as it is
            return (
                <>
                    <p className={styles.note}>{t('workspace.library.preview.error', { kind, reason })}</p>
                    <CodeView language="json" text={content} />
                </>
            );
        }
    }, [kind, content, t]);
    return <>{sBody}</>;
};
