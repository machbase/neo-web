import { unitFormatter } from './Chart/formatters';
import { compareVersions } from './version/utils';
import { liquidFillRatioCode } from './chartOptionNumber';
import { dashboardTqlPath, readDashboardStorage } from './dashboardTqlEndpoint';

const ERR_COLOR = '#fa6464';
const ERR_FONT_SIZE = '16';
const ERR_FONT_FAMILY = 'Pretendard';
/** SYNTAX_ERR */
const SYNTAX_ERR = (trigger: string, position: 'top' | 'center' | 'bottom') => {
    return `if (${trigger}) {
        if (!sErr.includes(obj.reason)) sErr.push(obj.reason);
        \t_chartOption.graphic = [{ id: 'neo-chart-error',
        \t\ttype: 'text',
        \t\tleft: 'center',
        \t\ttop: '${position}',
        \t\tz: 100,
        \t\tstyle: {
        \t\t\ttext: sErr?.join('\\n'),
        \t\t\tfontSize: ${ERR_FONT_SIZE},
        \t\t\tfontWeight: 'normal',
        \t\t\tfontFamily: '${ERR_FONT_FAMILY}',
        \t\t\tfill: '${ERR_COLOR}',
        \t\t\twidth: _chart.getWidth() * 0.9,
        \t\t\toverflow: 'break'
        \t\t}
        \t}];
        \tif (_chartOption.series[aIdx]) _chartOption.series[aIdx].data = [];
        \tsCount += 1;
        \t_chart.setOption(_chartOption);
            _chart.hasErrorGraphic = true;
        \treturn;
    }`;
};
/** SYNTAX_ERR_TEXT */
const SYNTAX_ERR_TEXT = (aPanelId?: string) => {
    return `\t\t\t\tif (!obj?.success) {
        \t\t\t\t\tconst sDOM = attempt?.text ?? document.getElementById(${JSON.stringify(aPanelId + '-text')});
        \t\t\t\t\tif (sDOM) {
        \t\t\t\t\t\tsDOM.innerText = obj?.reason ?? '';
        \t\t\t\t\t\tsDOM.style.color = '${ERR_COLOR}';
        \t\t\t\t\t\tsDOM.style.fontSize = ${ERR_FONT_SIZE} + 'px';
        \t\t\t\t\t\treturn;
        \t\t\t\t\t}
        \t\t\t\t}`;
};
/**
 * The JS test for "this row has no value": the query came back empty or NULL. 0 is a value - a count
 * over the range can be 0, and the public board's own copy drew it before it used this script (#1566).
 */
