import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getTableList } from '@/api/repository/api';
import { E_TABLE_INFO, filterVisibleTableRows } from '@/components/side/DBExplorer/utils';
import { similarNames, tablesNamed, type SqlResult } from './sqlResult';
import styles from './Sql.module.scss';

export interface ErrorHintProps {
    result: SqlResult;
    /** Puts the name right in the editor. */
    onRename: (aResult: SqlResult, aFrom: string, aTo: string) => void;
    onOpenCatalog: () => void;
}

interface Missing {
    name: string;
    similar: string[];
}

/** The first table the failed statement names that this account cannot see: judged by the catalog, not by the error's words. */
const missingTable = async (aSql: string): Promise<Missing | undefined> => {
    const sNamed = tablesNamed(aSql);
    if (!sNamed.length) return undefined;
    const sAnswer: any = await getTableList();
    const sRows = sAnswer?.data?.rows;
    if (!Array.isArray(sRows)) return undefined;
    const sNames = filterVisibleTableRows(sRows).map((aRow: any) => String(aRow[E_TABLE_INFO.TB_NM]));
    const sKnown = new Set(sNames.map((aName: string) => aName.toUpperCase()));
    const name = sNamed.find((aName) => !sKnown.has(aName.toUpperCase()));
    return name ? { name, similar: similarNames(name, sNames) } : undefined;
};

export const ErrorHint = ({ result, onRename, onOpenCatalog }: ErrorHintProps) => {
    const { t } = useTranslation();
    const [sMissing, setMissing] = useState<Missing>();
    const { text, env } = result.statement;
    useEffect(() => {
        // a bridge's tables are not in this server's catalog
        if (env?.bridge) return;
        let sIsLive = true;
        missingTable(text).then(
            (aMissing) => sIsLive && setMissing(aMissing),
            () => undefined,
        );
        return () => {
            sIsLive = false;
        };
    }, [text, env?.bridge]);
    if (!sMissing) return null;
    return (
        <p className={styles.hint} data-testid="sql-error-hint">
            {sMissing.similar.length ? (
                <>
                    {t('workspace.sql.similar.label')}
                    {sMissing.similar.map((aName) => (
                        <button
                            key={aName}
                            type="button"
                            className={styles.link}
                            title={t('workspace.sql.similar.tooltip', { name: aName, missing: sMissing.name })}
                            onClick={() => onRename(result, sMissing.name, aName)}
                        >
                            {aName}
                        </button>
                    ))}
                </>
            ) : (
                <>
                    {t('workspace.sql.no-table.message', { name: sMissing.name })}
                    <button type="button" className={styles.link} onClick={onOpenCatalog}>
                        {t('workspace.sql.look-catalog.label')}
                    </button>
                </>
            )}
        </p>
    );
};
