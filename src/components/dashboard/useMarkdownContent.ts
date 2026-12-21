import { useLayoutEffect, useRef, useState } from 'react';
import { currentScheme, useThemeVersion } from '@/design-system/theme';
import { encodeFilePath } from '@/utils/filePath';

export interface MarkdownSource {
    pContents?: string;
    pType?: string;
    /** Raw server path including the name. A draft or local file has no path. */
    ownerBasePath?: string;
    pBasePath?: string;
    pFilePath?: string;
    isActiveTab?: boolean;
}

type MarkdownRenderer = (source: string, darkMode: boolean, referer: string) => Promise<string>;

// Both viewers share the request lifetime, but use their own RPC transports.
export function useMarkdownContent(source: MarkdownSource, render: MarkdownRenderer) {
    const { pContents, pType, isActiveTab = true } = source;
    const path = source.ownerBasePath ?? source.pBasePath ?? source.pFilePath ?? '';
    const themeVersion = useThemeVersion();
    const scheme = currentScheme();
    const [html, setHtml] = useState('');
    const generation = useRef(0);
    const rendered = useRef<{ contents: string; path: string; scheme: string }>();

    useLayoutEffect(() => {
        if (!isActiveTab) return;
        if (!pContents || (pType !== 'mrk' && pType !== 'wrk-mrk')) {
            rendered.current = undefined;
            setHtml(pContents ? `<article>${pContents}</article>` : '');
            return;
        }

        // Reopening an unchanged tab only needs to resize its existing diagrams.
        const last = rendered.current;
        if (last?.contents === pContents && last.path === path && last.scheme === scheme) return;
        const ticket = ++generation.current;
        const referer = window.location.origin + '/web/api/tql' + (path ? encodeFilePath(path) : '');
        void render(pContents, scheme !== 'light', referer).then(result => {
            if (generation.current !== ticket) return;
            rendered.current = { contents: pContents, path, scheme };
            setHtml(`<article>${result}</article>`);
        }).catch(() => {
            if (generation.current !== ticket) return;
            rendered.current = undefined;
            setHtml('');
        });
        return () => { generation.current++; };
    }, [pContents, pType, path, isActiveTab, scheme, render]);

    return { html, themeVersion, scheme };
}
