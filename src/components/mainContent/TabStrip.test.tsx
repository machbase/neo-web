import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TabStrip } from './TabStrip';

test('both scroll buttons follow the language without losing the scroll position', async () => {
    render(<TabStrip activeTabId="file" count={1} onDragOver={jest.fn()}><button role="tab">file.sql</button></TabStrip>);
    const list = screen.getByTestId('tabs-scroller');
    Object.defineProperties(list, { scrollWidth: { value: 400 }, clientWidth: { value: 120 } });
    list.scrollLeft = 80;
    fireEvent.scroll(list);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('tabs-scroll-left')).toHaveAccessibleName('왼쪽 탭 보기');
        expect(screen.getByTestId('tabs-scroll-right')).toHaveAccessibleName('오른쪽 탭 보기');
        expect(list.scrollLeft).toBe(80);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('tells when the tabs move, for what stands over them to close', () => {
    const onScroll = jest.fn();
    render(<TabStrip activeTabId="file" count={1} onDragOver={jest.fn()} onScroll={onScroll}><button role="tab">file.sql</button></TabStrip>);
    fireEvent.scroll(screen.getByTestId('tabs-scroller'));
    expect(onScroll).toHaveBeenCalledTimes(1);
});

test('the pinned tab is one of the tabs and stays out of what scrolls', () => {
    render(<TabStrip activeTabId="file" count={2} onDragOver={jest.fn()} pinned={<button role="tab">Home</button>}><button role="tab">file.sql</button></TabStrip>);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Home', 'file.sql']);
    expect(screen.getByRole('tablist')).toContainElement(tabs[0]);
    expect(screen.getByTestId('tabs-scroller')).not.toContainElement(tabs[0]);
});
