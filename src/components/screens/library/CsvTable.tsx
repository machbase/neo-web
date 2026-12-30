import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TableVirtuoso } from 'react-virtuoso';
import { Screen } from '@/design-system/components';
import { columnWidth, gridShare, gridWidths } from '../shared/gridWidths';
import { csvValue, setCsvField, type CsvScan } from './csvText';
import grid from '../catalog/Catalog.module.scss';
import styles from './DocumentEditor.module.scss';

/** The rows a column's width is taken from: it stays as the fields are typed in. */
const MEASURED_ROWS = 300;

export interface CsvTableProps {
    text: string;
    scan: CsvScan;
    onChange: (aText: string) => void;
}

/** A CSV document as rows whose fields are typed in where they stand (#1610). Its first line is the names. */
export const CsvTable = ({ text, scan, onChange }: CsvTableProps) => {
    const { t } = useTranslation();
    const { lines, columns } = scan;
    const sNames = Array.from({ length: columns }, (_, i) => csvValue(text, lines[0]?.fields[i]));
    const sRows = useMemo(() => lines.slice(1), [lines]);
    const [sMeasured, setMeasured] = useState<{ columns: number; widths: string[] }>();
    let sWidths = sMeasured?.widths ?? [];
    if (sMeasured?.columns !== columns) {
        sWidths = gridWidths(sNames.map((aName) => [aName]), sRows.slice(0, MEASURED_ROWS).map(({ fields }) => fields.map((aField) => csvValue(text, aField))), 28).map((aWidth) => `max(80px, ${aWidth})`);
        setMeasured({ columns, widths: sWidths });
    }

    if (!lines.length) return <Screen.State variant="empty" title={t('workspace.library.csv.empty.title')}>{t('workspace.library.csv.empty.body')}</Screen.State>;
    return (
        <TableVirtuoso
            className={`${grid.grid} ${styles.csv}`}
            data={sRows}
            fixedItemHeight={28}
            data-testid="library-csv"
            fixedHeaderContent={() => (
                <tr style={gridShare(sWidths)}>
                    <th className={grid.number}>#</th>
                    {sNames.map((aName, i) => (
                        <th key={i} title={aName} style={columnWidth(sWidths[i])}>
                            {aName}
                        </th>
                    ))}
                </tr>
            )}
            itemContent={(aIndex, aLine) => (
                <>
                    <td className={grid.number}>{aIndex + 1}</td>
                    {sNames.map((aName, i) => {
                        const sValue = csvValue(text, aLine.fields[i]);
                        // a field of one line would take the breaks out
                        const sHasBreak = /[\r\n]/.test(sValue);
                        return (
                            <td key={i}>
                                <input
                                    value={sValue}
                                    readOnly={sHasBreak}
                                    title={sHasBreak ? t('workspace.library.csv.break.tooltip') : undefined}
                                    aria-label={t('workspace.library.csv.field.aria-label', { row: aIndex + 1, column: aName || i + 1 })}
                                    spellCheck={false}
                                    onChange={(aEvent) => onChange(setCsvField(text, aLine, i, aEvent.target.value))}
                                />
                            </td>
                        );
                    })}
                </>
            )}
        />
    );
};
