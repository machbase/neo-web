import { useTranslation } from 'react-i18next';
import type { MutableRefObject } from 'react';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import { SavedToLocalModal } from '@/components/modal/SavedToLocal';
import type { PanelChartHandle } from '../../chart/chartModel';
import {
    filterChartDataByRange,
    type ChartSeriesData,
} from '../../chart/chartData';
import { EditAnnotationModal, EditHighlightModal } from '../../markup/MarkupModals';
import { getPanelSeriesDisplayName } from '../../seriesModel';
import type { AxisRange } from '../../rangeExpression/rangeModel';
import type { PanelInfo } from '../panelModel';
import { PanelContextMenu } from './PanelContextMenu';
import type { PanelActionKey, PanelActionState } from './panelActions';
import type { PanelSurface } from './panelInteraction';

export function PanelSurfaceLayer({
    surface,
    panelInfo,
    actionState,
    isNumericXAxis,
    mainChartData,
    renderMainRange,
    panelChartApiRef,
    onPanelAction,
    onApplyPanelInfo,
    onDeletePanel,
    onDismiss,
}: PanelSurfaceLayerProps) {
    const { t } = useTranslation();
    if (!surface) return null;
    const dismissOnClose = (isOpen: boolean) => !isOpen && onDismiss(surface.id);

    switch (surface.kind) {
        case 'contextMenu':
            return (
                <PanelContextMenu
                    actionState={actionState}
                    onAction={onPanelAction}
                    position={surface.position}
                    onClose={() => onDismiss(surface.id)}
                />
            );
        case 'highlightEditor': {
            const { session } = surface;
            const key = session.kind === 'create'
                ? `create-${session.initialHighlight.timeRange.start}-${session.initialHighlight.timeRange.end}`
                : `edit-${session.highlightIndex}`;
            return (
                <EditHighlightModal
                    key={key}
                    session={session}
                    highlights={panelInfo.highlights}
                    onChange={(highlights) =>
                        onApplyPanelInfo({ ...panelInfo, highlights })
                    }
                    onClose={() => onDismiss(surface.id)}
                    isNumericXAxis={isNumericXAxis}
                />
            );
        }
        case 'annotationEditor':
            return (
                <EditAnnotationModal
                    key={surface.session.kind === 'create'
                        ? 'new'
                        : surface.session.annotationIndex}
                    session={surface.session}
                    annotations={panelInfo.annotations}
                    annotationSeriesList={panelInfo.query.tagSet.map((series) => ({
                        key: series.key,
                        label: getPanelSeriesDisplayName(series),
                    }))}
                    onChange={(annotations) =>
                        onApplyPanelInfo({ ...panelInfo, annotations })
                    }
                    onClose={() => onDismiss(surface.id)}
                    isNumericXAxis={isNumericXAxis}
                />
            );
        case 'deleteConfirm':
            return (
                <ConfirmModal
                    data-testid="tag-analyzer-delete-panel-dialog"
                    pIsDarkMode
                    setIsOpen={dismissOnClose}
                    pCallback={onDeletePanel}
                    pContents={
                        <div className="body-content">
                            {t('taz-board.delete-confirm.body')}
                        </div>
                    }
                />
            );
        case 'exportCsv':
            return renderMainRange ? (
                <SavedToLocalModal
                    pPanelInfo={filterChartDataByRange(
                        mainChartData,
                        renderMainRange,
                    )}
                    pChartRef={panelChartApiRef}
                    pIsDarkMode
                    setIsOpen={dismissOnClose}
                />
            ) : null;
    }
}

// -------------------- Local --------------------

type PanelSurfaceLayerProps = {
    surface: PanelSurface | undefined;
    panelInfo: PanelInfo;
    actionState: PanelActionState;
    isNumericXAxis: boolean;
    mainChartData: ChartSeriesData[];
    renderMainRange: AxisRange | undefined;
    panelChartApiRef: MutableRefObject<PanelChartHandle | null>;
    onPanelAction: (actionKey: PanelActionKey) => void;
    onApplyPanelInfo: (panelInfo: PanelInfo) => void;
    onDeletePanel: () => void;
    onDismiss: (surfaceId: number) => void;
};
