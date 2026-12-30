import type { Dispatch, SetStateAction } from 'react';

export type Conversion = 'editing' | 'awaiting-tables' | 'awaiting-columns' | 'ready' | 'failed';
export type RowKey = string;
export type DraftKey = {
    rowKey: RowKey;
    tableRevision: number;
    conversion?: Conversion;
    promotedTag?: boolean;
    // Undefined before a catalog match, null after a source change, tables after a successful read.
    columns?: { source: string; tables?: any[] } | null;
};
export type ColumnUpdate = { index: number; tables: any[]; request: string };
export type ColumnResult = 'applied' | 'mixed' | 'stale';
export type TransformKey = { key: string; rev: number };
export type DraftRows = { panel: any; keys: DraftKey[]; transforms: TransformKey[]; serial: number };
export type PanelSetter = Dispatch<SetStateAction<any>>;
export interface BlockProps {
    rowKey?: RowKey;
    rowIndex?: (key: RowKey, revision?: number) => number;
    commitTable?: () => void;
    tableRevision?: number;
    conversion?: Conversion;
    columns?: DraftKey['columns'];
    isResolved?: (index: number) => boolean;
    pBlockInfo: any;
    pPanelOption: any;
    pVariables: any[];
    pTableList: any[];
    pGetTables: () => unknown;
    pSetPanelOption: PanelSetter;
    syncPanel?: PanelSetter & ((update: (panel: any, key: DraftKey) => any, metadata: ColumnUpdate) => ColumnResult);
    markDirty?: () => void;
    pBlockOrder: number;
    pBlockCount: { addable: boolean };
    pShouldFocusTag?: boolean;
    pVisible?: boolean;
    pType?: string;
}