const NO_VALUE = (aValue: string) => `(${aValue} === undefined || ${aValue} === null || ${aValue} === '')`;
const FIRST_VALUE = 'obj?.data?.rows?.[0]?.[0]?.value';
/** NO DATA — flag-only: marks per-series empty state, never touches graphic directly. */
const NO_DATA = (trigger: string) => {
    return `
    {
        \tconst isEmpty = (${trigger});
        \tif (isEmpty) {
        \t\tif (!sEmptyFlags[aIdx]) {
        \t\t\tsEmptyFlags[aIdx] = true;
        \t\t\tsEmptyCount += 1;
        \t\t}
        \t} else {
        \t\tif (sEmptyFlags[aIdx]) {
        \t\t\tsEmptyFlags[aIdx] = false;
        \t\t\tsEmptyCount -= 1;
        \t\t}
        \t}
    }`;
};
/** NO DATA FINAL — aggregate decision: render the overlay only when every series reported empty. */
const NO_DATA_FINAL = (position: 'top' | 'center' | 'bottom', aTime: { start: string; end: string }) => {
    return `
    if (sCount >= sQuery.length && sEmptyCount >= sQuery.length) {
        \tsErr = [];
        \t_chartOption.graphic = [{ id: 'neo-chart-error',
        \t\ttype: 'text',
        \t\tleft: 'center',
        \t\ttop: '${position}',
        \t\tstyle: {
        \t\t\ttext: 'No data available\\n' + new Date(${aTime.start}).toLocaleString('en-GB') + ' ~ ' + new Date(${aTime.end}).toLocaleString('en-GB'),
        \t\t\tfontSize: ${ERR_FONT_SIZE},
        \t\t\tfontWeight: 'normal',
        \t\t\tfontFamily: '${ERR_FONT_FAMILY}',
        \t\t\ttextAlign: 'center',
        \t\t\tfill: '${ERR_COLOR}',
        \t\t\twidth: _chart.getWidth() * 0.9,
        \t\t\toverflow: 'break'
        \t\t}
        \t}];
        \t_chart.setOption(_chartOption);
        _chart.hasErrorGraphic = true;
    };`;
};
/** NAME_VALUE func */
const NameValueFunc = (aChartType: string, aChartOptions: any, aVersion: string, aTime: { start: string; end: string }) => {
    const sIsGauge = aChartType === 'gauge';
    const sPosition = sIsGauge || aChartType === 'pie' ? 'bottom' : 'center';
    const sVersion = compareVersions(aVersion, '1.0.1');
    let sUnit = aChartOptions?.unit;
    let sDigit = aChartOptions?.digit;
    let sAxis = `{ ..._chartOption.series[0], data: [] }`;
    if (sVersion < 0) {
        sUnit = { suffix: aChartOptions?.unit ?? '' };
        if (sIsGauge) sDigit = aChartOptions?.gaugeValueLimit;
    }
    const sFormatter = unitFormatter(sUnit, sDigit);
    if (sVersion >= 0 && sIsGauge) sAxis = `{ ..._chartOption.series[0], axisLabel: {..._chartOption.series[0].axisLabel, formatter: ${sFormatter.formatter}}, data: [] }`;
    const sGaugeNaNFormatter = `if (isNaN(Number.parseFloat(obj?.data?.rows?.[0]?.[0].value))) {_chartOption.series[0].detail.formatter = function (value) {return 'No-data'}} else {_chartOption.series[0].detail.formatter = ${sFormatter.formatter}}`;
    return `(obj) => {
        \t${SYNTAX_ERR('!obj.success', sPosition)}
        \t${NO_DATA(NO_VALUE(FIRST_VALUE))}
        \t\t${sIsGauge && sGaugeNaNFormatter}
        \t\tif (!sEmptyFlags[aIdx]) {
                const item = obj.data.rows[0][0];
                sData[aIdx] = ${sIsGauge ? 'item' : 'sQuery[aIdx].color ? { ...item, itemStyle: { ...item.itemStyle, color: sQuery[aIdx].color } } : item'};
            }
        \t\tsCount += 1;
        \t\t_chartOption.series[0] = ${sAxis};
        \t\t${NO_DATA_FINAL(sPosition, aTime)}
        \t}`;
};

enum E_THRESHOLD_POSITION {
    left = 0,
    right = 1,
}
/** TIME_VALUE func */
// v6 rewrote alignTicks: a secondary y axis whose data is all >= 0 but starts near zero can now be aligned
// onto a range that dips below zero (0..8639 → -2000..10000, where v5 gave 0..12000). In every case measured
// where v6 went negative, v5 had anchored at 0, so pin min: 0 on exactly those axes after the data lands.
// Re-evaluated from the unpinned extent on every load (auto refresh reuses the instance), so a pin never outlives the data that needed it.
const ALIGNED_AXIS_ZERO_CLAMP = `
        if (sCount >= sQuery.length) {
            var sYAxisOpt = Array.isArray(_chartOption.yAxis) ? _chartOption.yAxis : [_chartOption.yAxis];
            var sPinned = _chart.__alignedZeroPin || [];
            // Release the previous pin first: setOption merges, so a pinned min:0 would otherwise survive and
            // hide whether this data still aligns below zero.
            if (sPinned.length) _chart.setOption({ yAxis: sYAxisOpt.map(function (_, i) { return sPinned.indexOf(i) >= 0 ? { min: null } : {}; }) });
            var sModel = _chart.getModel();
            var sNextPinned = [];
            sYAxisOpt.forEach(function (aYOpt, aYIdx) {
                if (aYIdx < 1 || !aYOpt || (aYOpt.min !== undefined && aYOpt.min !== null)) return;
                var sAxisModel = sModel.getComponent('yAxis', aYIdx);
                if (!sAxisModel || !sAxisModel.get('alignTicks')) return;
                var sLow = Infinity;
                sModel.eachSeries(function (aSeries) {
                    if ((aSeries.get('yAxisIndex') || 0) !== aYIdx) return;
                    var sData = aSeries.getData();
                    var sDim = sData.mapDimension('y');
                    if (sDim) sLow = Math.min(sLow, sData.getDataExtent(sDim)[0]);
                });
                if (sLow >= 0 && sLow !== Infinity && sAxisModel.axis.scale.getExtent()[0] < 0) sNextPinned.push(aYIdx);
            });
            _chart.__alignedZeroPin = sNextPinned;
            if (sNextPinned.length) _chart.setOption({ yAxis: sYAxisOpt.map(function (_, i) { return sNextPinned.indexOf(i) >= 0 ? { min: 0 } : {}; }) });
        }`;

