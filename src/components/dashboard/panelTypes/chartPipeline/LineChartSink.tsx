import { useMemo, type ComponentType } from 'react';
import { CommonTable } from '@/design-system/components';
import { isValidJSON } from '@/utils';
import { stringifyJsonSafely } from '@/utils/safeJson';
import { TqlResType } from '@/utils/TQL/TqlResParser';
import { tqlCsvColumnTypes } from '@/utils/tqlCsvParser';
import type { ChartSink } from './useChartResult';
import type { MarkdownSource } from '../../useMarkdownContent';

interface SinkProps {
    sink: ChartSink;
    Markdown: ComponentType<MarkdownSource & { pIdx: number }>;
    ownerBasePath?: string;
    active: boolean;
}

export function LineChartSink({ sink: { type, data }, Markdown, ownerBasePath, active }: SinkProps) {
    const types = useMemo(() => type === TqlResType.CSV ? tqlCsvColumnTypes(data) : [], [type, data]);
    // Deep JSON that cannot be printed back still renders as the original text.
    const pretty = useMemo(() => type === TqlResType.TEXT && isValidJSON(data)
        ? stringifyJsonSafely(JSON.parse(data), 4) : undefined, [type, data]);

    return (
        <div className="dashboard-tql-panel-sink-wrap" data-testid="tql-sink" style={{ color: 'var(--neo-text-primary)' }}>
            {type === TqlResType.CSV && <CommonTable data={{ columns: [], rows: data, types }} showRowNumber showCopyButton />}
            {type === TqlResType.MRK && <Markdown ownerBasePath={ownerBasePath} isActiveTab={active} pIdx={1} pContents={data} pType="mrk" />}
            {type === TqlResType.XHTML && <Markdown ownerBasePath={ownerBasePath} isActiveTab={active} pIdx={1} pContents={data} />}
            {type === TqlResType.NDJSON && <pre>{data}</pre>}
            {type === TqlResType.TEXT && (pretty !== undefined ? <pre>{pretty}</pre> : (
                <div className="dashboard-tql-panel-sink-pre"><pre>{data}</pre></div>
            ))}
        </div>
    );
}
