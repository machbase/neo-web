import { LuBox, LuDatabase, LuColumns2, LuRadio } from 'react-icons/lu';
import type { DataMatch, useDataSearch } from './dataSearch';

const matchIcon = (hit: DataMatch) => ({ Tag: LuRadio, Table: LuDatabase, Column: LuColumns2, Equipment: LuBox })[hit.kind];

export function SearchIcon({ hit }: { hit: DataMatch }) {
    const Icon = matchIcon(hit);
    return <Icon />;
}

export function SearchLabel({ hit }: { hit: DataMatch }) {
    return (
        <span className="ne-match">
            <span>
                <strong>{hit.title}</strong>
                <small>{hit.detail}</small>
            </span>
            <small>{hit.kind}</small>
        </span>
    );
}

export function SearchStatus({
    data,
    loading,
    error,
    empty,
}: {
    data: ReturnType<typeof useDataSearch>;
    loading: boolean;
    error: string;
    empty: boolean;
}) {
    return (
        <div className="ne-search-status" role="status">
            {error ? (
                <p className="nw-error">{error}</p>
            ) : loading || data.loading ? (
                <small>Searching visible tables and signals…</small>
            ) : (
                <>
                    {empty && <p>No matches{data.more ? ' in the tables searched' : ''}.</p>}
                    {data.unavailable > 0 && <small>Some metadata was unavailable. Refresh or check access.</small>}
                    {data.limited && <small>Top matches shown. Narrow your search for more detail.</small>}
                    {data.more && (
                        <button className="nw-text" onClick={data.loadMore}>
                            Search more tables
                        </button>
                    )}
                </>
            )}
        </div>
    );
}
