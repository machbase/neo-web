import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import ja from '@/i18n/locales/ja.json';
import zh from '@/i18n/locales/zh.json';
import { PanelHeader, type PanelHeaderState } from './PanelHeader';
import { PanelActionKey } from './panelActions';
import { TimeUnit } from '../../rangeExpression/intervalResolver';

beforeAll(() => {
    global.ResizeObserver = class {
        observe() {
            return undefined;
        }

        unobserve() {
            return undefined;
        }

        disconnect() {
            return undefined;
        }
    };
});

const HEADER_STATE: PanelHeaderState = {
    title: 'Initial title',
    mainRange: { start: 0, end: 10 },
    isNumericXAxis: true,
    intervalInfo: { kind: 'numeric', bucketWidth: 1 },
    actionState: { active: [], disabled: [] },
    canExportCsv: true,
    isOverlapSelected: false,
};

describe('PanelHeader', () => {
    it.each([
        { code: 'ja', pack: ja },
        { code: 'zh', pack: zh },
    ])('keeps the two menu buttons distinguishable in $code', async ({ code, pack }) => {
        i18n.addResourceBundle(code, 'translation', pack);
        try {
            await i18n.changeLanguage(code);
            render(
                <PanelHeader
                    state={HEADER_STATE}
                    onAction={jest.fn()}
                    onToggleOverlap={jest.fn()}
                    onRenamePanelTitle={jest.fn()}
                    onOpenMainRangeModal={jest.fn()}
                />,
            );

            for (const menu of ['extra', 'more'] as const) {
                const name = pack['panel-header'][`${menu}-aria`]['aria-label'];
                expect(screen.getByRole('button', { name })).toBe(screen.getByTestId(`${menu}-actions-trigger`));
            }
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
            i18n.removeResourceBundle(code, 'translation');
        }
    });

    it('exposes stable IDs and preserves direct-control behavior', () => {
        const onAction = jest.fn();
        const onToggleOverlap = jest.fn();
        const onRenamePanelTitle = jest.fn();
        const onOpenMainRangeModal = jest.fn();
        render(
            <PanelHeader
                state={HEADER_STATE}
                onAction={onAction}
                onToggleOverlap={onToggleOverlap}
                onRenamePanelTitle={onRenamePanelTitle}
                onOpenMainRangeModal={onOpenMainRangeModal}
            />,
        );

        expect(
            screen.getByTestId('header'),
        ).toHaveClass('panel-header');
        expect(screen.getByText('(interval: 1)')).toBeInTheDocument();
        fireEvent.click(
            screen.getByTestId('title-button'),
        );
        const titleInput = screen.getByTestId(
            'title-input',
        );
        fireEvent.change(titleInput, { target: { value: 'Renamed title' } });
        fireEvent.keyDown(titleInput, { key: 'Enter' });

        expect(onRenamePanelTitle).toHaveBeenCalledWith('Renamed title');
        fireEvent.click(
            screen.getByTestId('overlap-toggle'),
        );
        fireEvent.click(
            screen.getByTestId('main-range-button'),
        );
        expect(onToggleOverlap).toHaveBeenCalledTimes(1);
        expect(onOpenMainRangeModal).toHaveBeenCalledTimes(1);

        fireEvent.click(
            screen.getByRole('button', { name: 'Extra panel actions' }),
        );
        expect(
            screen.getByRole('button', { name: 'Set global range' }),
        ).toBeInTheDocument();
        fireEvent.click(
            screen.getByRole('button', { name: 'Set global range' }),
        );
        expect(onAction).toHaveBeenCalledWith(
            PanelActionKey.SET_GLOBAL_RANGE,
        );
    });

    it('tells assistive technology which Extra modes are on', () => {
        render(
            <PanelHeader
                state={{ ...HEADER_STATE, actionState: { active: [PanelActionKey.TOGGLE_HIGHLIGHT], disabled: [] } }}
                onAction={jest.fn()}
                onToggleOverlap={jest.fn()}
                onRenamePanelTitle={jest.fn()}
                onOpenMainRangeModal={jest.fn()}
            />,
        );

        const trigger = screen.getByRole('button', { name: 'Extra panel actions' });
        expect(trigger).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(trigger);
        expect(screen.getByTestId(`action-${PanelActionKey.TOGGLE_HIGHLIGHT}`)).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId(`action-${PanelActionKey.TOGGLE_ANNOTATION}`)).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId(`action-${PanelActionKey.SET_GLOBAL_RANGE}`)).not.toHaveAttribute('aria-pressed');
    });

    it('closes an open header menu when asked to', () => {
        const header = (menuCloseKey: number) => (
            <PanelHeader
                state={HEADER_STATE}
                onAction={jest.fn()}
                onToggleOverlap={jest.fn()}
                onRenamePanelTitle={jest.fn()}
                onOpenMainRangeModal={jest.fn()}
                menuCloseKey={menuCloseKey}
            />
        );
        const view = render(header(0));
        fireEvent.click(screen.getByRole('button', { name: 'Extra panel actions' }));
        expect(screen.getByTestId('tag-analyzer-panel-extra-menu')).toBeInTheDocument();

        view.rerender(header(1));
        expect(screen.queryByTestId('tag-analyzer-panel-extra-menu')).not.toBeInTheDocument();
    });
});

it('translates panel actions while preserving the title and action key', async () => {
    const action = jest.fn();
    render(<PanelHeader state={HEADER_STATE} onAction={action} onToggleOverlap={jest.fn()} onRenamePanelTitle={jest.fn()} onOpenMainRangeModal={jest.fn()} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('Initial title')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '원본 데이터 모드 켜기' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '원본 데이터 모드 켜기' }));
        expect(action).toHaveBeenCalledWith(PanelActionKey.TOGGLE_RAW);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates a time interval without changing the interval value', async () => {
    const interval = { IntervalType: TimeUnit.Second, IntervalValue: 2 };
    render(<PanelHeader state={{ ...HEADER_STATE, isNumericXAxis: false, intervalInfo: { kind: 'time', interval } }} onAction={jest.fn()} onToggleOverlap={jest.fn()} onRenamePanelTitle={jest.fn()} onOpenMainRangeModal={jest.fn()} />);
    try {
        expect(screen.getByText('(interval: 2sec)')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('(간격: 2초)')).toBeInTheDocument();
        expect(interval).toEqual({ IntervalType: TimeUnit.Second, IntervalValue: 2 });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('does not corrupt an untouched title or drop a Korean rename when language changes during inline editing', async () => {
    const onRename = jest.fn();
    render(
        <PanelHeader
            state={{ ...HEADER_STATE, title: 'New chart' }}
            onAction={jest.fn()}
            onToggleOverlap={jest.fn()}
            onRenamePanelTitle={onRename}
            onOpenMainRangeModal={jest.fn()}
        />,
    );
    try {
        fireEvent.click(screen.getByTestId('title-button'));
        expect(screen.getByTestId('title-input')).toHaveValue('New chart');
        await act(async () => { await i18n.changeLanguage('ko'); });
        // Blurring untouched input must not save a different title.
        fireEvent.blur(screen.getByTestId('title-input'));
        expect(onRename).not.toHaveBeenCalled();

        // Explicitly typing '새 차트' in Korean must persist cleanly.
        fireEvent.click(screen.getByTestId('title-button'));
        fireEvent.change(screen.getByTestId('title-input'), { target: { value: '새 차트' } });
        fireEvent.keyDown(screen.getByTestId('title-input'), { key: 'Enter' });
        expect(onRename).toHaveBeenCalledWith('새 차트');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
