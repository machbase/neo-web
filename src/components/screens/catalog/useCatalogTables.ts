import { useTranslation } from 'react-i18next';
import { useCallback } from 'react';
import { atom, useRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { isSameCatalogTable, listCatalogTables, type CatalogTable } from '@/api/repository/catalog';
import { StatementError } from '@/api/repository/sysTable';
import { registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import { gCatalogTarget, type CatalogTarget } from '@/recoil/catalog';
import type { StageFileRef } from '@/recoil/stages';

/** The tables this account sees: the side panel's list and the screen's. */
const gCatalogTables = atom<{ tables: readonly CatalogTable[]; loading: boolean; error?: { reason?: string }; loadedAt?: number }>({
    key: 'gCatalogTables',
    default: { tables: [], loading: false },
    // another account's tables
    effects: [({ resetSelf }) => registerTabSessionExit(() => resetSelf())],
});

/** The stage file shown in place of a table, and what the table was then: a table asked for after it takes its place. */
const gCatalogFile = atom<{ file: StageFileRef; over: CatalogTarget | null } | null>({
    key: 'gCatalogFile',
    default: null,
    effects: [({ resetSelf }) => registerTabSessionExit(() => resetSelf())],
});

let sLatest = 0;

export const useCatalogTables = () => {
    const { t } = useTranslation();
    const [sState, setState] = useRecoilState(gCatalogTables);
    const [sTarget, setTarget] = useRecoilState(gCatalogTarget);
    const [sFile, setFile] = useRecoilState(gCatalogFile);

    const reload = useCallback(async () => {
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        const isStale = () => sRequest !== sLatest || sSession !== getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        try {
            const tables = await listCatalogTables();
            if (!isStale()) setState({ tables, loading: false, loadedAt: Date.now() });
        } catch (aError) {
            if (!isStale())
                setState((aState) => ({ ...aState, loading: false, error: aError instanceof StatementError ? { reason: aError.reason } : undefined }));
        }
    }, [setState]);

    // with none asked for, the first one with a chart to show
    const current = sTarget
        ? sState.tables.find((aTable) => isSameCatalogTable(aTable, { ...sTarget, name: sTarget.table }))
        : (sState.tables.find(({ kind }) => kind === 'TAG') ?? sState.tables[0]);
    // the open one stays as it is: its tags and period with it
    const pick = (aTable: CatalogTable) => {
        setFile(null);
        if (!current || !isSameCatalogTable(aTable, current)) setTarget({ database: aTable.database, user: aTable.user, table: aTable.name });
    };

    const pickFile = ({ stage, path }: StageFileRef) => setFile({ file: { stage, path }, over: sTarget });

    const error = sState.error && (sState.error.reason || t('workspace.no-response.error'));
    return { ...sState, error, target: sTarget, current, file: sFile && sFile.over === sTarget ? sFile.file : undefined, pick, pickFile, reload };
};
