import { showTranslatedToast } from '@/i18n/LiveText';
import { type MarkdownSource, useMarkdownContent } from '@/components/dashboard/useMarkdownContent';
import { useState, useEffect, useRef } from 'react';
import { rpcMarkdownRender } from '../../api/repository/api';
import '../../assets/md/md.css';
import './Markdown.scss';
import '../../assets/md/mdDark.css';
import setMermaid from '../../plugin/mermaid';
import setChartext, { disposeChartext, resizeChartext } from '../../../plugin/chartext';
import setGeomap, { disposeGeomap, resizeGeomap } from '../../../plugin/geomap';
import { generateUUID, parseCodeBlocks } from '../../utils';
import { ClipboardCopy } from '../../utils/ClipboardCopy';
import { Toast } from '@/design-system/components';

interface MarkdownProps extends MarkdownSource {
    pIdx: number;
    pData?: string;
}

export const Markdown = (props: MarkdownProps) => {
    const { pContents, pIdx, isActiveTab = true } = props;
    const { html: sMdxText } = useMarkdownContent(props, rpcMarkdownRender);
    const [sMarkdownId] = useState(generateUUID);
    const sCheckMermaid: RegExp = new RegExp('([```mermaid]*```mermaid[^```]*```)', 'igm');
    const sBodyRef: any = useRef(null);

    useEffect(() => {
        if (typeof pContents !== 'string') return;
        drawMermaid();
        drawChartext();
        drawGeomap();
        const blocks = document.querySelectorAll(`div.mrk${sMarkdownId} pre:not(.mermaid)`);
        if (!blocks) return;
        const sCodeBlocks = parseCodeBlocks(pContents);
        const clickHandlers: any = [];
        blocks.forEach((block: any, aIndex: number) => {
            const button = document.createElement('div');
            button.className = 'cp-button';
            button.innerHTML = `<svg
                                    viewBox="0 0 24 24"
                                    fill="rgba(255, 255, 255, 0.5)"
                                    height="100%"
                                    width="100%"
                                >
                                    <path d="M20 2H10c-1.103 0-2 .897-2 2v4H4c-1.103 0-2 .897-2 2v10c0 1.103.897 2 2 2h10c1.103 0 2-.897 2-2v-4h4c1.103 0 2-.897 2-2V4c0-1.103-.897-2-2-2zM4 20V10h10l.002 10H4zm16-6h-4v-4c0-1.103-.897-2-2-2h-4V4h10v10z" />
                                </svg>`;
            block.appendChild(button);

            const clickHandler = () => handleCopy(sCodeBlocks[aIndex]);
            clickHandlers.push(clickHandler);
            button.addEventListener('click', clickHandler);
        });
        return () => {
            blocks.forEach((block, aIndex: number) => {
                const button = block.querySelector('.cp-button');
                if (button) {
                    button.removeEventListener('click', clickHandlers[aIndex]);
                }
            });
        };
    }, [sMdxText]);
    useEffect(() => {
        const sMermaidNodeList = document.getElementsByClassName('mermaid');
        if (isActiveTab && sMermaidNodeList.length > 0) {
            (sMermaidNodeList[0] as any)?.dataset?.processed === 'true' ? null : drawMermaid();
        }
        if (isActiveTab && sBodyRef?.current) {
            resizeChartext(sBodyRef.current);
            resizeGeomap(sBodyRef.current);
        }
    }, [isActiveTab]);

    useEffect(() => {
        // Capture the host node now: sBodyRef is a React host ref, so React nulls sBodyRef.current
        // during unmount BEFORE this cleanup runs — reading it there would be null and dispose
        // would silently no-op, leaking the echarts instance + its window 'resize' listener.
        const sHost = sBodyRef.current;
        return () => {
            if (sHost) {
                disposeChartext(sHost);
                disposeGeomap(sHost);
            }
        };
    }, []);

    const drawMermaid = () => {
        if (
            sMdxText &&
            typeof pContents === 'string' &&
            pContents.match(sCheckMermaid) &&
            sBodyRef &&
            sBodyRef?.current &&
            sBodyRef.current.offsetWidth > 0
        ) {
            setTimeout(() => {
                setMermaid();
            }, pIdx * 10);
        }
    };
    const drawChartext = () => {
        if (sMdxText && sBodyRef && sBodyRef?.current && sBodyRef.current.offsetWidth > 0) {
            setTimeout(() => {
                setChartext(sBodyRef.current);
            }, pIdx * 10);
        }
    };
    const drawGeomap = () => {
        if (sMdxText && sBodyRef && sBodyRef?.current && sBodyRef.current.offsetWidth > 0) {
            setTimeout(() => {
                setGeomap(sBodyRef.current);
            }, pIdx * 10);
        }
    };
    const handleCopy = (aText: string) => {
        ClipboardCopy(aText);
        showTranslatedToast(Toast.success, t => t('markdown-copy.copied.success'));
    };

    return (
        <div
            ref={sBodyRef}
            className={`mrk-form markdown-body mrk${sMarkdownId}`}
            style={{ backgroundColor: 'var(--neo-bg-primary, #1B1C21)', width: '100%' }}
            dangerouslySetInnerHTML={{ __html: sMdxText }}
        />
    );
};
