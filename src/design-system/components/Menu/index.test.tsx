import { render, screen } from '@testing-library/react';
import { Menu } from './index';

test('menu items accept explicit tab stops and keep native focus behavior by default', () => {
    render(<Menu.Root>
        <Menu.Item tabIndex={0}>A</Menu.Item>
        <Menu.Item tabIndex={-1}>B</Menu.Item>
        <Menu.Item>C</Menu.Item>
    </Menu.Root>);
    expect(screen.getByRole('button', { name: 'A' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('button', { name: 'B' })).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('button', { name: 'C' })).not.toHaveAttribute('tabindex');
});
