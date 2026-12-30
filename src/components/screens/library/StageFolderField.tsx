import { useTranslation } from 'react-i18next';
import { MdOutlineKeyboardArrowDown } from 'react-icons/md';
import type { StageFolders } from '@/api/repository/stages';
import { Combobox, Input } from '@/design-system/components';
import styles from './SaveResultModal.module.scss';

export interface StageFolderFieldProps {
    id: string;
    /** From the stage's folder, without a slash at its end; '' is the stage's own. */
    value: string;
    /** The folders the stage has: undefined while they are read, `unlisted` when they are not all known. */
    folders: StageFolders | 'unlisted' | undefined;
    disabled?: boolean;
    error?: string;
    onChange: (aFolder: string) => void;
}

/**
 * Which folder of a stage a file goes in (#1610). The server makes no folder, so it is one of those there are, or the stage's own,
 * always the first of the list. With no other it is that one; where the list cannot be had the folder is typed.
 */
export const StageFolderField = ({ id, value, folders, disabled, error, onChange }: StageFolderFieldProps) => {
    const { t } = useTranslation();
    const sLabel = t('workspace.library.export.folder.label');
    const sTop = t('workspace.library.export.folder.placeholder');
    if (folders === 'unlisted')
        return (
            <Input
                id={id}
                label={sLabel}
                fullWidth
                autoComplete="off"
                placeholder={sTop}
                value={value}
                disabled={disabled}
                error={error}
                helperText={t('workspace.library.export.folder.hint')}
                onChange={(aEvent) => onChange(aEvent.target.value)}
                data-testid="library-export-folder"
            />
        );
    return (
        <Combobox.Root
            label={sLabel}
            fullWidth
            className={styles.folder}
            placeholder={t('workspace.library.export.folder.search.placeholder')}
            disabled={disabled || !folders?.length}
            options={[{ value: '', label: sTop, testId: 'library-export-folder-top' }, ...(folders ?? []).map((aFolder) => ({ value: aFolder, label: aFolder, tooltip: aFolder }))]}
            value={value}
            onChange={onChange}
        >
            <Combobox.Input id={id} data-testid="library-export-folder" />
            <Combobox.Trigger icon={<MdOutlineKeyboardArrowDown size={16} />} />
            <Combobox.Dropdown>
                <Combobox.List />
            </Combobox.Dropdown>
        </Combobox.Root>
    );
};
