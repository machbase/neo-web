import { useTranslation } from 'react-i18next';
import { useEffect, useRef } from 'react';
import { logLevelColor } from './logLevelColor';
import icons from '@/utils/icons';
import './ConsoleTab.scss';

const ConsoleTab = ({ pSelectedTab, pUnseenLevel, pDeleteConsoleTab, pHandleSelectedTab, pTab }: any) => {
    const { t } = useTranslation();
    const name = pTab.type === 'console' ? t('shell-ui.console.label') : pTab.name;
    const sRef = useRef<HTMLDivElement>(null);
    const sIsSelected = pSelectedTab === pTab.id;

    // a shell opens at the row's end, which many tabs push out of view
    useEffect(() => {
        if (sIsSelected) sRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, [sIsSelected]);

    return (
        <div ref={sRef} className="console-tab-item" onClick={pHandleSelectedTab} data-testid={`tab-${encodeURIComponent(pTab.id)}`} data-selected={sIsSelected}>
            <span className="tab-name" title={name}>
                {name}
            </span>
            {pTab.type !== 'console' && (
                <span className="tab_close" onClick={(aEvent: any) => pDeleteConsoleTab(aEvent, pTab)} data-testid="close">
                    {icons('close')}
                </span>
            )}
            {pUnseenLevel && pTab.type === 'console' && (
                <span className="tab-new" role="img" data-level={pUnseenLevel} aria-label={t('shell-ui.new-logs.label')} style={{ background: logLevelColor(pUnseenLevel) }} />
            )}
        </div>
    );
};
export default ConsoleTab;
