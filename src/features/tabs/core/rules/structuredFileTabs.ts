import type { StructuredFileKind } from '../types';
import type { TabRules } from './index';
import { fileRule } from './textFileTabs';

export const structuredFileTabs = {
    wrk: fileRule('wrk'),
    dsh: fileRule('dsh'),
    taz: fileRule('taz'),
} satisfies TabRules<StructuredFileKind>;
