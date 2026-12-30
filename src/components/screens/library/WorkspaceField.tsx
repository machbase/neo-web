import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck } from 'react-icons/lu';
import { createWorkspace, isNameTooLong, type Workspace, type WorkspaceFailure, type WorkspaceList } from '@/api/repository/workspaceDocs';
import type { SetupReport } from '@/api/repository/ownTableSetup';
import { Dropdown, Input } from '@/design-system/components';
import { pathName, pathOf, shortPathName, useLibrary, workspaceName } from './useLibrary';
import styles from './Workspaces.module.scss';

/** In place of a workspace's id: one that is to be made with what is saved in it. */
const NEW = '+';
export const MAX_WORKSPACE_NAME = 80;

/** What is wrong with a name for a workspace, or (`aIsFolder`) a folder, as a key; empty when nothing is. */
export const workspaceNameError = (aName: string, aOthers: readonly string[], aIsFolder = false) =>
    !aName
        ? 'workspace.library.name.error'
        : aOthers.includes(aName)
          ? aIsFolder
              ? 'workspace.library.folder.taken.error'
              : 'workspace.library.workspace.taken.error'
          : isNameTooLong(aName)
            ? 'workspace.library.name-long.error'
            : '';

/** Where a new document goes: the workspace or folder of the document looked at last, one picked, or one made with it. */
export const useWorkspaceChoice = (aInitial?: string) => {
    const { t } = useTranslation();
    const { workspaces, currentWorkspace, addWorkspace, rememberWorkspace } = useLibrary();
    const [sPicked, setPicked] = useState(aInitial);
    const [sName, setName] = useState('');
    const [sError, setError] = useState('');
    const value = sPicked === NEW || workspaces.some(({ id }) => id === sPicked) ? sPicked! : currentWorkspace;

    /** Answers the workspace's id, made now if it is a new one. Undefined when what was picked will not do, which the field says. */
    const settle = async (aList: WorkspaceList, aReport?: SetupReport): Promise<{ ok: true; data: string } | WorkspaceFailure | undefined> => {
        if (value !== NEW) {
            // deleted in another window since it was picked
            if (!aList.workspaces.some(({ id }) => id === value)) return void setError('workspace.library.workspace.gone.error');
            rememberWorkspace(value);
            return { ok: true, data: value };
        }
        const sNew = sName.trim();
        const sReason = workspaceNameError(
            sNew,
            aList.workspaces.filter(({ parent }) => !parent).map((aOne) => workspaceName(aOne, t)),
        );
        if (sReason) return void setError(sReason);
        const sResult = await createWorkspace(sNew, undefined, aReport);
        if (!sResult.ok) return sResult;
        // what is saved in it may still fail: the next try finds it there
        addWorkspace(sResult.data);
        setPicked(sResult.data.id);
        rememberWorkspace(sResult.data.id);
        return { ok: true, data: sResult.data.id };
    };

    return {
        workspaces,
        value,
        isNew: value === NEW,
        name: sName,
        error: sError,
        /** Whether a document is in the workspace picked. */
        holds: ({ workspace }: { workspace: string }) => workspace === value,
        pick: (aId: string) => {
            setPicked(aId);
            setError('');
        },
        rename: (aName: string) => {
            setName(aName);
            setError('');
        },
        settle,
    };
};

export const WorkspaceField = ({ choice, onEnter }: { choice: ReturnType<typeof useWorkspaceChoice>; onEnter: () => void }) => {
    const { t } = useTranslation();
    const { workspaces, value, isNew, name, error } = choice;
    const options = [...workspaces.map((aOne: Workspace) => ({ value: aOne.id, label: shortPathName(workspaces, aOne.id, t) })), { value: NEW, label: t('workspace.library.workspace.new.label') }];
    return (
        <>
            <Dropdown.Root className={styles.field} fullWidth label={t('workspace.library.workspace.title')} options={options} value={value} onChange={choice.pick}>
                <Dropdown.Trigger data-testid="library-workspace-field" aria-label={t('workspace.library.workspace.title')} />
                <Dropdown.Menu>
                    <Dropdown.List>
                        {(aOption, aIndex) => {
                            // a folder is under what it is in
                            const sPath = pathOf(workspaces, aOption.value);
                            return (
                                <Dropdown.Option key={aOption.value} option={aOption} index={aIndex}>
                                    <span className={styles.option} style={{ paddingLeft: Math.max(0, sPath.length - 1) * 16 }} title={pathName(workspaces, aOption.value, t) || undefined}>
                                        {sPath.length ? workspaceName(sPath[sPath.length - 1], t) : aOption.label}
                                    </span>
                                    {aOption.value === value ? <LuCheck size={12} aria-hidden /> : null}
                                </Dropdown.Option>
                            );
                        }}
                    </Dropdown.List>
                </Dropdown.Menu>
            </Dropdown.Root>
            {isNew ? (
                <Input
                    className={styles.field}
                    label={t('workspace.library.workspace.new-name.label')}
                    fullWidth
                    autoFocus
                    autoComplete="off"
                    maxLength={MAX_WORKSPACE_NAME}
                    value={name}
                    placeholder={t('workspace.library.workspace.name.placeholder')}
                    error={error ? t(error) : undefined}
                    onChange={(aEvent) => choice.rename(aEvent.target.value)}
                    onKeyDown={(aEvent) => aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing && onEnter()}
                    data-testid="library-workspace-new"
                />
            ) : error ? (
                <p className={styles.refused} role="alert">
                    {t(error)}
                </p>
            ) : null}
        </>
    );
};
