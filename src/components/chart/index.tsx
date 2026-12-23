import { getTqlChart } from '@/api/repository/machiot';
import { useTranslation } from 'react-i18next';
import { useRef, useState, useEffect } from 'react';
import { sqlBasicChartFormatter, STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { applyTargetDatabase } from '@/utils/sqlTargetDatabase';
import { Play } from '@/assets/icons/Icon';
import './index.scss';
import { loadChartAssets } from '@/plugin/echartsRuntime';
import { Button, Dropdown } from '@/design-system/components';
import { appChartTheme, resolvePageColor, useThemeVersion } from '@/design-system/theme';

const CHART = ({
    pQueryList,
    pChartAixsList,
    pDisplay,
    pSqlQueryTxt,
    pTargetDb = null,
}: {
    pQueryList: STATEMENT_TYPE[] | [];
    pChartAixsList: string[];
    pIsVertical?: boolean;
    pDisplay: string;
    pSqlQueryTxt: () => string;
    /** The toolbar's current target database — the chart issues its own query, so it needs the live value. */
    pTargetDb?: string | null;
    pSizes?: number[] | string[];
}) => {
    const { t } = useTranslation();
    const [sResult, setResult] = useState<any>(null);
    const [sStyle, setStyle] = useState({ width: 0, height: 0 });
    const [sSelectedXAxis, setSelectedXAxis] = useState<string>('');
    const [sSelectedYAxis, setSelectedYAxis] = useState<string>('');
    const chartRef = useRef<any>(null);
    const sControlPanelHeight: number = 40;
    const sControlList: string[] = ['X Axis', 'Y Axis'];

    const getChartData = async () => {
        if (pChartAixsList.length === 0) return;
        const tmpSize = { width: Math.floor(chartRef.current.clientWidth), height: Math.floor(chartRef.current.clientHeight - sControlPanelHeight) };
        setStyle(tmpSize);
        const sTmpResult = await getTqlChart(
            sqlBasicChartFormatter(
                pSqlQueryTxt(),
                {
                    x: sSelectedXAxis,
                    y: sSelectedYAxis,
                    xIndex: pChartAixsList.indexOf(sSelectedXAxis),
                    yIndex: pChartAixsList.indexOf(sSelectedYAxis),
                    list: pChartAixsList,
                },
                // The chart runs its own query rather than reusing the result the grid holds, so it
                // takes the *current* target rather than the one frozen into the executed statement:
                // change the chip while looking at a chart and the next draw follows it. Precedence
                // is the same function the run path uses, so a `-- env: use=` in the statement still
                // wins over the chip.
                applyTargetDatabase([pQueryList[0]], pTargetDb)[0]?.env,
                // The server draws the chart: it gets the app theme's look as colours.
                appChartTheme(resolvePageColor)
            )
        );
        setResult(sTmpResult.data);
        sTmpResult.data && (await loadChartAssets(sTmpResult.data.jsAssets, sTmpResult.data.jsCodeAssets));
    };

    // `chartRef.current` is only set while the tab is showing, so a chip change on another tab
    // costs nothing — the chart redraws when it is next looked at.
    // A theme change redraws it in the new look.
    const sThemeVersion = useThemeVersion();
    useEffect(() => {
        if (chartRef && chartRef.current && !!pSqlQueryTxt() && pQueryList.length > 0) getChartData();
    }, [pDisplay, pTargetDb, sThemeVersion]);

    useEffect(() => {
        if (pChartAixsList?.length > 0) {
            setSelectedXAxis(pChartAixsList[0]);
            setSelectedYAxis(pChartAixsList[1]);
        }
    }, [pChartAixsList]);

    const handleAxis = (value: string, aControl: string) => {
        switch (aControl) {
            case 'X Axis':
                return setSelectedXAxis(value);
            case 'Y Axis':
                return setSelectedYAxis(value);
        }
    };

    return pDisplay === '' ? (
        <div ref={chartRef} className="chart-wrapper">
            {pChartAixsList.length > 0 && pQueryList.length > 0 && sResult ? (
                <>
                    <div className="chart-control" style={{ height: `${sControlPanelHeight}px`, alignItems: 'center' }}>
                        <Button.Group>
                            {sControlList.map((aControl: string) => {
                                const currentValue = aControl === 'X Axis' ? sSelectedXAxis : sSelectedYAxis;
                                const options = pChartAixsList.map((aItem: string) => ({
                                    value: aItem,
                                    label: aItem,
                                }));

                                return (
                                    <Dropdown.Root
                                        key={aControl}
                                        label={t(aControl === 'X Axis' ? 'sql-chart.x-axis.label' : 'sql-chart.y-axis.label')}
                                        labelPosition="left"
                                        options={options}
                                        value={currentValue}
                                        onChange={(value: string) => handleAxis(value, aControl)}
                                        placeholder="..."
                                    >
                                        <Dropdown.Trigger style={{ height: '28px' }} />
                                        <Dropdown.Menu>
                                            <Dropdown.List />
                                        </Dropdown.Menu>
                                    </Dropdown.Root>
                                );
                            })}
                            <Button size="icon" variant="secondary" onClick={getChartData} icon={<Play size={16} />} />
                        </Button.Group>
                    </div>
                    <div className="chart_container">
                        <div className="chart_item" id={sResult.chartID} style={{ width: sStyle.width + 'px', height: sStyle.height + 'px' }} />
                    </div>
                </>
            ) : null}
        </div>
    ) : (
        <></>
    );
};

export default CHART;
