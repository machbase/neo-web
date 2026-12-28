import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';

interface ResultProps {
    pData: unknown;
    pSeriesHost?: boolean;
    pChartRequest?: number;
    pPanelType?: string;
    pPanelRef?: RefObject<HTMLElement>;
    pOnAssetsError?: (error: Error) => void;
    children: (onError: (error: Error) => void) => ReactNode;
}

/** Unmounting the failed drawing also releases its ECharts/Leaflet instance in standalone worksheets. */
export function VisualizationResult({ pSeriesHost, pData, pChartRequest, pPanelType, pPanelRef, pOnAssetsError, children }: ResultProps) {
    const [error, setError] = useState<Error>();
    useLayoutEffect(() => { setError(undefined); }, [pData, pChartRequest, pPanelType, pPanelRef]);
    if (pSeriesHost) return children(reason => pOnAssetsError?.(reason));
    if (error) return <div className="chart-message-error" role="alert">{error.message}</div>;
    return children(reason => {
        setError(reason);
        pOnAssetsError?.(reason);
    });
}
