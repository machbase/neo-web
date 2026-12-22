import { useTranslation } from 'react-i18next';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { ErrorBoundary, SplitPane, Pane, Page, Tabs, Button } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { getTqlChart } from '@/api/repository/machiot';
import { useSetRecoilState } from 'recoil';
import { useFileEditor } from '@/components/monaco/useFileEditor';
import { Table } from './Table';
import './index.scss';
import { Markdown } from '../worksheet/Markdown';
import { isValidJSON } from '@/utils';
import { stringifyJsonSafely } from '@/utils/safeJson';
import { MonacoEditor } from '@/components/monaco/MonacoEditor';
import {
    AiOutlineFileDone,
    AiOutlineFileMarkdown,
    BarChart,
    Save,
    VscJson,
    PiFileCsvThin,
    TableHeader,
    TableNotHeader,
    LuFlipVertical,
    Play,
    SaveAs,
    MdLink,
} from '@/assets/icons/Icon';
import { FaStop } from 'react-icons/fa';
import { TqlCsvParser } from '@/utils/tqlCsvParser';
import { Loader } from '../loader';
import { ShowVisualization } from './ShowVisualization';
import { DetermineTqlResultType, E_TQL_SCR, TqlResType } from '@/utils/TQL/TqlResParser';
import { createErrorLog } from '../console/connectionMessages';
import { gWsLog } from '@/recoil/websocket';
import { useAbortController } from '@/hooks/useAbortController';
import { useShareAvailability } from '@/hooks/useShareAvailability';
interface TqlProps {
    ownerTabId?: string;
    externalSyncRevision?: number;
    pIsActiveTab: boolean;
    pCode: string;
    pIsSave: any;
    setIsSaveModal: React.Dispatch<React.SetStateAction<boolean>>;
    pHandleSaveModalOpen: any;
    pSetDragStat: any;
}

