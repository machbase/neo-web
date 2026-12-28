import { useEffect, useRef, useState } from 'react';
import type { CatalogTag } from '@/api/repository/catalog';
import { countTableTags, findTags, listTagTables, type TagTable } from '@/api/repository/studio';
import { StatementError } from '@/api/repository/sysTable';
import useDebounce from '@/hooks/useDebounce';
import { useRead } from '../catalog/useRead';
import { sourceErrorText } from './sourceErrorText';

/** Tags listed of each table, and of all of them. More are found by their names. */
const PER_TABLE = 50;
const LISTED = 200;
/** Tables read at a time. */
const AT_ONCE = 4;

export interface TagGroup {
    table: TagTable['table'];
    tags: readonly CatalogTag[];
}
interface Found {
    text: string;
    groups: TagGroup[];
    /** Some are not listed. */
    isCut: boolean;
    isDone: boolean;
    error?: string;
}

/**
 * The tags to choose from, `aFirst`'s table before the others. The server finds them, table after table, and stops
 * once the list is long enough: a table may hold hundreds of thousands.
 */
export const useTagRows = (aText: string, aFirst: (aTable: TagTable['table']) => boolean) => {
    const tables = useRead('tables', async () => {
        const sAll = await listTagTables();
        return [...sAll.filter(({ table }) => aFirst(table)), ...sAll.filter(({ table }) => !aFirst(table))];
    });
    const count = useRead(tables.data && tables.data.length <= 50 ? 'count' : null, async () =>
        (await Promise.all(tables.data!.map(countTableTags))).reduce((aSum, aCount) => aSum + aCount, 0),
    );
    const sWanted = aText.trim();
    const [sAsked, setAsked] = useState(sWanted);
    useDebounce([sWanted], () => setAsked(sWanted), 250);
    const [sFound, setFound] = useState<Found>();
    const [sRound, setRound] = useState(0);
    const sTurn = useRef(0);

    useEffect(() => {
        const sTables = tables.data;
        if (!sTables) return;
        const sMine = ++sTurn.current;
        const isStale = () => sMine !== sTurn.current;
        const read = async () => {
            const groups: TagGroup[] = [];
            let isCut = false;
            let sCount = 0;
            try {
                for (let i = 0; i < sTables.length && sCount < LISTED; i += AT_ONCE) {
                    const sBatch = sTables.slice(i, i + AT_ONCE);
                    const sLists = await Promise.all(
                        sBatch.map((aTable) =>
                            // the name of a table stands for its tags
                            findTags(aTable, aTable.table.name.toLowerCase().includes(sAsked.toLowerCase()) ? '' : sAsked, PER_TABLE + 1),
                        ),
                    );
                    if (isStale()) return;
                    sLists.forEach((aTags, j) => {
                        isCut ||= aTags.length > PER_TABLE;
                        if (aTags.length) groups.push({ table: sBatch[j].table, tags: aTags.slice(0, PER_TABLE) });
                        sCount += Math.min(aTags.length, PER_TABLE);
                    });
                    isCut ||= sCount >= LISTED && i + AT_ONCE < sTables.length;
                    setFound({ text: sAsked, groups: [...groups], isCut, isDone: false });
                }
                setFound({ text: sAsked, groups, isCut, isDone: true });
            } catch (aError) {
                if (!isStale() && aError instanceof StatementError) setFound({ text: sAsked, groups, isCut, isDone: true, error: sourceErrorText(aError) });
            }
        };
        void read();
        return () => {
            sTurn.current += 1;
        };
    }, [tables.data, sAsked, sRound]);

    return {
        groups: sFound?.groups ?? [],
        isCut: !!sFound?.isCut,
        /** An answer to the text that is there now is still on its way. */
        searching: tables.loading || (!tables.error && (sFound?.text !== sWanted || !sFound.isDone)),
        error: tables.error ?? sFound?.error,
        count: count.data,
        reload: () => (tables.data ? setRound((aRound) => aRound + 1) : tables.reload()),
    };
};
