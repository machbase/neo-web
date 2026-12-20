import type { FileTabKind, TabRecord, TextFileKind } from '../types';
import { createPlainTitle, isLinkedFile } from '../unions';
import type { TabRules } from './index';

export function fileRule<K extends FileTabKind>(kind: K) {
    return {
        kind,
        openPolicy: 'multiple',
        resolveTitle: ({ payload: { fileLink } }: TabRecord<K>) =>
            createPlainTitle(isLinkedFile(fileLink) ? fileLink.file.name : fileLink.suggestedName),
    } as const;
}

export const textFileTabs = {
    sql: fileRule('sql'),
    tql: fileRule('tql'),
    json: fileRule('json'),
    csv: fileRule('csv'),
    md: fileRule('md'),
    txt: fileRule('txt'),
    html: fileRule('html'),
    css: fileRule('css'),
    js: fileRule('js'),
} satisfies TabRules<TextFileKind>;
