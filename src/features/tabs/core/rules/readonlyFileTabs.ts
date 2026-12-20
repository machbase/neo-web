import type { ReadonlyFileKind, TabRecord } from '../types';
import { createPlainTitle, isLinkedFile } from '../unions';
import type { TabRules } from './index';

function readOnlyRule<K extends ReadonlyFileKind>(kind: K) {
    return {
        kind,
        openPolicy: 'multiple',
        resolveTitle: ({ payload: { fileSource } }: TabRecord<K>) =>
            createPlainTitle(isLinkedFile(fileSource) ? fileSource.file.name : fileSource.displayName),
    } as const;
}

export const readonlyFileTabs = {
    image: readOnlyRule('image'),
    unknown: readOnlyRule('unknown'),
} satisfies TabRules<ReadonlyFileKind>;
