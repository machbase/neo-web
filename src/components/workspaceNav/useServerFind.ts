import { useEffect, useRef, useState } from 'react';
import { StatementError } from '@/api/repository/sysTable';
import useDebounce from '@/hooks/useDebounce';
import { findColumns, findTags, readFindTables, type FindColumn, type FindTable, type FindTag, type Found } from './findCatalog';

const TYPING_PAUSE = 300;

interface ServerAnswer {
    text: string;
    tables: FindTable[];
    /** undefined: it could not be read. */
    tags?: Found<FindTag>;
    columns?: Found<FindColumn>;
    /** Empty when the server did not answer. */
    error?: string;
}
const NONE: ServerAnswer = { text: '', tables: [] };

/** undefined for a read the server refused; a request cancelled with its session throws on. */
const settle = async <T>(aRead: Promise<T>): Promise<{ data?: T; error?: string }> => {
    try {
        return { data: await aRead };
    } catch (aError) {
        if (!(aError instanceof StatementError)) throw aError;
        return { error: aError.reason ?? '' };
    }
};

/** The tables, tags and columns whose name contains the text: asked once typing pauses, and a late answer is dropped. Nothing is asked for an empty text. */
export const useServerFind = (aText: string) => {
    const [sAnswer, setAnswer] = useState<ServerAnswer>(NONE);
    const sLatest = useRef(0);
    const sTables = useRef<FindTable[]>();

    // a new text, or the dialog closed: what is on its way no longer matters
    useEffect(() => () => void sLatest.current++, [aText]);

    useDebounce(
        [aText],
        async () => {
            if (!aText) return;
            const sRequest = sLatest.current;
            const isStale = () => sRequest !== sLatest.current;
            try {
                if (!sTables.current) {
                    const sRead = await settle(readFindTables());
                    if (isStale()) return;
                    if (!sRead.data) return setAnswer({ text: aText, tables: [], error: sRead.error });
                    sTables.current = sRead.data;
                }
                const tables = sTables.current;
                const [sTags, sColumns] = await Promise.all([settle(findTags(tables, aText, isStale)), settle(findColumns(tables, aText))]);
                if (!isStale()) setAnswer({ text: aText, tables, tags: sTags.data, columns: sColumns.data, error: sTags.error ?? sColumns.error });
            } catch {
                // cancelled with its session
            }
        },
        TYPING_PAUSE,
    );

    return { ...sAnswer, searching: !!aText && sAnswer.text !== aText };
};
