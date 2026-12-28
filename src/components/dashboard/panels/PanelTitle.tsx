import { useTranslation } from 'react-i18next';
import { VscRecord } from '@/assets/icons/Icon';
import { Tooltip } from 'react-tooltip';
import { generateRandomString } from '@/utils';
import './PanelHeader.scss';

export function PanelTitle({ pPanelInfo, pResolvedTheme, pIsHeader, pType, surface }: any) {
    const { t } = useTranslation();
    const sHeaderId = generateRandomString();
    return (
        <div
            className={`board-panel-header${!pIsHeader ? ' display-none' : ''}${pPanelInfo.type !== 'Extension' && (pResolvedTheme ?? pPanelInfo.theme) !== 'dark' ? ' panel-theme-white' : ''}${
                pType === undefined ? ' cursor-grab' : ''
            }`}
            data-testid="header"
        >
            {(pPanelInfo.type === 'Extension' || surface === 'public') && <div className="extension-panel-title">{typeof pPanelInfo.title === 'string' && pPanelInfo.title ? pPanelInfo.title : surface === 'public' ? t('viewer-controls.chart.label') : ''}</div>}
            <div className={`panel-header-navigator ${pType !== undefined ? 'display-none' : ''}`}>
                {/* The dot marks a panel on its own range. A distance panel's window is numeric and
                    lives in its own field, so the tooltip has to read that one — `timeRange` is
                    empty there, and printing it would label an overridden panel ` ~ `. */}
                <a
                    data-tooltip-place="bottom"
                    className={`panel-header-time-range${!pPanelInfo.useCustomTime && !pPanelInfo.useCustomDistance ? ' display-none' : ''}`}
                    id={sHeaderId}
                    data-testid="custom-range-dot"
                >
                    <VscRecord color="var(--neo-success-text, #9df486)" />
                    <Tooltip
                        className="tooltip"
                        anchorSelect={'#' + sHeaderId}
                        content={
                            pPanelInfo.useCustomDistance
                                ? `${pPanelInfo.distanceRange?.start ?? ''} ~ ${pPanelInfo.distanceRange?.end ?? ''} , ${pPanelInfo.timeRange?.refresh ?? 'Off'}`
                                : `${pPanelInfo.timeRange?.start ?? ''} ~ ${pPanelInfo.timeRange?.end ?? ''} , ${pPanelInfo.timeRange?.refresh ?? 'Off'}`
                        }
                    />
                </a>
            </div>
        </div>
    );
}
