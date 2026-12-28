import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { Side } from './index';

// issue #1610 — every side panel under one title row, its own buttons in it
describe('Side.Root title row', () => {
    const Panel = () => (
        <Side.Container>
            <Side.HeaderActions lead={<i data-testid="mark" />}>
                <button type="button">Refresh</button>
            </Side.HeaderActions>
            list
        </Side.Container>
    );

    test("draws the panel's name, its buttons, then Close, in the row", () => {
        const onClose = jest.fn();
        render(
            <Side.Root title="Timers" onClose={onClose}>
                <Panel />
            </Side.Root>,
        );
        const row = screen.getByTestId('side-panel-header');
        expect(screen.getByRole('heading', { name: 'Timers' })).toBeInTheDocument();
        expect(row).toContainElement(screen.getByTestId('mark'));
        const buttons = screen.getAllByRole('button');
        expect(buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Refresh', 'Close panel']);
        buttons.forEach((button) => expect(row).toContainElement(button));

        fireEvent.click(buttons[1]);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test('a panel that leaves takes its buttons with it; the name and Close stay', () => {
        const { rerender } = render(
            <Side.Root title="Timers" onClose={jest.fn()}>
                <Panel />
            </Side.Root>,
        );
        rerender(
            <Side.Root title="Shells" onClose={jest.fn()}>
                <div>another panel</div>
            </Side.Root>,
        );
        expect(screen.getByRole('heading', { name: 'Shells' })).toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.queryByTestId('mark')).not.toBeInTheDocument();
    });

    test('without a titled frame the buttons stay in the panel', () => {
        render(<Panel />);
        expect(screen.queryByTestId('side-panel-header')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    });
});

// issue #1570 F-180, F-103 — the side panels' shared failed-read line
describe('Side.LoadError', () => {
    test('with earlier data: says it was not refreshed and how old the data on screen is', () => {
        const sAt = new Date(2026, 9, 27, 18, 24, 33).getTime();
        render(<Side.LoadError pReason="Network Error" pLastLoadedAt={sAt} pOnRetry={jest.fn()} />);

        expect(screen.getByRole('alert')).toHaveTextContent('Not refreshed · Network Error · as of 18:24:33');
        expect(screen.getByRole('alert')).toHaveAttribute('title', 'Network Error\nShowing the list read at 18:24:33');
    });

    test('without earlier data: says it could not load', () => {
        render(<Side.LoadError pReason="internal server error" pOnRetry={jest.fn()} />);

        expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load · internal server error");
        expect(screen.getByRole('alert')).not.toHaveTextContent('as of');
    });

    test('Retry calls the panel refresh, and is disabled while a read is in flight', () => {
        const sRetry = jest.fn();
        const { rerender } = render(<Side.LoadError data-testid="x-load-error" pReason="r" pOnRetry={sRetry} />);
        fireEvent.click(screen.getByTestId('x-load-error-retry'));
        expect(sRetry).toHaveBeenCalledTimes(1);

        rerender(<Side.LoadError data-testid="x-load-error" pReason="r" pRetrying pOnRetry={sRetry} />);
        expect(screen.getByTestId('x-load-error-retry')).toBeDisabled();
    });
});

test('stale and empty lists switch languages without changing the timestamp or server reason', async () => {
    render(<>
        <Side.LoadError data-testid="stale" pReason="ERR-42" pLastLoadedAt={new Date(2026, 9, 27, 18, 24, 33).getTime()} pOnRetry={jest.fn()} />
        <Side.LoadError data-testid="empty" pReason="Network Error" pOnRetry={jest.fn()} />
    </>);
    try {
        for (const lang of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(lang); });
            const ko = lang === 'ko';
            expect(screen.getByTestId('stale')).toHaveTextContent(ko ? '새로 고침 실패 · ERR-42 · 18:24:33 기준' : 'Not refreshed · ERR-42 · as of 18:24:33');
            expect(screen.getByTestId('stale')).toHaveAttribute('title', ko ? 'ERR-42\n18:24:33에 불러온 목록을 표시합니다.' : 'ERR-42\nShowing the list read at 18:24:33');
            expect(screen.getByTestId('empty')).toHaveTextContent(ko ? '불러오기 실패 · Network Error' : "Couldn't load · Network Error");
            expect(screen.getByTestId('empty-retry')).toHaveTextContent(ko ? '다시 시도' : 'Retry');
        }
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

// issue #1610 — what a list says when it is not simply its rows
describe('Side.State', () => {
    const show = (aProps: Partial<React.ComponentProps<typeof Side.State>>) =>
        render(<Side.State data-testid="x-load-error" pEmpty="No rows" pIsEmpty pOnRetry={jest.fn()} {...aProps} />);

    test('the first read is out: bars, not "none"', () => {
        show({ pLoading: true });
        expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
        expect(screen.queryByText('No rows')).not.toBeInTheDocument();
    });

    test('read, and there are none', () => {
        show({ pLoadedAt: 1 });
        expect(screen.getByText('No rows')).toBeInTheDocument();
    });

    test('a failed read is never "none"', () => {
        show({ pError: 'boom', pLoadedAt: 1 });
        expect(screen.getByTestId('x-load-error')).toHaveTextContent('Not refreshed · boom');
        expect(screen.queryByText('No rows')).not.toBeInTheDocument();
    });

    test('rows and nothing to say: nothing', () => {
        const { container } = show({ pIsEmpty: false, pLoading: true });
        expect(container).toBeEmptyDOMElement();
    });
});

test('a list whose focused row goes away can be reached with Tab again', () => {
    const list = (aRows: string[]) => (
        <Side.List>
            {aRows.map((aRow) => (
                <Side.Item key={aRow} data-testid={aRow}>
                    {aRow}
                </Side.Item>
            ))}
        </Side.List>
    );
    const { rerender } = render(list(['a', 'b']));
    const node = screen.getByTestId('a').parentElement as HTMLElement;
    screen.getByTestId('a').focus();
    fireEvent.focusIn(screen.getByTestId('a'));
    expect(node).toHaveAttribute('tabindex', '-1');
    rerender(list(['b']));
    expect(node).toHaveAttribute('tabindex', '0');
});

// issue #1610 — the arrow and ← → fold a row; the row's own press may do more
describe('a row that unfolds', () => {
    const show = (aProps: { isOpen: boolean; onToggle?: () => void }) => {
        const onClick = jest.fn();
        render(
            <Side.Root title="Tree">
                <Side.Item data-testid="row" onClick={onClick}>
                    <Side.ItemContent>name</Side.ItemContent>
                    <Side.ItemArrow {...aProps} />
                </Side.Item>
            </Side.Root>,
        );
        const row = screen.getByTestId('row');
        return { row, arrow: row.querySelector('svg')!, onClick, press: (aKey: string) => fireEvent.keyDown(row, { key: aKey }) };
    };

    test.each([
        [false, 'ArrowRight', 1],
        [false, 'ArrowLeft', 0],
        [true, 'ArrowRight', 0],
        [true, 'ArrowLeft', 1],
    ])('open %s, %s: the arrow folds %i time(s) and the row is not pressed', (isOpen, key, times) => {
        const onToggle = jest.fn();
        const { press, onClick } = show({ isOpen, onToggle });
        press(key);
        expect(onToggle).toHaveBeenCalledTimes(times);
        expect(onClick).not.toHaveBeenCalled();
    });

    test('a press on the arrow stays with it; Enter, Space and a press on the row are the row', () => {
        const onToggle = jest.fn();
        const { arrow, row, press, onClick } = show({ isOpen: false, onToggle });
        fireEvent.click(arrow);
        expect(onToggle).toHaveBeenCalledTimes(1);
        expect(onClick).not.toHaveBeenCalled();
        press('Enter');
        press(' ');
        fireEvent.click(row);
        expect(onClick).toHaveBeenCalledTimes(3);
        expect(onToggle).toHaveBeenCalledTimes(1);
    });

    test('an arrow without a fold of its own leaves both to the row', () => {
        const { arrow, press, onClick } = show({ isOpen: false });
        press('ArrowRight');
        fireEvent.click(arrow);
        expect(onClick).toHaveBeenCalledTimes(2);
    });
});

test.each([
    [<span key="line"><span data-side-label>LONG_NAME</span><small>LOG</small></span>, 'LONG_NAME'],
    [<span key="line"><span>LONG_NAME</span><small>LOG</small></span>, 'LONG_NAMELOG'],
    ['LONG_NAME', 'LONG_NAME'],
])('the tooltip of a cut-off name is the marked name, or else the whole text (#1610)', (aName, aTooltip) => {
    const width = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(50);
    const content = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(90);
    try {
        render(<Side.Item data-testid="row"><Side.ItemText>{aName}</Side.ItemText></Side.Item>);
        fireEvent.mouseEnter(screen.getByTestId('row'));
        expect(screen.getByTestId('row')).toHaveAttribute('data-tooltip-content', aTooltip);
    } finally {
        width.mockRestore();
        content.mockRestore();
    }
});

test('the close button and loading status follow the language of the open panel', async () => {
    render(
        <Side.Root title="SYS" onClose={jest.fn()}>
            <Side.State pLoading pIsEmpty pEmpty="" pOnRetry={jest.fn()} />
        </Side.Root>
    );
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('side-panel-close')).toHaveAccessibleName('패널 닫기');
        expect(screen.getByRole('status')).toHaveAccessibleName('불러오는 중');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
