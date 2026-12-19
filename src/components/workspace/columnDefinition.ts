/** DDL for a catalog column or a field proposed in the import wizard. */
export function columnDefinition(c: { type: string; size?: number; precision?: number; scale?: number }) {
    const array = c.type.endsWith('[]');
    const base = array ? c.type.slice(0, -2) : c.type;
    if (base === 'BINARY' && !c.size) return base;
    if (['VARCHAR', 'CHAR', 'BINARY', 'VECTOR'].includes(base)) return base + '(' + c.size + ')';
    const sql = base === 'DECIMAL' ? 'DECIMAL(' + c.precision + ',' + c.scale + ')' : base;
    return sql + (array ? '[' + c.size + ']' : '');
}
