import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import ArrayElementDetailModal from './ArrayElementDetailModal';
import { queryTagArrayElementData } from './dataViewerApi';
import { DataViewerLocalError } from './dataViewerError';

jest.mock('./TagEChart', () => ({ __esModule: true, default: () => null }));
jest.mock('./dataViewerApi', () => ({ queryTagArrayElementData: jest.fn().mockResolvedValue({ rows: [{ base: 10, values: [42] }, { base: 20, values: [43] }], hasMore: false }), queryTagArrayBoundaryRange: jest.fn() }));

test('translates detail controls while preserving the query and displayed data', async () => {
    render(<ArrayElementDetailModal dbName="DB" userName="SYS" tableName="T" tagName="Plant A" indexes={[2]} metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} tagColumn="NAME" timeColumn="TIME" valueColumn="VALUE" baseKind="distance" formatBase={String} timeFormat="" timeZone="UTC" from={0} to={30} onBack={jest.fn()} onClose={jest.fn()} onOpenTagAnalyzer={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('42')).toBeInTheDocument());
    const calls = (queryTagArrayElementData as jest.Mock).mock.calls.length;
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('button', { name: '요소 선택으로 돌아가기' })).toBeInTheDocument();
        expect(screen.getAllByText('VALUE[2]')).toHaveLength(2);
        expect(screen.getByText('42')).toBeInTheDocument();
        expect((queryTagArrayElementData as jest.Mock).mock.calls.length).toBe(calls);
        expect(queryTagArrayElementData).toHaveBeenCalledWith(expect.objectContaining({ tagName: 'Plant A', indexes: [2], from: 0, to: 30 }));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('keeps a server error unchanged after switching language', async () => {
    (queryTagArrayElementData as jest.Mock).mockRejectedValueOnce(new Error('Engine: table unavailable'));
    render(<ArrayElementDetailModal dbName="DB" userName="SYS" tableName="T" tagName="Plant A" indexes={[2]} metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} tagColumn="NAME" timeColumn="TIME" valueColumn="VALUE" baseKind="distance" formatBase={String} timeFormat="" timeZone="UTC" from={0} to={30} onBack={jest.fn()} onClose={jest.fn()} onOpenTagAnalyzer={jest.fn()} />);
    await screen.findByText('Engine: table unavailable');
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('Engine: table unavailable')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    [new DataViewerLocalError('Failed to load ARRAY elements.', 'array-elements-failed'), 'ARRAY 요소를 불러오지 못했습니다.'],
    [new Error('Failed to load ARRAY elements.'), 'Failed to load ARRAY elements.'],
])('distinguishes local and server ARRAY errors without repeating queries', async (error, expected) => {
    (queryTagArrayElementData as jest.Mock).mockRejectedValueOnce(error);
    render(<ArrayElementDetailModal dbName="DB" userName="SYS" tableName="T" tagName="Plant A" indexes={[2]} metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} tagColumn="NAME" timeColumn="TIME" valueColumn="VALUE" baseKind="distance" formatBase={String} timeFormat="" timeZone="UTC" from={0} to={30} onBack={jest.fn()} onClose={jest.fn()} onOpenTagAnalyzer={jest.fn()} />);
    await screen.findByText('Failed to load ARRAY elements.');
    const calls = (queryTagArrayElementData as jest.Mock).mock.calls.length;
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(expected)).toBeInTheDocument();
        expect((queryTagArrayElementData as jest.Mock).mock.calls.length).toBe(calls);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('updates the chart limit message without repeating queries or changing data', async () => {
    (queryTagArrayElementData as jest.Mock).mockResolvedValueOnce({ rows: [{ base: 10, values: [42] }, { base: 20, values: [43] }], hasMore: false }).mockResolvedValueOnce({ rows: [], hasMore: true });
    render(<ArrayElementDetailModal dbName="DB" userName="SYS" tableName="T" tagName="Plant A" indexes={[2]} metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} tagColumn="NAME" timeColumn="TIME" valueColumn="VALUE" baseKind="distance" formatBase={String} timeFormat="" timeZone="UTC" from={0} to={30} onBack={jest.fn()} onClose={jest.fn()} onOpenTagAnalyzer={jest.fn()} />);
    await screen.findByText(i18n.t('array-detail.chart-limit.error'));
    const calls = (queryTagArrayElementData as jest.Mock).mock.calls.length;
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(i18n.t('array-detail.chart-limit.error'))).toBeInTheDocument();
        expect(screen.getByText('42')).toBeInTheDocument();
        expect((queryTagArrayElementData as jest.Mock).mock.calls.length).toBe(calls);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    [new DataViewerLocalError('Invalid ARRAY selection.', 'array-invalid-selection'), 'ARRAY 선택이 올바르지 않습니다.'],
    [new Error('Invalid ARRAY selection.'), 'Invalid ARRAY selection.'],
])('updates local ARRAY validation without changing equal server errors or retrying', async (error, expected) => {
    (queryTagArrayElementData as jest.Mock).mockRejectedValueOnce(error);
    render(<ArrayElementDetailModal dbName="DB" userName="SYS" tableName="T" tagName="Plant A" indexes={[2]} metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} tagColumn="NAME" timeColumn="TIME" valueColumn="VALUE" baseKind="distance" formatBase={String} timeFormat="" timeZone="UTC" from={0} to={30} onBack={jest.fn()} onClose={jest.fn()} onOpenTagAnalyzer={jest.fn()} />);
    await screen.findByText('Invalid ARRAY selection.');
    const calls = (queryTagArrayElementData as jest.Mock).mock.calls.length;
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(expected)).toBeInTheDocument();
        expect(queryTagArrayElementData).toHaveBeenCalledTimes(calls);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('updates a local analyzer handoff warning without reloading ARRAY data', async () => {
    const onOpenTagAnalyzer = jest.fn(() => ({ kind: 'viewer', key: 'valid-range' } as const));
    render(<ArrayElementDetailModal dbName="DB" userName="SYS" tableName="T" tagName="Plant A" indexes={[2]} metadata={{ kind: 'array', elementType: 8, cardinality: 3 }} tagColumn="NAME" timeColumn="TIME" valueColumn="VALUE" baseKind="distance" formatBase={String} timeFormat="" timeZone="UTC" from={0} to={30} onBack={jest.fn()} onClose={jest.fn()} onOpenTagAnalyzer={onOpenTagAnalyzer} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open in Tag Analyzer' })).toBeEnabled());
    const calls = (queryTagArrayElementData as jest.Mock).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Open in Tag Analyzer' }));
    expect(await screen.findByText('Choose a valid range whose start is before its end.')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('시작이 끝보다 앞선 올바른 범위를 선택하세요.')).toBeInTheDocument();
        expect(queryTagArrayElementData).toHaveBeenCalledTimes(calls);
        expect(onOpenTagAnalyzer).toHaveBeenCalledWith([2], expect.objectContaining({ from: 10, to: 20 }));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
