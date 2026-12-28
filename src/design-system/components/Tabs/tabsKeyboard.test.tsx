import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Tabs } from './index';

// A tab list: one tab in the Tab order (the picked one); left, right, Home and End move and pick.

const Harness = () => {
    const [sPicked, setPicked] = useState('a');
    return (
        <Tabs.Root selectedTab={sPicked} onTabSelect={(aTab) => setPicked(aTab.id)}>
            <Tabs.List>
                <Tabs.Item value="a">A</Tabs.Item>
                <Tabs.Item value="b">B</Tabs.Item>
                <Tabs.Item value="c">C</Tabs.Item>
            </Tabs.List>
        </Tabs.Root>
    );
};

it('roves the Tab stop and picks the tab the arrows reach', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    const [sA, sB, sC] = screen.getAllByRole('tab');
    expect([sA, sB, sC].map((aTab) => aTab.tabIndex)).toEqual([0, -1, -1]);
    expect(sA).toHaveAttribute('aria-selected', 'true');

    sA.focus();
    fireEvent.keyDown(sA, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(sB);
    expect(sB).toHaveAttribute('aria-selected', 'true');
    expect([sA, sB, sC].map((aTab) => aTab.tabIndex)).toEqual([-1, 0, -1]);

    fireEvent.keyDown(sB, { key: 'End' });
    expect(sC).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(sC, { key: 'ArrowRight' });
    expect(sA).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(sA, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(sC);
    fireEvent.keyDown(sC, { key: 'Home' });
    expect(sA).toHaveAttribute('aria-selected', 'true');
});
