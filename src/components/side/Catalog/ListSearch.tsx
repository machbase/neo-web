import { useTranslation } from 'react-i18next';
import { useRef, type ReactNode } from 'react';
import { LuSearch, LuX } from 'react-icons/lu';
import styles from './index.module.scss';

export interface ListSearchProps {
    value: string;
    onChange: (aValue: string) => void;
    placeholder: string;
    label: string;
    /** After the field: a filter. */
    children?: ReactNode;
    'data-testid': string;
}

/** The search field over a screen's list (#1610). `data-list-search`: choosing from the list puts the focus in it (chooseFromList). */
export const ListSearch = ({ value, onChange, placeholder, label, children, 'data-testid': testId }: ListSearchProps) => {
    const { t } = useTranslation();
    const sInput = useRef<HTMLInputElement>(null);
    const sClear = t('db-explorer.clear-search.label');
    return (
        <div className={styles.search}>
            <LuSearch size={16} aria-hidden />
            <input
                ref={sInput}
                type="text"
                value={value}
                placeholder={placeholder}
                aria-label={label}
                data-list-search=""
                data-testid={testId}
                onChange={(aEvent) => onChange(aEvent.target.value)}
                onKeyDown={(aEvent) => aEvent.key === 'Escape' && onChange('')}
            />
            {value ? (
                <button
                    type="button"
                    aria-label={sClear}
                    title={sClear}
                    data-testid={`${testId}-clear`}
                    onClick={() => {
                        onChange('');
                        sInput.current?.focus();
                    }}
                >
                    <LuX size={16} />
                </button>
            ) : null}
            {children}
        </div>
    );
};
