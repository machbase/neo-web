import type { Measurement } from './trend';
const display = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 6 });

export function Summary({ stats, prior }: { stats: Measurement[]; prior?: Measurement[] }) {
    return (
        <div className="nw-grid ne-summary" data-testid="analysis-summary">
            <table>
                <thead>
                    <tr>
                        <th>Signal</th>
                        {prior && <th>Period</th>}
                        <th>Samples</th>
                        <th>Average</th>
                        <th>Minimum</th>
                        <th>Maximum</th>
                        <th title="Population standard deviation">Std. dev.</th>
                        {prior && <th>Δ average</th>}
                    </tr>
                </thead>
                <tbody>
                    {stats.map((row, i) => {
                        const before = prior?.[i];
                        return [row, ...(before ? [before] : [])].map((item, j) => (
                            <tr key={i + '-' + j} className={j ? 'ne-previous' : ''}>
                                <td title={item.tag}>{item.tag}</td>
                                {prior && <td>{j ? 'Previous' : 'Selected'}</td>}
                                <td>{item.count.toLocaleString()}</td>
                                {[item.mean, item.min, item.max, item.sigma].map((num, col) => (
                                    <td key={col}>{item.count ? display(num) : '—'}</td>
                                ))}
                                {prior && (
                                    <td>
                                        {j === 0 && item.count && before?.count
                                            ? (item.mean > before.mean ? '+' : '') + display(item.mean - before.mean)
                                            : '—'}
                                    </td>
                                )}
                            </tr>
                        ));
                    })}
                </tbody>
            </table>
        </div>
    );
}
