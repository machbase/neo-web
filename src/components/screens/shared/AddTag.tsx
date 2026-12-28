import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus, LuSearch } from 'react-icons/lu';
import { Virtuoso } from 'react-virtuoso';
import { TAG_LIST_LIMIT, type CatalogSchema, type CatalogTable, type CatalogTag } from '@/api/repository/catalog';
import { Input } from '@/design-system/components';
import useOutsideClick from '@/hooks/useOutsideClick';
import { useTagSearch } from '../catalog/useTagSearch';
import styles from './OpenInTool.module.scss';

const ROW = 30;

export interface AddTagProps {
    table: CatalogTable;
    schema: CatalogSchema;
    tags: readonly CatalogTag[];
    picked: readonly string[];
    onPick: (aTag: string) => void;
}

/** One more tag, looked for by a part of its name. The list is in the flow: a dialog would cut it off. */
export const AddTag = (aProps: AddTagProps) => {
    const { t } = useTranslation();
    const [sIsOpen, setIsOpen] = useState(false);
    if (!sIsOpen)
        return (
            <button type="button" className={styles.add} onClick={() => setIsOpen(true)} data-testid="open-in-add-tag">
                <LuPlus size={13} />
                {t('group-widget.add.label')}
            </button>
        );
    return <TagList {...aProps} onClose={() => setIsOpen(false)} />;
};

const TagList = ({ table, schema, tags, picked, onPick, onClose }: AddTagProps & { onClose: () => void }) => {
    const { t } = useTranslation();
    const { text, setText, found, searching, error } = useTagSearch({
        table,
        schema,
        allTags: tags,
        tagCount: tags.length < TAG_LIST_LIMIT ? tags.length : Infinity,
    });
    const sBox = useRef<HTMLDivElement>(null);
    const close = useCallback(() => onClose(), [onClose]);
    useOutsideClick(sBox, close);
    const sLeft = found.filter(({ name }) => !picked.includes(name));
    const pick = (aTag: string) => {
        onPick(aTag);
        onClose();
    };
    return (
        <div ref={sBox} className={styles.addList}>
            <Input
                fullWidth
                autoFocus
                type="search"
                leftIcon={<LuSearch size={15} />}
                aria-label={t('series-editor.search-tags.label')}
                placeholder={t('series-editor.search-tags.label')}
                value={text}
                onChange={(aEvent) => setText(aEvent.target.value)}
                onKeyDown={(aEvent) => {
                    if (aEvent.key === 'Enter' && sLeft.length) pick(sLeft[0].name);
                    if (aEvent.key !== 'Escape') return;
                    aEvent.stopPropagation();
                    onClose();
                }}
                data-testid="open-in-tag-search"
            />
            {sLeft.length ? (
                <Virtuoso
                    style={{ height: Math.min(sLeft.length, 5) * ROW }}
                    fixedItemHeight={ROW}
                    data={sLeft}
                    itemContent={(_, { name }) => (
                        <button type="button" className={styles.option} title={name} onClick={() => pick(name)}>
                            {name}
                        </button>
                    )}
                />
            ) : (
                <p className={styles.note} role="status">
                    {searching ? t('workspace.shared.tags.searching.message') : (error ?? t('workspace.shared.tags.no-match.message'))}
                </p>
            )}
        </div>
    );
};