const TimeValueFunc = (aTime: { start: string; end: string }, aYAxisOptions: any) => {
    const sThresholdList: { value: number; color: string; yIdx: number }[] = [];

    aYAxisOptions?.forEach((yOpt: any) => {
        if (yOpt?.thresholds) {
            yOpt.thresholds.forEach((threshold: any) => {
                sThresholdList.push({ ...threshold, yIdx: E_THRESHOLD_POSITION[yOpt.position] });
            });
        }
    });

    const sThresholdCode =
        sThresholdList.length > 0
            ? `
        if (sCount >= sQuery.length && sEmptyCount < sQuery.length && (!sErr.length || hasValue)) {
            var sThresholds = ${JSON.stringify(sThresholdList)};
            var gridRect = _chart.getModel().getComponent('grid').coordinateSystem.getRect();
            var sGraphics = [];
            sThresholds.forEach(function(t, idx) {
                var yPixel = _chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: t.yIdx }, [0, t.value])[1];
                sGraphics.push({
                    id: 'threshold-line-' + idx,
                    type: "line",
                    shape: { x1: gridRect.x, y1: yPixel, x2: gridRect.x + gridRect.width, y2: yPixel },
                    style: { stroke: t.color, lineWidth: 1.5, lineDash: [5] }
                });
            });
            _chart.setOption({ graphic: sGraphics });
        }`
            : '';

    return `(obj) => {
       \t${SYNTAX_ERR('!obj.success', 'center')}
       \t\tif (sQuery?.[aIdx]?.alias === '') _chartOption.series[aIdx].name = obj?.data?.columns?.[1];
       \t${NO_DATA('obj?.data?.rows?.length <= 0')}
        \t\t_chartOption.series[aIdx].data = obj?.data?.rows ?? [];
        \t\tsCount += 1;
        \t\t_chart.setOption(_chartOption);
        \t\t${ALIGNED_AXIS_ZERO_CLAMP}
        \t\t${NO_DATA_FINAL('center', aTime)}
        \t\t${sThresholdCode}
        \t}`;
};
/** LIQUIDFILL NAME_VALUE func */
const LiquidNameValueFunc = (aChartOptions: any, aVersion: string, aTime: { start: string; end: string }) => {
    let sUnit = aChartOptions?.unit;
    if (compareVersions(aVersion, '1.0.1') < 0) sUnit = { suffix: aChartOptions?.unit ?? '' };
    const sFormatter = unitFormatter(sUnit, aChartOptions?.digit);
    return `(obj) => {
        \t${SYNTAX_ERR('!obj.success', 'bottom')}
        \t\tconst unitFormatter = ${sFormatter.formatter};
        \t\t${NO_DATA(NO_VALUE(FIRST_VALUE))}
        \t\tlet sValue = obj?.data?.rows?.[0]?.[0]?.value;
        \t\t_chartOption.series[aIdx].data = !${NO_VALUE('sValue')} ? ${liquidFillRatioCode('sValue', aChartOptions.minData, aChartOptions.maxData)} : 'No-data';
        \t\t_chartOption.series[aIdx].label.formatter = function() {
        \t\t\tif (isNaN(Number.parseFloat(sValue))) return 'No-data';
        \t\t\telse return unitFormatter(sValue)
        \t\t}
        \t\tsCount += 1;
        \t\t_chart.setOption(_chartOption);
        \t\t${NO_DATA_FINAL('bottom', aTime)}
        \t}`;
};
/** TEXT func */
const TextFunc = (aChartOptions: any, aVersion: string, aTime: { start: string; end: string }, aPanelId?: string) => {
    const tmpColorSet = JSON.parse(JSON.stringify(aChartOptions.color));
    const tmpPop = tmpColorSet.shift();
    tmpColorSet.sort((a: any, b: any) => parseFloat(b[0]) - parseFloat(a[0]));
    tmpColorSet.push(tmpPop);
    const colorInjectTxt = tmpColorSet.map((aChartOption: any, aIdx: number) => {
        if (aChartOption[0] === 'default') return `${aIdx === 0 ? '' : 'else '}return ${JSON.stringify(aChartOption[1])};`;
        if (aIdx === 0) return `if (aValue > ${parseInt(aChartOption[0])}) return ${JSON.stringify(aChartOption[1])};`;
        else return `else if (aValue > ${parseInt(aChartOption[0])}) return ${JSON.stringify(aChartOption[1])};`;
    });
    let sUnit = aChartOptions?.unit;
    if (compareVersions(aVersion, '1.0.1') < 0) sUnit = { suffix: aChartOptions?.unit ?? '' };
    const sFormatter = unitFormatter(sUnit, aChartOptions?.digit);
    return `(obj) => {
        var sTime = {start: ${aTime.start}, end: ${aTime.end}};
        \t\tconst setColor = (aValue) => {
        \t\t\t${colorInjectTxt.join('')}
        \t\t}
        \t\tconst unitFormatter = ${sFormatter.formatter};
        \t\t${SYNTAX_ERR_TEXT(aPanelId)}
        \t\tif (aIdx === 1) {
        \t\t\t_chartOption.series[0].data = obj?.data?.rows ?? [];
        \t\t\t_chart.setOption(_chartOption);
        \t\t} else {
        \t\t\tconst sDOM = attempt?.text ?? document.getElementById(${JSON.stringify(aPanelId + '-text')});
        \t\t\tif (sDOM) {
        \t\t\t\tvar sFontSize = ${aChartOptions?.fontSize ?? 100};
        \t\t\t\tvar sValue = !${NO_VALUE(FIRST_VALUE)} ? unitFormatter(obj?.data?.rows?.[0]?.[0]?.value) : '';
        \t\t\t\tvar sColor = setColor(sValue);
        \t\t\t\tif (${NO_VALUE(FIRST_VALUE)}) {sValue = 'No data available\\n' + new Date(${aTime.start}).toLocaleString('en-GB') + ' ~ ' + new Date(${
        aTime.end
    }).toLocaleString('en-GB');
    sFontSize = ${ERR_FONT_SIZE};
    sColor = '${ERR_COLOR}';
    sDOM.style.textAlign = 'center';
    } else sDOM.style.textAlign = 'start';
        \t\t\t\tsDOM.style.fontSize = sFontSize + 'px';
        \t\t\t\tsDOM.style.color = sColor;
        \t\t\t\tsDOM.innerText = sValue ?? 'no-data';
        \t\t\t};
        \t\t}
        \t}`;
};
/** GEOMAP func */
const Geomapfunc = (aChartOptions: any, aTime: { start: string; end: string }) => {
    const sTooltipContents =
        aChartOptions.tooltipTime || aChartOptions.tooltipCoor
            ? `tooltip: {
        content: ${aChartOptions.tooltipTime ? `'<b>' + new Date(row[0]).toLocaleString('en-GB') + '</b>' + '<br/>'` : ''}${
                  aChartOptions.tooltipTime && aChartOptions.tooltipCoor ? ` + ` : ''
              }${aChartOptions.tooltipCoor ? `'<b>' + 'lat: ' + row[columnIdxList[idx][0] + 1] + '</b>' + '<br/>' + '<b>' + 'lon: ' + row[columnIdxList[idx][1] + 1] + '</b>'` : ''}
    },`
            : undefined;
    // marker | circleMarker | circle | polyline | polygon
    return `var hasData = false;
    var sTime = {start: ${aTime.start}, end: ${aTime.end}};

    function finalize() {
        queryList.forEach(function (query, idx) {
            var rows = $.db().query(query.sql);

            if (rows) {
                rows.forEach(function (row) {
                    hasData = true;
                    var tmpCoordinates = [];
                    if (row) tmpCoordinates = [row[columnIdxList[idx][0] + 1], row[columnIdxList[idx][1] + 1]];

                    $.yield({
                        type: shapeList[idx],
                        coordinates: tmpCoordinates,
                        properties: {
                             ${sTooltipContents ?? ''}
                            color: colorList[idx],
                            radius: radiusList[idx]
                        }
                    });
                });
            }

            if (!hasData) {
                $.yield({
                    type: "marker",
                    coordinates: [37.4856729, 126.8954779],
                    properties: {
                        tooltip: {
                            content: '<div style="background:#fff; padding: 4px 14px; border-radius:4px; text-align:center; max-width:90vw; word-break:break-word;">' +
                                    '<span style="color:${ERR_COLOR}; font-size:${ERR_FONT_SIZE}px; font-family:${ERR_FONT_FAMILY};">No data available</span><br/>' +
                                    '<span style="color:#64748b; font-size:${ERR_FONT_SIZE}px; font-family:${ERR_FONT_FAMILY}; display:inline-block; max-width:100%;">' + new Date(sTime.start).toLocaleString('en-GB') + ' ~ ' + new Date(sTime.end).toLocaleString('en-GB') + '</span>' +
                                    '</div>',
                            permanent: true,
                            direction: 'center'
                        },
                        color: 'transparent',
                        fillOpacity: 0,
                        radius: 0
                    }
                });
            }
        })
    }`;
};
/** ADV SCATTER func*/
const AdvScatterFunc = () => {
    return `(obj) => {
        \t\t${SYNTAX_ERR('!obj.success', 'center')}
        \t\tif (sQuery?.[aIdx]?.alias === '') _chartOption.series[aIdx].name = obj?.data?.columns?.[1];
        \t\t_chartOption.series[aIdx].data = obj?.data?.rows ?? [];
        \t\t_chart.setOption(_chartOption);
        \t}`;
};

