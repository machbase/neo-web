import './index.scss';
import { useTranslation } from 'react-i18next';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { useState } from 'react';

export const CopyBlock = ({ content }: { content: string }) => {
    const { t } = useTranslation();
    const [sCopied, setCopied] = useState(false);

    /** copy clipboard */
    const handleCopy = () => {
        setCopied(true);
        ClipboardCopy(content);
    };
    const handleMouseout = () => {
        setCopied(false);
    };

    return (
        <div className="copy-block">
            <div className="copy-block-text">
                <span>{content}</span>
            </div>
            <button className="copy-block-btn" onClick={handleCopy} onMouseOut={handleMouseout}>
                {sCopied ? t('copy-button.copied.success') : t('common.copy.label')}
            </button>
        </div>
    );
};
