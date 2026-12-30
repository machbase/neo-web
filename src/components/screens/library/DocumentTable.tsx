import { useTranslation } from 'react-i18next';
import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { kindIcon, kindName } from './documentKinds';
import { pathName, shortPathName, useLibrary } from './useLibrary';
import styles from './DocumentTable.module.scss';

/** The documents in a table, the one saved last first: all that is said here the list has already. */
export const DocumentTable = ({ docs, onOpen }: { docs: readonly WorkspaceDoc[]; onOpen: (aDoc: WorkspaceDoc) => void }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { workspaces } = useLibrary();
    return (
        <div className={styles.table} data-testid="library-table">
            <table>
                <thead>
                    <tr>
                        <th scope="col">{t('common.name.label')}</th>
                        <th scope="col" className={styles.kind}>
                            {t('workspace.library.table.kind.label')}
                        </th>
                        <th scope="col" className={styles.place}>
                            {t('workspace.library.table.place.label')}
                        </th>
                        <th scope="col" className={styles.version}>
                            {t('workspace.library.table.version.label')}
                        </th>
                        <th scope="col" className={styles.saved}>
                            {t('workspace.library.table.saved.label')}
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {docs.map((aDoc) => (
                        <tr key={aDoc.id} onClick={() => onOpen(aDoc)}>
                            <td>
                                {/* its press is the row's */}
                                <button type="button" title={aDoc.name} data-testid={`library-table-${aDoc.id}`}>
                                    <i aria-hidden>{icons(kindIcon(aDoc.kind))}</i>
                                    <span>{aDoc.name}</span>
                                </button>
                            </td>
                            <td className={styles.kind}>{kindName(aDoc.kind, t)}</td>
                            <td className={styles.place} title={pathName(workspaces, aDoc.workspace, t)}>
                                {shortPathName(workspaces, aDoc.workspace, t)}
                            </td>
                            <td className={styles.version}>{aDoc.version}</td>
                            <td className={styles.saved}>{shortTime(aDoc.updated)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {docs.length ? null : <p>{t('workspace.library.no-match.message')}</p>}
        </div>
    );
};