export const DashboardChartCodeParser = (
    aChartOptions: any,
    aChartType: string,
    aParsedQuery: any,
    aPanelVersion: string,
    isSave: boolean = false,
    aPanelId?: string,
    aYAxisOptions?: any,
    request?: number
) => {
    const sDataType = aParsedQuery[0]?.dataType ?? 'TIME_VALUE';
    const sAccToken = !isSave && readDashboardStorage('accessToken');
    const sXConsoleId = !isSave && readDashboardStorage('consoleId');
    const sTime = aParsedQuery[0]?.time ?? { start: '0', end: '0' };
    let sInjectFunc = null;

    if (aChartType === 'geomap') return Geomapfunc(aChartOptions, sTime);
    else if (aChartType === 'text') sInjectFunc = TextFunc(aChartOptions, aPanelVersion, sTime, aPanelId);
    else if (aChartType === 'advScatter') sInjectFunc = AdvScatterFunc();
    else {
        if (sDataType === 'TIME_VALUE') sInjectFunc = TimeValueFunc(sTime, aYAxisOptions);
        if (sDataType === 'NAME_VALUE' && aChartType !== 'liquidFill') sInjectFunc = NameValueFunc(aChartType, aChartOptions, aPanelVersion, sTime);
        if (sDataType === 'NAME_VALUE' && aChartType === 'liquidFill') sInjectFunc = LiquidNameValueFunc(aChartOptions, aPanelVersion, sTime);
    }
    // GEN variable
    const sDynamicVariable = aParsedQuery.map((aQuery: any) => {
        return {
            query: `${aQuery.query}`,
            idx: aQuery.idx,
            alias: aQuery.alias,
            color: aQuery.color,
            isFakePlaceholder: aQuery.isFakePlaceholder,
        };
    });

    // Saved TQL runs independently. Live panels share their request ID with this script
    // through the chart container so an old series cannot update a reused ECharts instance.
    const fenced = request !== undefined && !isSave;
    const guard = fenced ? `const root = _chart.getDom()?.closest('[data-chart-request]');
        const attempt = root?.chartAttempt;
        const controller = new AbortController();
        const isCurrent = () => !controller.signal.aborted && root?.isConnected && root.dataset.chartRequest === "${request}";
        const report = result => {
            if (!isCurrent() || root.dataset.chartSeriesResult !== 'pending') return;
            root.dataset.chartSeriesResult = result;
            root.dispatchEvent(new Event('chart-series-result'));
        };` : 'const attempt = undefined; const isCurrent = () => true; const report = () => {};';
    const hasPoint = `rows.some(row => Array.isArray(row) && row[0] != null && !${NO_VALUE('row[1]')})`;
    const text = aChartType === 'text';
    const buffered = !text && sDataType === 'NAME_VALUE' && aChartType !== 'liquidFill';
    const painted = text ? `(aIdx === 1 ? ${hasPoint} : !${NO_VALUE(FIRST_VALUE)})`
        : sDataType === 'NAME_VALUE' ? `!${NO_VALUE(FIRST_VALUE)}` : hasPoint;
    const apply = `obj => {
            if (!isCurrent()) return;
            const rows = obj.data?.rows;
            const hasValue = obj.success && ${painted};
            const state = obj.success ? (hasValue ? 'painted' : 'empty') : obj.queryError ? 'drawnError' : 'failed';
            (${sInjectFunc})(obj);
            if (hasValue && !${buffered}) clearError();
            ${buffered ? "if (hasValue || state === 'drawnError') lastPaintWasError = state === 'drawnError';" : ''}
            slots[aIdx] = state;
            ${text || buffered ? '' : "if (state === 'painted') { attempt?.record(slots); report('painted'); }"}
        }`;
    const finalize = `() => {
            if (!isCurrent()) return;
            ${text ? `if (slots.some(state => state === 'failed' || state === 'drawnError')) {
                attempt?.record(['failed']);
                report('failed');
                return;
            }` : ''}
            ${buffered ? `if (slots.includes('painted')) {
                try {
                    _chartOption.series[0].data = sData.filter(Boolean);
                    _chart.setOption(_chartOption);
                    if (!lastPaintWasError) clearError();
                } catch {
                    slots.fill('failed');
                }
            }` : ''}
            attempt?.record(slots);
            report(slots.includes('painted') ? 'painted' : slots.every(state => state === 'empty') ? 'empty' : 'failed');
        }`;
    // GEN func
    const sFunction = `function getData(aTql, aIdx) {
        \treturn fetch("${window.location.origin}${dashboardTqlPath(isSave)}", {
            \tmethod: "POST",
            \theaders: {"Accept": "application/json, text/plain, */*", "Content-Type": "text/plain" ${
                isSave ? '' : `, "Authorization": ${JSON.stringify('Bearer ' + sAccToken)}, "X-Console-Id": ${JSON.stringify(sXConsoleId + ', console-log-level=NONE')}`
            }},
            \tbody: aTql${fenced ? ', signal: controller.signal' : ''}
        \t})
        \t.then(async rsp => {
            let obj;
            try { obj = await rsp.json(); } catch { /* An HTTP error can be an HTML page. */ }
            if (rsp.ok !== false && obj?.success === true && Array.isArray(obj.data?.rows) && obj.data.rows.every(Array.isArray)) return obj;
            const queryError = obj?.success === false && typeof obj.reason === 'string' && obj.reason.trim().length > 0;
            const fallback = rsp.ok === false ? 'HTTP ' + rsp.status : 'Failed to load the chart.';
            return { success: false, queryError, reason: queryError ? obj.reason : fallback };
        })
        \t.then(${apply})
        \t.catch((err) => { sCount += 1; slots[aIdx] = 'failed'; })
        };`;
    // GEN loop
    const sLoop = fenced ? `if (isCurrent() && (!attempt || attempt.run(Number(root.dataset.chartRequest)))) {
            const cancel = () => controller.abort();
            root.addEventListener('cancel-chart-series', cancel, { once: true });
            root.dataset.chartSeriesResult = 'pending';
            root.dataset.chartSeriesPending = "${request}";
            root.dataset.chartSeriesStartedAt = String(performance.now());
            const requests = start();
            if (requests.length > 1) Promise.race(requests).then(() => {
                if (isCurrent()) root.dataset.chartSeriesPartialAt = String(performance.now());
            });
            Promise.all(requests).then(finalize).finally(() => {
                root.removeEventListener('cancel-chart-series', cancel);
                if (root.dataset.chartSeriesPending === "${request}") {
                    report('failed');
                    delete root.dataset.chartSeriesPending;
                    delete root.dataset.chartSeriesStartedAt;
                    delete root.dataset.chartSeriesPartialAt;
                }
            });
        }` : 'Promise.all(start()).then(finalize);';

    return `{
        let sQuery = ${JSON.stringify(sDynamicVariable)};
        let sData = [];
        ${buffered ? 'let lastPaintWasError = false;' : ''}
        let sErr = [];
        let sCount = 0;
        let sEmptyFlags = [];
        let sEmptyCount = 0;
        ${guard}
        const slots = sQuery.map(entry => entry.isFakePlaceholder ? 'empty' : 'pending');
        const clearError = () => {
            if (!_chart.hasErrorGraphic) return;
            _chart.setOption({ graphic: [{ id: 'neo-chart-error', $action: 'remove' }] });
            _chart.hasErrorGraphic = false;
            delete _chartOption.graphic;
            sErr = [];
        };
        const start = () => sQuery.map((entry, idx) => entry.isFakePlaceholder ? Promise.resolve() : getData(entry.query, idx));
        const finalize = ${finalize};
        ${sFunction}
        ${sLoop}
    }`;
};
