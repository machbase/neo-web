import type { KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck } from 'react-icons/lu';
import styles from './PickList.module.scss';

export interface PickRow {
    key: string;
    icon: ReactNode;
    name: string;
    detail: string;
    /** At the end of the row. */
    note?: string;
    /** The note is something to look out for. */
    warn?: boolean;
    /** In already: ticked, and cannot be taken out here. */
    isIn?: boolean;
    /** Why it cannot be picked now, in place of the note. A picked row can always be let go. */
    locked?: string;
}

export interface PickListProps {
    /** What the rows are, for a screen reader. */
    label: string;
    groups: readonly { title: string; rows: readonly PickRow[] }[];
    picked: readonly string[];
    onToggle: (aKey: string) => void;
    /** In place of the rows, when there is none. */
    empty: ReactNode;
    /** In px. */
    height?: number;
    'data-testid'?: string;
}

/** Up and Down go to the row before and after. */
const handleKey = (aEvent: KeyboardEvent<HTMLElement>) => {
    const sStep = aEvent.key === 'ArrowDown' ? 1 : aEvent.key === 'ArrowUp' ? -1 : 0;
    if (!sStep) return;
    aEvent.preventDefault();
    const sRows = [...aEvent.currentTarget.querySelectorAll<HTMLElement>('[role="checkbox"]:not(:disabled)')];
    sRows[sRows.indexOf(document.activeElement as HTMLElement) + sStep]?.focus();
};

/** A list to pick several rows from, under a title each (#1610). The caller keeps what is picked, and says which rows cannot be. */
export const PickList = ({ label, groups, picked, onToggle, empty, height = 300, 'data-testid': testId }: PickListProps) => {
    const { t } = useTranslation();
    const sGroups = groups.filter(({ rows }) => rows.length);
    return (
        <div
            className={styles.list}
            role="group"
            aria-label={label}
            style={{ '--list-height': `${height}px` } as React.CSSProperties}
            onKeyDown={handleKey}
            data-testid={testId}
        >
            {sGroups.length
                ? sGroups.map(({ title, rows }) => [
                      <h4 key={title}>{title}</h4>,
                      ...rows.map((aRow) => {
                          const sIsOn = aRow.isIn || picked.includes(aRow.key);
                          const sLocked = sIsOn ? undefined : aRow.locked;
                          return (
                              <button
                                  key={aRow.key}
                                  type="button"
                                  role="checkbox"
                                  aria-checked={sIsOn}
                                  disabled={aRow.isIn || !!sLocked}
                                  onClick={() => onToggle(aRow.key)}
                                  data-testid={testId && `${testId}-${aRow.key}`}
                              >
                                  <i className={styles.box} aria-hidden>
                                      {sIsOn ? <LuCheck size={12} /> : null}
                                  </i>
                                  <i aria-hidden>{aRow.icon}</i>
                                  <span>
                                      <b title={aRow.name}>{aRow.name}</b>
                                      <em>{aRow.detail}</em>
                                  </span>
                                  {aRow.isIn || sLocked || aRow.note ? (
                                      <small className={aRow.warn && !aRow.isIn && !sLocked ? styles.warn : undefined}>
                                          {aRow.isIn ? t('workspace.shared.picked.label') : (sLocked ?? aRow.note)}
                                      </small>
                                  ) : null}
                              </button>
                          );
                      }),
                  ])
                : empty}
        </div>
    );
};
