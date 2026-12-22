import { useEffect, useState } from 'react';
import { readLatestValue, type CatalogSchema, type CatalogTable } from '@/api/repository/catalog';
import { formatValue } from './catalogModel';

/** A tag's newest value, read once its row has stayed on screen: a list of thousands is scrolled past. */
export const LatestValue = ({ table, schema, tag, value, unit }: { table: CatalogTable; schema: CatalogSchema; tag: string; value: string; unit?: string }) => {
    const [sText, setText] = useState('');
    useEffect(() => {
        let sIsGone = false;
        const sTimer = setTimeout(() => {
            readLatestValue(table, schema, tag, value).then(
                (aValue) => sIsGone || setText(`${formatValue(aValue)}${unit && aValue != null ? ` ${unit}` : ''}`),
                () => sIsGone || setText('–'),
            );
        }, 150);
        return () => {
            sIsGone = true;
            clearTimeout(sTimer);
        };
    }, [table, schema, tag, value, unit]);
    return <>{sText}</>;
};
