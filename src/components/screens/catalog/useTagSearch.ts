import { useState } from 'react';
import { listTags, type CatalogTag } from '@/api/repository/catalog';
import useDebounce from '@/hooks/useDebounce';
import type { TableData } from './useTableData';
import { useRead } from './useRead';

/** The table's tags by a part of their name: from the list already here when it holds them all, and otherwise from the server. */
export const useTagSearch = ({ table, schema, allTags, tagCount }: Pick<TableData, 'table' | 'schema' | 'allTags' | 'tagCount'>) => {
    const [text, setText] = useState('');
    const [sAsked, setAsked] = useState('');
    const sWanted = text.trim();
    useDebounce([sWanted], () => setAsked(sWanted), 250);
    const sIsWhole = allTags.length >= tagCount;
    const { data, loading, error } = useRead<CatalogTag[]>(!sIsWhole && sAsked && schema ? sAsked : null, () => listTags(table, schema!, sAsked));
    const found = !sWanted ? allTags : sIsWhole ? allTags.filter(({ name }) => name.toLowerCase().includes(sWanted.toLowerCase())) : (data ?? []);
    return { text, setText, found, searching: !sIsWhole && !!sWanted && (loading || sAsked !== sWanted), error };
};