const Tql = (props: TqlProps) => {
    const { t } = useTranslation();
    const { pIsActiveTab, pCode, pHandleSaveModalOpen, setIsSaveModal, pSetDragStat, pIsSave } = props;
    const [isVertical, setIsVertical] = useState<boolean>(true);
    const { owner, markdownProps, handleChangeText, handleCopyLink } = useFileEditor(props.ownerTabId, pIsActiveTab);
    // The copied /db/tql link answers 401 on a server with HTTP token auth on (#1576): no Copy link there.
    const sShareAvailable = useShareAvailability();
    const [sCsv, setCsv] = useState<string[][]>([]);
    const [sCsvHeader, setCsvHeader] = useState<string[]>([]);
    const [sIsHeader, setHeader] = useState<boolean>(true);
    const [sMarkdown, setMarkdown] = useState<any>('');
    const [sVisualData, setVisualData] = useState<string>('');
    // const [sMapData, setMapData] = useState<any>(undefined);
    const [sResultType, setResultType] = useState<string>('text');
    const [sTextField, setTextField] = useState<string>('');
    // UI status is separate from server text, which may happen to say the same thing.
    const [sUiStatus, setUiStatus] = useState<'processing' | 'cancelled' | 'error' | null>(null);
    const [sIsPrettier, setIsPrettier] = useState<boolean>(false);
    // Whether the result is JSON, and its indented form — undefined when it is nested too deeply to
    // print back. Such a result is shown as received, and the format button says why it cannot help.
    const { sIsJsonText, sPrettyText } = useMemo(() => {
        if (!isValidJSON(sTextField)) return { sIsJsonText: false, sPrettyText: undefined };
        return { sIsJsonText: true, sPrettyText: stringifyJsonSafely(JSON.parse(sTextField), 4) };
    }, [sTextField]);
    const sCannotFormatJson = sIsJsonText && sPrettyText === undefined;
    const [sizes, setSizes] = useState<string[] | number[]>(['50%', '50%']);
    const setConsoleList = useSetRecoilState<any>(gWsLog);
    const [sLoadState, setLoadState] = useState<boolean>(false);
    const { createSignal, abort } = useAbortController();

    const handleSplitVertical = () => {
        setIsVertical(true);
    };
    const handleSplitHorizontal = () => {
        setIsVertical(false);
    };
    const showText = useCallback((aText: string) => {
        setResultType('text');
        setTextField(aText);
    }, []);

    const getTqlData = useCallback(async (aText: string) => {
        setIsPrettier(false);
        setHeader(true);
        setLoadState(true);
        setUiStatus('processing');
        showText('');

        const signal = createSignal();

        try {
            const sResult: any = await getTqlChart(aText, undefined, signal);

            setUiStatus(null);
            const { parsedType, parsedData } = DetermineTqlResultType(E_TQL_SCR.TQL, { status: sResult?.status, headers: sResult?.headers, data: sResult?.data, text: sResult?.request?.response });

            setResultType(parsedType);
            if (parsedType === TqlResType.VISUAL) {
                setVisualData('');
                setVisualData(parsedData);
            } else if (parsedType === TqlResType.MRK) {
                setMarkdown('');
                setMarkdown(parsedData);
            } else if (parsedType === TqlResType.XHTML) {
                setMarkdown('');
                setMarkdown(parsedData);
            } else if (parsedType === TqlResType.CSV) {
                setCsv([]);
                setCsvHeader([]);
                const [sParsedCsvBody, sParsedCsvHeader] = TqlCsvParser(parsedData);
                setCsv(sParsedCsvBody);
                setCsvHeader(sParsedCsvHeader);
            } else if (parsedType === TqlResType.NDJSON) {
                setTextField(parsedData);
            } else {
                setIsPrettier(true);
                showText(parsedData);
            }
        } catch (e: any) {
            if (e?.code === 'ERR_CANCELED') {
                setUiStatus('cancelled');
                showText('');
                return;
            }
            setUiStatus(e?.message ? null : 'error');
            showText(e?.message || '');
            const entry = createErrorLog(e?.message, 'tql-ui.error.label');
            setConsoleList((prev: any) => [...prev, entry]);
        } finally {
            setLoadState(false);
        }
    }, [createSignal, showText, setConsoleList]);

    // A tab opened from a New-tab example runs once on arrival, so its result is already showing.
    useEffect(() => {
        const initial = owner.read();
        if (!initial?.autoRun) return;
        owner.update(board => ({ ...board, autoRun: false }));
        getTqlData(initial.code);
    }, [owner, getTqlData]);

    const handleChangeHeader = (aValue: any[]) => {
        if (!aValue?.[0]) return;
        const tempHeaders: string[] = [];
        aValue[0].map((aItem: string, aIdx: number) => {
            if (sIsHeader) {
                tempHeaders.push(aItem);
            } else {
                tempHeaders.push('column' + aIdx);
            }
        });
        setCsvHeader(tempHeaders);
        setHeader(!sIsHeader);
    };

    const Resizer = () => {
        return <SashContent className={`${isVertical ? 'sash-style-vertical' : 'sash-style-horizontal'}`} />;
    };

    return (
        <Page>
            <SplitPane
                sashRender={() => Resizer()}
                className="split-pane--below-header"
                split={isVertical ? 'vertical' : 'horizontal'}
                sizes={sizes}
                onDragEnd={() => pSetDragStat(false)}
                onDragStart={() => pSetDragStat(true)}
                onChange={setSizes}
            >
                <Pane minSize={50} boundaryResetKeys={[props.externalSyncRevision]}>
                    <Page.Header>
                        <Button
                            variant="ghost"
                            size="icon"
                            isToolTip
                            toolTipContent={t(sLoadState ? 'sql-ui.stop.label' : 'sql-ui.run.label')}
                            icon={sLoadState ? <FaStop size={14} /> : <Play size={16} />}
                            onClick={() => (sLoadState ? abort() : getTqlData(pCode))}
                            data-testid="tql-run"
                            aria-label={t(sLoadState ? 'sql-ui.stop.label' : 'sql-ui.run.label')}
                        />
                        <Button.Group>
                            <DocumentVersion tabId={owner.ownerTabId} />
                            <Button variant="ghost" size="icon" isToolTip toolTipContent={t('save-dialog.save.label')} icon={<Save size={16} />} onClick={pHandleSaveModalOpen} aria-label={t('save-dialog.save.label')} />
                            <Button
                                variant="ghost"
                                size="icon"
                                isToolTip
                                toolTipContent={t('sql-ui.save-as.label')}
                                icon={<SaveAs size={16} />}
                                onClick={() => setIsSaveModal(true)}
                                aria-label={t('sql-ui.save-as.label')}
                            />
                            {pIsSave && sShareAvailable && (
                                <Button
                                    icon={<MdLink size={16} />}
                                    variant="ghost"
                                    size="icon"
                                    isToolTip
                                    toolTipContent={t('tql-ui.copy-link.label')}
                                    onClick={handleCopyLink}
                                    data-testid="tql-copy-link"
                                    aria-label={t('tql-ui.copy-link.label')}
                                />
                            )}
                        </Button.Group>
                    </Page.Header>
                    <Page.Body>
                        <MonacoEditor owner={owner} pIsActiveTab={pIsActiveTab} pText={pCode} pLang="tql" onSelectLine={() => null} onChange={handleChangeText} onRunCode={getTqlData} />
                    </Page.Body>
                </Pane>
                <Pane style={{ overflow: 'initial' }} minSize={50}>
                    {/* The result side on its own: a result that cannot be shown no longer takes the query editor with
                        it, so the query can be fixed and run again — the next result is shown afresh. */}
                    <ErrorBoundary name="tab-result:tql" variant="region" resetKeys={[sResultType, sTextField, sCsv, sMarkdown, sVisualData]}>
                        <Page.Header>
                            <Tabs.Root selectedTab="RESULT" onTabSelect={() => {}}>
                                <Tabs.Header variant="sub">
                                    <Tabs.List>
                                        <Tabs.Item value="RESULT" variant="sub">
                                            {sResultType === 'text' || sResultType === 'ndjson' ? <AiOutlineFileDone size={12} /> : null}
                                            {sResultType === 'mrk' ? <AiOutlineFileMarkdown size={12} /> : null}
                                            {sResultType === 'csv' ? <PiFileCsvThin size={12} /> : null}
                                            {sResultType === 'html' ? <BarChart size={12} /> : null}
                                            <span>{t('sql-ui.result.label')}</span>
                                        </Tabs.Item>
                                    </Tabs.List>
                                </Tabs.Header>
                            </Tabs.Root>
                            <Button.Group>
                                {sResultType === 'text' && sTextField !== '' && !sLoadState ? (
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        isToolTip
                                        toolTipContent={t(sCannotFormatJson ? 'sql-result.json-too-deep.label' : 'sql-result.json-format.label')}
                                        icon={<VscJson size={16} />}
                                        active={sIsPrettier && !sCannotFormatJson}
                                        disabled={sCannotFormatJson}
                                        onClick={() => setIsPrettier(!sIsPrettier)}
                                        aria-label={t('sql-result.json-format.label')}
                                        data-testid="tql-json-format"
                                    />
                                ) : null}
                                {sResultType === 'csv' && sCsv.length > 0 ? (
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        isToolTip
                                        toolTipContent={t(sIsHeader ? 'tql-ui.hide-header.label' : 'tql-ui.show-header.label')}
                                        icon={sIsHeader ? <TableHeader size={16} /> : <TableNotHeader size={16} />}
                                        active={sIsHeader}
                                        onClick={() => handleChangeHeader(sCsv)}
                                        aria-label={t(sIsHeader ? 'tql-ui.hide-header.label' : 'tql-ui.show-header.label')}
                                    />
                                ) : null}
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    isToolTip
                                    toolTipContent={t('dashboard-variable.vertical.label')}
                                    icon={<LuFlipVertical size={16} style={{ transform: 'rotate(90deg)' }} />}
                                    active={isVertical}
                                    onClick={handleSplitVertical}
                                    aria-label={t('dashboard-variable.vertical.label')}
                                />
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    isToolTip
                                    toolTipContent={t('dashboard-variable.horizontal.label')}
                                    icon={<LuFlipVertical size={16} />}
                                    active={!isVertical}
                                    onClick={handleSplitHorizontal}
                                    aria-label={t('dashboard-variable.horizontal.label')}
                                />
                            </Button.Group>
                        </Page.Header>
                        <Page.Body style={{ padding: '2px 4px' }}>
                            {sResultType === 'csv' ? (
                                sCsv.length === 0 ? (
                                    <div style={{ textAlign: 'center', padding: '20px' }}>{t('tql-ui.no-record.label')}</div>
                                ) : (
                                    <Table headers={sCsvHeader} items={sIsHeader ? sCsv : sCsv.filter((_, aIdx) => aIdx !== 0)} />
                                )
                            ) : null}
                            {sResultType === 'text' && (sTextField || sUiStatus) ? (
                                sIsPrettier && sPrettyText !== undefined ? (
                                    <pre className="tql-result-text-pre" data-testid="tql-result-text">{sPrettyText}</pre>
                                ) : (
                                    <div style={{ margin: '-2px -4px', padding: '0 1rem', display: 'flex', alignItems: 'center' }}>
                                        <pre className="tql-result-text-pre" data-testid="tql-result-text">{sUiStatus === 'error' ? t('tql-ui.error.label') : sUiStatus ? t(`sql-ui.${sUiStatus}.label`) : sTextField}</pre>
                                        {sLoadState && (
                                            <div style={{ marginLeft: '4px' }}>
                                                <Loader width="12px" height="12px" borderRadius="90%" />
                                            </div>
                                        )}
                                    </div>
                                )
                            ) : null}
                            {sResultType === 'ndjson' &&
                                (sTextField && String(sTextField).trim() !== '' ? (
                                    <pre>{sTextField}</pre>
                                ) : (
                                    <div style={{ textAlign: 'center', padding: '20px' }}>{t('tql-ui.no-record.label')}</div>
                                ))}
                            {/* Map & Chart */}
                            {sResultType === 'visual' ? <ShowVisualization pData={sVisualData} pLoopMode={false} /> : null}
                            {sResultType === 'mrk' ? <Markdown {...markdownProps} pIdx={1} pContents={sMarkdown} pType="mrk" /> : null}
                            {sResultType === 'xhtml' ? <Markdown {...markdownProps} pIdx={1} pContents={sMarkdown} /> : null}
                        </Page.Body>
                    </ErrorBoundary>
                </Pane>
            </SplitPane>
        </Page>
    );
};

export default Tql;
