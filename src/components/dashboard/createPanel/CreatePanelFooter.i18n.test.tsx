import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import CreatePanelFooter from './CreatePanelFooter';

jest.mock('./Block', () => ({ Block: ({ pBlockInfo, pShouldFocusTag }: any) => <div data-focus={pShouldFocusTag}>{pBlockInfo.tag}</div> }));
jest.mock('./Transform', () => ({ Transform: () => <div>transform-content</div> }));
jest.mock('./TimeRangeBlock', () => ({ TimeRangeBlock: () => <div>time-content</div> }));
jest.mock('./DistanceRangeBlock', () => ({ DistanceRangeBlock: () => <div>distance-content</div> }));

it('translates tabs while keeping series data and tab behavior', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const option = { type: 'Line', blockList: [{ id: 'b1', tag: 'SQL_TAG' }], transformBlockList: [] };
        const setOption = jest.fn();
        render(<CreatePanelFooter pTableList={[[1]]} pVariables={[]} pType="edit" pGetTables={jest.fn()} pSetPanelOption={setOption} pPanelOption={option} />);
        expect(screen.getByText('SQL_TAG')).toBeInTheDocument();
        expect(screen.getByText('계열')).toBeInTheDocument();
        fireEvent.click(screen.getByText('변환'));
        expect(screen.getByText('transform-content')).toBeInTheDocument();
        expect(setOption).not.toHaveBeenCalled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

jest.mock('react-tooltip', () => ({ Tooltip: ({ content }: { content: string }) => <span role="tooltip">{content}</span> }));

it('keeps the configured series limit when the tooltip changes language', async () => {
    const option = { type: 'Line', chartOptions: { tagLimit: 1 }, blockList: [{ id: 'b', tag: 'SQL_TAG', isVisible: true }], transformBlockList: [] };
    render(<CreatePanelFooter pTableList={[[1]]} pVariables={[]} pType="edit" pGetTables={jest.fn()} pSetPanelOption={jest.fn()} pPanelOption={option} />);
    expect(screen.getByText('A panel holds up to 1 series')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(/최대 1개/)).toBeInTheDocument();
        expect(screen.getByTestId('add-series')).toBeDisabled();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('returns to Series and marks just the first invalid tag even for block 0', () => {
    const option = { type: 'Line', blockList: [{ id: 0, tag: 'first' }, { id: 1, tag: 'next' }], transformBlockList: [] };
    const panel = (id: number | null) => (
        <CreatePanelFooter pTableList={[[1]]} pVariables={[]} pType="edit" pGetTables={jest.fn()} pSetPanelOption={jest.fn()} pPanelOption={option} pMissingTagBlockId={id} />
    );
    const view = render(panel(null));
    fireEvent.click(screen.getByTestId('tab-transform'));
    expect(screen.getByText('transform-content')).toBeInTheDocument();
    view.rerender(panel(0));
    expect(screen.getByText('first')).toHaveAttribute('data-focus', 'true');
    expect(screen.getByText('next')).toHaveAttribute('data-focus', 'false');
});
