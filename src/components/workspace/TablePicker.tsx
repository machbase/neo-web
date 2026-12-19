import type { Table } from './catalog';
export function TablePicker({
    items,
    value,
    onChange,
    label = 'Table',
    disabled = false,
}: {
    disabled?: boolean;
    items: Table[];
    value: string;
    onChange: (name: string) => void;
    label?: string;
}) {
    return (
        <select disabled={disabled} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Choose a table</option>
            {items.map((t) => (
                <option key={t.full} value={t.full}>
                    {t.full} · {t.kind}
                </option>
            ))}
        </select>
    );
}
