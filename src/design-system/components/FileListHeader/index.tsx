import { useTranslation } from 'react-i18next';
import React from 'react';
import styles from './index.module.scss';

export interface FileListHeaderProps {
    columns?: string[];
    className?: string;
    style?: React.CSSProperties;
}

const FileListHeader = React.forwardRef<HTMLDivElement, FileListHeaderProps>(
    ({ columns, className, style }, ref) => {
        const { t } = useTranslation();
        const displayedColumns = columns ?? [t('file-picker.name.label'), t('file-picker.modified.label'), t('file-picker.size.label')];
        return (
            <div ref={ref} className={`${styles['file-list-header']} ${className ?? ''}`} style={style}>
                {displayedColumns.map((column, index) => (
                    <span key={index} className={styles['file-list-header__column']}>
                        {column}
                    </span>
                ))}
            </div>
        );
    }
);

FileListHeader.displayName = 'FileListHeader';

export default FileListHeader;
