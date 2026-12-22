import { useTranslation } from 'react-i18next';
import { TaggedText } from '@/i18n/TaggedText';
import { fetchQuery } from '@/api/repository/database';
import { useEffect, useMemo, useState } from 'react';
import { E_TABLE_INFO, FetchCommonType } from './utils';
import { Modal, Page, Pagination, CommonTable } from '@/design-system/components';
import { useSchedule } from '@/hooks/useSchedule';
import { formatStatzResult } from './statzTableRows';
import { buildStatzCountQuery, buildStatzTableQuery, StatzModalInfo } from './statzTableQuery';
import moment from 'moment';

interface VirtualTableProps {
    pModalInfo: StatzModalInfo;
    pSetModalInfo: React.Dispatch<React.SetStateAction<StatzModalInfo>>;
}

const FETCH_LIMIT = 10;

export const StatzTableModal = ({ pModalInfo, pSetModalInfo }: VirtualTableProps) => {
    const { t } = useTranslation();
    const [sStatzList, setStatzInfo] = useState<FetchCommonType>();
    const [sPage, setPage] = useState<number>(1);
    const [sPageInput, setPageInput] = useState<string>('1');
    const [sLastUpdated, setLastUpdated] = useState<Date>(new Date());
    const [sRecordCnt, setRecordCnt] = useState<number>(pModalInfo.recordCnt);

    const FetchTable = async () => {
        let sCurPage = sPage ? sPage : 1;
        if (sCurPage > getMaxPageNum) sCurPage = getMaxPageNum;
        if (sCurPage < 1) sCurPage = 1;
        // `SELECT *` rather than the nine column names this used to spell out: the view's axis
        // columns are MIN_TIME/MAX_TIME/... on a time base and MIN_DISTANCE/MAX_DISTANCE/... on a
        // distance one, so naming either set makes the panel fail outright on the other. The
        // datetime formatting `TO_CHAR` was doing moved to `formatStatzResult`.
        const sQuery = buildStatzTableQuery(pModalInfo, (sCurPage - 1) * FETCH_LIMIT, FETCH_LIMIT);
        const [{ svrState, svrData }, sCount] = await Promise.all([fetchQuery(sQuery), fetchQuery(buildStatzCountQuery(pModalInfo))]);
        if (sCount.svrState) setRecordCnt(Number(sCount.svrData?.rows?.[0]?.[0] ?? 0));
        if (svrState) setStatzInfo(formatStatzResult(svrData));
        else setStatzInfo(undefined);
        setLastUpdated(new Date());
    };

    const handleClose = () => {
        pSetModalInfo({ state: false, filter: '', filterMode: 'search', table: undefined, recordCnt: 1 });
    };

    const handlePageChange = (newPage: number) => {
        setPage(newPage);
        setPageInput(newPage.toString());
    };

    const handlePageInputChange = (value: string) => {
        setPageInput(value);
    };

    const getMaxPageNum = useMemo(() => {
        return Math.ceil(sRecordCnt / FETCH_LIMIT);
    }, [sRecordCnt]);

    useEffect(() => {
        FetchTable();
    }, [sPage]);

    useEffect(() => {
        setPageInput(sPage.toString());
    }, [sPage]);

    useSchedule(FetchTable, 1000 * 3); // 3s

    return pModalInfo.state ? (
        <Modal.Root isOpen={pModalInfo.state} onClose={handleClose} size="lg" style={{ width: '80vw' }} data-testid="db-statz-modal">
            <Modal.Header>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', width: '100%' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <Modal.Title style={{ fontSize: '24px' }}>
                            <TaggedText i18nKey="statz-modal.header.title" tag="name" value={pModalInfo?.table?.[E_TABLE_INFO.TB_NM]} element={<p style={{ fontSize: '24px', fontWeight: 'bold', color: 'var(--neo-warning-text, #ff9800)' }} />} />
                        </Modal.Title>
                        {pModalInfo?.filter && <Modal.TitleSub>{t('statz-modal.filter.label', { filter: pModalInfo.filter })}</Modal.TitleSub>}
                    </div>
                    <Modal.Close />
                </div>
            </Modal.Header>
            <Modal.Body>
                <Page>
                    {sStatzList && sStatzList?.rows && sStatzList?.rows?.length > 0 ? (
                        <CommonTable data={sStatzList} stickyHeader getRowTestId={(aRow) => `row-${encodeURIComponent(String(aRow?.[0] ?? ''))}`} />
                    ) : (
                        <Page.ContentBlock>
                            <Page.ContentText pContent={t('common.unavailable.label')} />
                        </Page.ContentBlock>
                    )}
                </Page>
            </Modal.Body>
            <Modal.Footer style={{ flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Page.ContentDesc>{t('statz-modal.updated.success', { time: moment(sLastUpdated)?.format('YYYY-MM-DD HH:mm:ss') })}</Page.ContentDesc>
                </div>
                <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <Pagination data-testid="pagination" currentPage={sPage} totalPages={getMaxPageNum} onPageChange={handlePageChange} onPageInputChange={handlePageInputChange} inputValue={sPageInput} />
                </div>
            </Modal.Footer>
        </Modal.Root>
    ) : null;
};
