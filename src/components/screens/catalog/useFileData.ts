import { useState } from 'react';
import { fileRowsSql, readFileBins, readFileExtent, readFileLastValue, readFilePoints, type CatalogRange, type FileQuery } from '@/api/repository/catalog';
import type { KnownFile } from '../stages/FileGate';
import { numberColumns, timeColumns } from '../stages/stageModel';
import { useFileHead, useFileRows, versionOf } from '../stages/useFileRows';
import { autoStep, binSeries, pointSeries } from './catalogModel';
import { LIMITS } from './LimitMenu';
import { TAG_COLORS } from './seriesOption';
import { useRead } from './useRead';
import { RAW_POINTS, type SeriesAnswer } from './useSeries';

/** Bytes a file may have for its rows to be counted and drawn without being asked to: one to three seconds' work for the server (46 MB/s of CSV, 16 MB/s of Parquet). */
const READ_FREELY = 50_000_000;

/** A file's rows, how many it has, and one of its columns over time. Counting and drawing each read the whole file. */
export const useFileData = (aFile: KnownFile, aIsDrawn: boolean) => {
    const [limit, setLimit] = useState(LIMITS[0]);
    const [sTime, setTime] = useState('');
    const [sValue, setValue] = useState('');
    const [zoom, setZoom] = useState<CatalogRange>();
    const [sIsAllowed, setIsAllowed] = useState(false);
    const sVersion = versionOf(aFile);

    // the first rows tell the columns: everything else stands on them
    const head = useFileHead(sVersion, aFile, LIMITS[0]);
    const file = { ...aFile, clocks: head.data?.clocks, holds: head.data?.holds };
    const columns = head.data?.columns ?? [];
    const times = timeColumns(columns);
    const time = times.find(({ name }) => name === sTime) ?? times[0];
    const values = numberColumns(columns).filter(({ name }) => name !== time?.name);
    const value = values.find(({ name }) => name === sValue) ?? values[0];

    const isFree = sIsAllowed || (file.size ?? Infinity) <= READ_FREELY;
    const extent = useRead(head.data && isFree ? `${sVersion}${time?.name}` : null, () => readFileExtent(file, time));
    const range = extent.data?.range;
    const shown = zoom ?? range;

    const sQuery: FileQuery = zoom ? { file, time, range: zoom, shift: extent.data?.shift } : { file };
    const sIsHead = !zoom && limit === LIMITS[0];
    const part = useFileRows(head.data && !sIsHead ? JSON.stringify([sVersion, time?.name, zoom, limit]) : null, sQuery, limit);

    const series = useRead<SeriesAnswer>(
        aIsDrawn && value && time && shown && !extent.loading ? JSON.stringify([sVersion, time, value, shown]) : null,
        async () => {
            const sSeriesQuery = { file, time, value: value.name, range: shown!, shift: extent.data!.shift };
            const step = autoStep('time', shown!);
            const sBins = await readFileBins(sSeriesQuery, step);
            const isRaw = sBins.reduce((aSum, { count }) => aSum + count, 0) <= RAW_POINTS;
            const points = isRaw ? pointSeries(await readFilePoints(sSeriesQuery, RAW_POINTS)) : binSeries(sBins, step, 'band', shown![0]);
            const sLastBin = sBins.at(-1);
            const last = isRaw
                ? points.at(-1)?.value
                : sLastBin && (await readFileLastValue({ ...sSeriesQuery, range: [Math.max(sLastBin.at, shown![0]), shown![1]] }));
            return { series: [{ name: value.name, color: TAG_COLORS[0], points, last }], step: isRaw ? 0 : step, fromRollup: false, range: shown! };
        },
    );

    return {
        head,
        columns,
        rows: sIsHead ? head : part,
        limit,
        setLimit,
        times,
        time,
        setTime: (aName: string) => {
            setTime(aName);
            setZoom(undefined);
        },
        values,
        value,
        setValue,
        extent,
        range,
        zoom,
        setZoom,
        series,
        isFree,
        allow: () => setIsAllowed(true),
        sql: `${fileRowsSql(sQuery)}\nLIMIT ${limit};\n`,
    };
};
export type FileData = ReturnType<typeof useFileData>;
