import { LuArrowRight, LuRotateCcw } from 'react-icons/lu';
import { columnDefinition } from './columnDefinition';
import {
    canBeKey,
    canSummarize,
    supportsKeys,
    schemaColumns,
    CONSTANT,
    firstSample,
    hasSize,
    isMapped,
    mappedColumns,
    roleLabel,
    SKIP,
    typesFor,
    type Mapping,
    type Mode,
    type Role,
} from './importSchema';
import type { Records, Unit } from './importData';
import './importFields.scss';

export function TimeOptions() {
    return (
        <>
            <option value="iso">Calendar / ISO 8601</option>
            {['s', 'ms', 'us', 'ns'].map((u) => (
                <option value={u} key={u}>
                    Epoch ({u})
                </option>
            ))}
        </>
    );
}
type Patch = (patch: Partial<Mapping>) => void;
function FieldRole({ mode, field: m, patch, automatic }: { mode: Mode; field: Mapping; patch: Patch; automatic: boolean }) {
    if (mode === 'existing' || m.role === 'tag' || m.role === 'auto' || automatic)
        return <span className={'ni-role ni-' + m.role}>{roleLabel[m.role]}</span>;
    const axis = m.role === 'time' || m.role === 'distance';
    return (
        <select
            aria-label={'Role of ' + m.name}
            className={'ni-role ni-' + m.role}
            value={m.role}
            disabled={!isMapped(m)}
            onChange={(e) => patch({ role: e.target.value as Role })}
        >
            {axis ? (
                <>
                    <option value="time">Base time</option>
                    <option value="distance">Base distance</option>
                </>
            ) : (
                <>
                    <option value="data">Data</option>
                    {supportsKeys(mode) ? (
                        <option value="key" disabled={!canBeKey(m.type)}>
                            Primary key
                        </option>
                    ) : (
                        <option value="summary" disabled={!canSummarize(m.type)}>
                            Summarized
                        </option>
                    )}
                </>
            )}
        </select>
    );
}
function DataType({ field: m, mode, patch, multiple }: { field: Mapping; mode: Mode; patch: Patch; multiple: boolean }) {
    if (mode === 'existing' || m.role === 'auto') return <code>{columnDefinition(m)}</code>;
    const choices = typesFor(mode, m.role);
    const sizeLabel = m.type.endsWith('[]') ? 'Elements' : 'Bytes';
    return (
        <div className="ni-type">
            <select
                aria-label={'Type of ' + m.name}
                value={m.type}
                disabled={choices.length === 1 || !isMapped(m)}
                onChange={(e) => patch({ type: e.target.value })}
            >
                {choices.map((k) => (
                    <option key={k}>{k}</option>
                ))}
            </select>
            {m.type.startsWith('DECIMAL') && (
                <>
                    <label>
                        Precision
                        <input
                            disabled={!isMapped(m)}
                            aria-label={'Precision of ' + m.name}
                            type="number"
                            min={1}
                            max={65}
                            value={m.precision ?? ''}
                            onChange={(e) =>
                                patch({ precision: e.target.value === '' ? undefined : Number(e.target.value) })
                            }
                        />
                    </label>
                    <label>
                        Scale
                        <input
                            disabled={!isMapped(m)}
                            aria-label={'Scale of ' + m.name}
                            type="number"
                            min={0}
                            max={Math.min(30, m.precision || 65)}
                            value={m.scale ?? ''}
                            onChange={(e) => patch({ scale: e.target.value === '' ? undefined : Number(e.target.value) })}
                        />
                    </label>
                </>
            )}
            {hasSize(m.type, mode) && (
                <label>
                    {sizeLabel}
                    <input
                        disabled={!isMapped(m)}
                        aria-label={sizeLabel + ' of ' + m.name}
                        type="number"
                        min={1}
                        max={m.type.endsWith('[]') ? 65536 : 32767}
                        value={m.size ?? ''}
                        onChange={(e) => patch({ size: e.target.value === '' ? undefined : Number(e.target.value) })}
                    />
                </label>
            )}
            {m.type === 'DATETIME' && multiple && <TimeOverride field={m} patch={patch} />}
        </div>
    );
}
function TimeOverride({ field: m, patch }: { field: Mapping; patch: Patch }) {
    return (
        <select
            aria-label={'Time format of ' + m.name}
            disabled={!isMapped(m)}
            value={m.unit || ''}
            onChange={(e) => patch({ unit: (e.target.value || undefined) as Unit | undefined })}
        >
            <option value="">Default format</option>
            <TimeOptions />
        </select>
    );
}

