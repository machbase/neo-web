import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LuChevronRight, LuHouse, LuX } from 'react-icons/lu';
import { useWorkspace } from './workspace';

export function PageTitle({
    title,
    description,
    actions,
    group,
}: {
    title: string;
    description?: ReactNode;
    actions?: ReactNode;
    group: string;
}) {
    const { page } = useWorkspace();
    return (
        <>
            <div className="nw-breadcrumb">
                <button className="nw-text" onClick={() => page('home')}>
                    <LuHouse />
                    Home
                </button>
                <LuChevronRight />
                {group}
            </div>
            <header className="nw-heading">
                <div>
                    <h1>{title}</h1>
                    {description && <p>{description}</p>}
                </div>
                {actions && <div className="nw-line">{actions}</div>}
            </header>
        </>
    );
}

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
    const ref = useRef<HTMLDialogElement>(null);
    const label = useId();
    useEffect(() => {
        const dialog = ref.current;
        dialog?.showModal();
        return () => dialog?.close();
    }, []);
    return (
        <dialog ref={ref} className="nw-dialog nw-form" onCancel={onClose} aria-labelledby={label}>
            <div className="nw-between">
                <h2 id={label}>{title}</h2>
                <button className="nw-icon" aria-label="Close dialog" onClick={onClose}>
                    <LuX />
                </button>
            </div>
            {children}
        </dialog>
    );
}

export function Empty({ children, error = false }: { children: ReactNode; error?: boolean }) {
    return (
        <div className={'nw-empty' + (error ? ' nw-error' : '')} role={error ? 'alert' : 'status'}>
            {children}
        </div>
    );
}

export function DataGrid({
    columns,
    rows,
    sort = true,
    onRow,
    selected,
}: {
    columns: string[];
    rows: unknown[][];
    sort?: boolean;
    onRow?: (row: unknown[]) => void;
    selected?: unknown[];
}) {
    const [order, setOrder] = useState({ col: -1, dir: 1 });
    const [cell, setCell] = useState<{ name: string; text: string }>();
    const data =
        !sort || order.col < 0
            ? rows
            : rows
                  .slice()
                  .sort(
                      (a, b) =>
                          order.dir *
                          String(a[order.col] ?? '').localeCompare(String(b[order.col] ?? ''), undefined, { numeric: true }),
                  );
    return (
        <div className="nw-grid">
            <table>
                <thead>
                    <tr>
                        {columns.map((c, i) => (
                            <th key={i}>
                                {sort ? (
                                    <button onClick={() => setOrder({ col: i, dir: order.col === i ? -order.dir : 1 })}>
                                        {c}
                                        {order.col === i ? (order.dir > 0 ? ' ↑' : ' ↓') : ''}
                                    </button>
                                ) : (
                                    c
                                )}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {data.map((row, idx) => (
                        <tr key={idx} className={row === selected ? 'is-selected' : ''} onClick={() => onRow?.(row)}>
                            {row.map((val, i) => {
                                const text = typeof val === 'object' ? JSON.stringify(val, null, 2) : String(val);
                                return (
                                    <td key={i}>
                                        {val == null ? (
                                            <em>NULL</em>
                                        ) : (
                                            <button
                                                title={text}
                                                onClick={(e) => {
                                                    if (onRow && !e.altKey) return;
                                                    setCell({ name: columns[i], text });
                                                }}
                                            >
                                                {text || '""'}
                                            </button>
                                        )}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
            {cell && (
                <Dialog title={cell.name} onClose={() => setCell(undefined)}>
                    <pre>{cell.text}</pre>
                </Dialog>
            )}
        </div>
    );
}
