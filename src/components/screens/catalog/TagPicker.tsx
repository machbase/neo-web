import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LuSearch, LuTag } from 'react-icons/lu';
import { Virtuoso } from 'react-virtuoso';
import { Checkbox, Input } from '@/design-system/components';
import useOutsideClick from '@/hooks/useOutsideClick';
import { formatCount, MAX_TAGS } from './catalogModel';
import { LatestValue } from './LatestValue';
import type { TableData } from './useTableData';
import { useTagSearch } from './useTagSearch';
import styles from './Catalog.module.scss';

const ROW = 34;

export interface TagPickerProps {
    data: TableData;
    value: string;
    onChange: (aTags: readonly string[]) => void;
}

/** The picked tags, and the list they are picked from (#1610): one to four at a time. */
export const TagPicker = ({ data, value, onChange }: TagPickerProps) => {
    const { t } = useTranslation();
    const [sIsOpen, setIsOpen] = useState(false);
    const sBox = useRef<HTMLDivElement>(null);
    const sButton = useRef<HTMLButtonElement>(null);
    const { tags, tagCount } = data;
    const close = useCallback(() => setIsOpen(false), []);
    const closeToButton = () => {
        close();
        sButton.current?.focus();
    };
    useOutsideClick(sBox, close);

    const sNames = tags.length ? tags.join(', ') : t('workspace.catalog.pick-tags.label');
    return (
        <div
            className={styles.picker}
            ref={sBox}
            onKeyDown={(aEvent) => {
                if (aEvent.key !== 'Escape' || !sIsOpen) return;
                aEvent.stopPropagation();
                closeToButton();
            }}
        >
            <button
                ref={sButton}
                type="button"
                className={styles.pickerButton}
                aria-haspopup="dialog"
                aria-expanded={sIsOpen}
                title={sNames}
                onClick={() => setIsOpen(!sIsOpen)}
                data-testid="catalog-tags"
            >
                <LuTag size={15} aria-hidden />
                <span>{sNames}</span>
                <small>{t('workspace.catalog.picked-tags.label', { picked: tags.length, total: formatCount(tagCount) })}</small>
            </button>
            {sIsOpen ? <TagList data={data} value={value} onChange={onChange} onClose={closeToButton} /> : null}
        </div>
    );
};

const TagList = ({ data, value, onChange, onClose }: TagPickerProps & { onClose: () => void }) => {
    const { t } = useTranslation();
    const { table, schema, tags } = data;
    const { text, setText, found, searching, error } = useTagSearch(data);
    const sInput = useRef<HTMLInputElement>(null);
    useEffect(() => sInput.current?.focus(), []);

    const toggle = (aTag: string) => onChange(tags.includes(aTag) ? tags.filter((aPicked) => aPicked !== aTag) : [...tags, aTag]);
    return (
        <div className={styles.tagList} role="dialog" aria-label={t('workspace.catalog.pick-tags.label')} data-testid="catalog-tag-list">
            <Input
                ref={sInput}
                fullWidth
                type="search"
                leftIcon={<LuSearch size={15} />}
                aria-label={t('workspace.catalog.search-tags.label')}
                placeholder={t('workspace.catalog.search-tags.label')}
                value={text}
                onChange={(aEvent) => setText(aEvent.target.value)}
                data-testid="catalog-tag-search"
            />
            {found.length ? (
                <Virtuoso
                    className={styles.tagRows}
                    style={{ height: Math.min(found.length, 8) * ROW }}
                    fixedItemHeight={ROW}
                    data={found as { name: string; unit?: string }[]}
                    computeItemKey={(_, { name }) => name}
                    itemContent={(_, { name, unit }) => {
                        const sIsPicked = tags.includes(name);
                        return (
                            <div className={styles.tagRow}>
                                <label title={name}>
                                    <Checkbox
                                        size="sm"
                                        checked={sIsPicked}
                                        disabled={sIsPicked ? tags.length === 1 : tags.length >= MAX_TAGS}
                                        onChange={() => toggle(name)}
                                        aria-label={name}
                                    />
                                    <span>{name}</span>
                                </label>
                                <button
                                    type="button"
                                    className={styles.link}
                                    aria-label={t('workspace.catalog.only-tag.aria-label', { name })}
                                    onClick={() => onChange([name])}
                                >
                                    {t('workspace.catalog.only.label')}
                                </button>
                                <small>{schema && value ? <LatestValue table={table} schema={schema} tag={name} value={value} unit={unit} /> : null}</small>
                            </div>
                        );
                    }}
                />
            ) : (
                <p className={styles.quiet} role="status">
                    {searching ? t('workspace.catalog.searching.message') : (error ?? t('workspace.catalog.no-tags-match.message'))}
                </p>
            )}
            <footer>
                <span>
                    {tags.length >= MAX_TAGS
                        ? t('workspace.catalog.most-tags.hint', { most: MAX_TAGS })
                        : tags.length === 1
                          ? t('workspace.catalog.least-tags.hint')
                          : t('workspace.catalog.pick-tags.hint', { most: MAX_TAGS })}
                </span>
                <button type="button" className={styles.link} onClick={onClose}>
                    {t('common.close.label')}
                </button>
            </footer>
        </div>
    );
};