type Props = {
    toggleAuto: (on: boolean) => void;
    data: Records;
    mode: Mode;
    fields: Mapping[];
    update: (position: number, patch: Partial<Mapping>) => void;
    reset: () => void;
};
export function ImportFields({ data, mode, fields, update, reset, toggleAuto }: Props) {
    const visible = mappedColumns(fields);
    const sources = new Set(visible.map((m) => m.index).filter((i) => i >= 0));
    const excluded = data.fields.filter((_, i) => !sources.has(i));
    const firstTime = visible.find((m) => m.type === 'DATETIME');
    const roles = mode === 'TAG' || supportsKeys(mode) || fields.some((m) => m.role !== 'data');
    const automatic = fields.some((m) => m.role === 'auto');
    const shown = mode === 'TAG' ? [...visible, ...fields.filter((m) => !isMapped(m))] : fields;
    const order = new Map(fields.map((f, i) => [f, i]));
    const mappedOrder = new Map(schemaColumns(fields).map((f, i) => [f, i + 1]));
    return (
        <div className="ni-fields" data-testid="import-fields">
            <div className="nw-between">
                <div className="nw-line">
                    <h2>Column mapping</h2>
                    <small>
                        {sources.size} of {data.fields.length} fields mapped
                    </small>
                    {!!excluded.length && <small className="nw-warn">{excluded.length} excluded</small>}
                </div>
                <div className="nw-line">
                    {supportsKeys(mode) && (
                        <label className="nw-check ni-automatic">
                            <input type="checkbox" checked={automatic} onChange={(e) => toggleAuto(e.target.checked)} />
                            Generate ID automatically
                        </label>
                    )}
                    {!!fields.length && (
                        <button className="nw-text" onClick={reset}>
                            <LuRotateCcw />
                            Reset mapping
                        </button>
                    )}
                </div>
            </div>
            {mode === 'TAG' ? (
                <small>
                    Choose the tag and axis sources. The optional summarized field goes third. Selecting a field already in
                    use swaps the two mappings.
                </small>
            ) : mode === 'existing' ? (
                <small>Map the file to the existing schema. Target names, roles and types are read-only.</small>
            ) : automatic ? (
                <small>The server generates a LONG primary key. All mapped source fields remain data columns.</small>
            ) : mode === 'LOOKUP' ? (
                <small>Choose one primary key with unique values or generate an ID automatically.</small>
            ) : mode === 'VOLATILE' ? (
                <small>Choose up to one primary key. Rows are held in memory and cleared when the server restarts.</small>
            ) : mode === 'TRANSACTION' ? (
                <small>
                    Primary keys are optional. Select multiple key columns to create a composite key in the order shown.
                </small>
            ) : null}
            {!!fields.length && (
                <div className="ni-table nw-grid">
                    <table>
                        <thead>
                            <tr>
                                <th>#</th>
                                <th>Source field · sample</th>
                                <th aria-label="Maps to" />
                                <th>Target column</th>
                                {roles && <th>Role</th>}
                                <th>Data type</th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((m, position) => {
                                const i = order.get(m)!;
                                const patch: Patch = (changes) => update(i, changes);
                                const sample = firstSample(data, m.index);
                                const generated = m.role === 'auto';
                                const mapped = isMapped(m) || generated;
                                const multiple = mapped && m.type === 'DATETIME' && m !== firstTime;
                                return (
                                    <tr key={i} className={mapped ? '' : 'ni-skip'} data-testid={'import-field-' + i}>
                                        <td className="ni-order">{mapped ? mappedOrder.get(m) : '—'}</td>
                                        <td className="ni-source" data-label="Source">
                                            {generated ? (
                                                <strong>Server generated</strong>
                                            ) : (
                                                <>
                                                    <select
                                                        aria-label={'Map ' + m.name}
                                                        value={m.index}
                                                        onChange={(e) => patch({ index: Number(e.target.value) })}
                                                    >
                                                        <option value={SKIP} disabled={m.required && m.role !== 'summary'}>
                                                            {m.required && m.role !== 'summary' ? 'Choose a field' : 'Skip'}
                                                        </option>
                                                        {m.role === 'tag' && (
                                                            <option value={CONSTANT}>Fixed tag name</option>
                                                        )}
                                                        {data.fields.map((f, n) => (
                                                            <option key={n} value={n}>
                                                                {f}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    {m.index === CONSTANT ? (
                                                        <input
                                                            aria-label="Fixed tag name"
                                                            placeholder="e.g. Pump 07"
                                                            value={m.fixed || ''}
                                                            onChange={(e) => patch({ fixed: e.target.value })}
                                                        />
                                                    ) : mapped ? (
                                                        <small title={sample}>{sample.slice(0, 96) || 'Empty'}</small>
                                                    ) : null}
                                                </>
                                            )}
                                        </td>
                                        <td className="ni-arrow">
                                            <LuArrowRight />
                                        </td>
                                        <td data-label="Target">
                                            {mode === 'existing' ? (
                                                <strong>{m.name}</strong>
                                            ) : (
                                                <input
                                                    aria-label={
                                                        generated ? 'Generated ID column' : 'New column ' + (position + 1)
                                                    }
                                                    disabled={!mapped}
                                                    value={m.name}
                                                    onChange={(e) => patch({ name: e.target.value.toUpperCase() })}
                                                />
                                            )}
                                            {m.required && <small className="ni-required">Required</small>}
                                        </td>
                                        {roles && (
                                            <td data-label="Role">
                                                <FieldRole mode={mode} field={m} patch={patch} automatic={automatic} />
                                            </td>
                                        )}
                                        <td data-label="Data type">
                                            <DataType field={m} mode={mode} multiple={multiple} patch={patch} />
                                            {mode === 'existing' && m.type === 'DATETIME' && multiple && (
                                                <TimeOverride field={m} patch={patch} />
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {fields.length > 0 && excluded.length > 0 && (
                <p className="nw-warn ni-excluded">Excluded fields · {excluded.join(', ')}</p>
            )}
            {visible.some((f) => f.type === 'BINARY') && (
                <small>Binary fields accept Base64 or hex prefixed with 0x. Size is measured in decoded bytes.</small>
            )}
            {visible.some((f) => f.type.endsWith('[]')) && (
                <small>Use a JSON list of numbers or nulls for each array. Set its maximum length in Elements.</small>
            )}
        </div>
    );
}
